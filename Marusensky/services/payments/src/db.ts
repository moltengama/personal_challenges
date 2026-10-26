import pg from "pg";
import { isRetryableTxError, pgErrorInfo } from "./errors.js";
import { MIGRATIONS } from "./migrations.js";

export type Db = pg.Pool;
export type Tx = pg.PoolClient;

export interface PoolOptions {
  /** Tope de duración de cada sentencia; las migraciones necesitan más margen que el tráfico normal. */
  statementTimeoutMs?: number;
  max?: number;
}

export function createPool(connectionString: string, options: PoolOptions = {}): Db {
  const pool = new pg.Pool({
    connectionString,
    max: options.max ?? 10,
    idleTimeoutMillis: 30_000,
    // Topes defensivos: ninguna consulta ni espera de bloqueo se queda colgada indefinidamente.
    statement_timeout: options.statementTimeoutMs ?? 15_000,
    idle_in_transaction_session_timeout: 15_000,
    options: "-c lock_timeout=10000",
  });
  // Un error en un cliente inactivo no debe tumbar el proceso.
  pool.on("error", (error) => {
    console.error("payments: error en un cliente inactivo del pool", pgErrorInfo(error)?.code ?? error.name);
  });
  return pool;
}

const MAX_TX_ATTEMPTS = 3;

/**
 * Ejecuta `fn` dentro de UNA transacción SQL. Si falla, se hace ROLLBACK completo.
 * Reintenta la transacción entera ante deadlock / fallo de serialización.
 * Importante: dentro de `fn` hay que usar siempre el `tx` recibido, nunca `db.query`.
 */
export async function withTransaction<T>(
  db: Db,
  fn: (tx: Tx) => Promise<T>,
  begin: "BEGIN" | "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" = "BEGIN",
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const client = await db.connect();
    let broken = false;
    try {
      await client.query(begin);
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        broken = true; // conexión inservible: se descarta en lugar de devolverla al pool
      }
      if (!(isRetryableTxError(error) && attempt < MAX_TX_ATTEMPTS)) throw error;
    } finally {
      client.release(broken ? true : undefined);
    }
  }
}

/**
 * Aplica las migraciones pendientes. El esquema `payments` lo crea infraestructura: solo se intenta
 * crear si no existe (CREATE SCHEMA exige privilegios aunque ya exista). El control de versiones vive
 * en `payments.schema_migrations`, no en `public`.
 */
export async function migrate(db: Db): Promise<void> {
  const client = await db.connect();
  try {
    // Serializa arranques simultáneos de varias réplicas.
    await client.query("SELECT pg_advisory_lock(hashtext('payments.migrate'))");

    const schema = await client.query("SELECT 1 FROM pg_namespace WHERE nspname = 'payments'");
    if (schema.rowCount === 0) await client.query("CREATE SCHEMA payments");

    const bookkeeping = await client.query("SELECT to_regclass('payments.schema_migrations') AS reg");
    if (bookkeeping.rows[0]?.reg === null) {
      await client.query(
        "CREATE TABLE payments.schema_migrations (id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
      );
    }

    for (const migration of MIGRATIONS) {
      const applied = await client.query("SELECT 1 FROM payments.schema_migrations WHERE id = $1", [migration.id]);
      if (applied.rowCount !== 0) continue;
      await client.query("BEGIN");
      try {
        await client.query(migration.sql);
        await client.query("INSERT INTO payments.schema_migrations (id) VALUES ($1)", [migration.id]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }
  } finally {
    try {
      await client.query("SELECT pg_advisory_unlock(hashtext('payments.migrate'))");
      client.release();
    } catch {
      client.release(true);
    }
  }
}

export interface StartupMigrationOptions {
  /** auto = migrar; only = migrar y no servir; off = no migrar. */
  mode: "auto" | "only" | "off";
  /** Pool del rol de ejecución (sin permisos DDL cuando hay un migrador aparte). */
  runtime: Db;
  /** Conexión del rol propietario del esquema; si falta se migra con el rol de ejecución. */
  migratorUrl?: string | undefined;
  makePool?: (url: string) => Db;
  migrateFn?: (db: Db) => Promise<void>;
}

/**
 * Migra al arrancar según el modo. Con migrador aparte usa una conexión temporal que cierra al terminar:
 * el rol de ejecución nunca necesita (ni tiene) permisos para alterar el esquema.
 * Devuelve false cuando el proceso es una tarea de un solo uso y no debe arrancar el servidor.
 */
export async function runStartupMigrations(options: StartupMigrationOptions): Promise<boolean> {
  if (options.mode !== "off") {
    const make = options.makePool ?? ((url: string) => createPool(url, { statementTimeoutMs: 120_000, max: 2 }));
    const dedicated = options.migratorUrl ? make(options.migratorUrl) : null;
    try {
      await (options.migrateFn ?? migrate)(dedicated ?? options.runtime);
    } finally {
      await dedicated?.end();
    }
  }
  return options.mode !== "only";
}
