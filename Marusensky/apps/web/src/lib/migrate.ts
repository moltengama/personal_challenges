import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import pg from "pg";
import { db } from "./db";
import { getEnv } from "./env";

const MIGRATION_FILE = /^\d{3}_[a-z0-9_]+\.sql$/;
// Clave del bloqueo consultivo que serializa las migraciones entre réplicas.
const ADVISORY_LOCK_KEY = 7_340_001;

/** Busca el directorio `db/migrations` según el modo de ejecución (dev, standalone, contenedor). */
export function resolveMigrationsDir(explicit?: string): string {
  const candidates = [
    explicit,
    path.join(process.cwd(), "db", "migrations"),
    path.join(process.cwd(), "apps", "web", "db", "migrations"),
  ].filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`No se encontró el directorio de migraciones (probado: ${candidates.join(", ")})`);
}

export interface MigrationFile {
  name: string;
  sql: string;
  checksum: string;
}

export async function readMigrationFiles(dir: string): Promise<MigrationFile[]> {
  const names = (await readdir(dir)).filter((name) => MIGRATION_FILE.test(name)).sort();
  const files: MigrationFile[] = [];
  for (const name of names) {
    const sql = await readFile(path.join(dir, name), "utf8");
    files.push({ name, sql, checksum: createHash("sha256").update(sql).digest("hex") });
  }
  return files;
}

/**
 * Aplica las migraciones pendientes en orden léxico dentro de una única transacción.
 * El registro vive en web.schema_migrations; un fichero ya aplicado y modificado aborta.
 *
 * El rol de ejecución no tiene permisos DDL: con MIGRATOR_DATABASE_URL se usa una conexión
 * temporal del rol propietario del esquema, que se cierra al terminar. Sin ella (desarrollo con un
 * único rol) se usa el pool normal.
 */
export async function runMigrations(): Promise<string[]> {
  const env = getEnv();
  const files = await readMigrationFiles(resolveMigrationsDir(env.MIGRATIONS_DIR));
  const ownPool = env.MIGRATOR_DATABASE_URL
    ? new pg.Pool({
        connectionString: env.MIGRATOR_DATABASE_URL,
        max: 1,
        connectionTimeoutMillis: 5_000,
        application_name: "marusensky-web-migrate",
      })
    : null;
  ownPool?.on("error", (error) => {
    console.error("[migrate] error en la conexión del migrador:", error.message);
  });
  const client = await (ownPool ?? db).connect();
  const applied: string[] = [];
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [ADVISORY_LOCK_KEY]);

    // El esquema lo crea la infraestructura; solo se crea si falta (evita exigir privilegio CREATE).
    const schema = await client.query("SELECT 1 FROM pg_namespace WHERE nspname = 'web'");
    if (schema.rowCount === 0) await client.query("CREATE SCHEMA web");

    await client.query(
      `CREATE TABLE IF NOT EXISTS web.schema_migrations (
         name text PRIMARY KEY,
         checksum text NOT NULL,
         applied_at timestamptz NOT NULL DEFAULT now()
       )`,
    );

    const done = await client.query<{ name: string; checksum: string }>(
      "SELECT name, checksum FROM web.schema_migrations",
    );
    const known = new Map(done.rows.map((row) => [row.name, row.checksum]));

    for (const file of files) {
      const previous = known.get(file.name);
      if (previous !== undefined) {
        if (previous !== file.checksum) {
          throw new Error(`La migración ${file.name} ya estaba aplicada y su contenido ha cambiado`);
        }
        continue;
      }
      await client.query(file.sql);
      await client.query("INSERT INTO web.schema_migrations (name, checksum) VALUES ($1, $2)", [
        file.name,
        file.checksum,
      ]);
      applied.push(file.name);
    }
    await client.query("COMMIT");
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // La conexión puede estar rota.
    }
    throw error;
  } finally {
    client.release();
    await ownPool?.end();
  }
  return applied;
}
