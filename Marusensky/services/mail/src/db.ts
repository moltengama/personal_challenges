import pg from "pg";

/** Resultado mínimo de una consulta; `pg.Pool` lo satisface y los dobles de prueba lo implementan. */
export interface QueryResultLike {
  rows: any[];
  rowCount: number | null;
}

/** Superficie de base de datos que usa el servicio en tiempo de ejecución. */
export interface Db {
  query(text: string, values?: unknown[]): Promise<QueryResultLike>;
}

export interface MigrationClient extends Db {
  release(): void;
}

export interface MigrationPool {
  connect(): Promise<MigrationClient>;
}

export function createPool(connectionString: string): pg.Pool {
  const pool = new pg.Pool({ connectionString, max: 10, idleTimeoutMillis: 30_000 });
  // Un cliente inactivo que falla no debe tumbar el proceso.
  pool.on("error", (error) => {
    console.error("Error en un cliente inactivo de PostgreSQL:", error.message);
  });
  return pool;
}

export interface Migration {
  id: string;
  sql: string;
}

/**
 * El esquema `mail` lo crea la infraestructura; aquí solo se crean sus tablas.
 * Las sentencias son idempotentes por si una migración se reaplica.
 */
export const MIGRATIONS: readonly Migration[] = [
  {
    id: "001_init",
    sql: `
      CREATE TABLE IF NOT EXISTS mail.mailboxes (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        address text NOT NULL UNIQUE,
        password_hash text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS mail.messages (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        mailbox_id uuid NOT NULL REFERENCES mail.mailboxes(id) ON DELETE CASCADE,
        subject text NOT NULL,
        body text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        read_at timestamptz
      );

      CREATE INDEX IF NOT EXISTS messages_mailbox_created_idx
        ON mail.messages (mailbox_id, created_at DESC);
    `,
  },
  {
    id: "002_sessions",
    sql: `
      CREATE TABLE IF NOT EXISTS mail.sessions (
        token_hash text PRIMARY KEY,
        mailbox_id uuid NOT NULL REFERENCES mail.mailboxes(id) ON DELETE CASCADE,
        created_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL
      );

      CREATE INDEX IF NOT EXISTS sessions_expires_idx ON mail.sessions (expires_at);
      CREATE INDEX IF NOT EXISTS sessions_mailbox_idx ON mail.sessions (mailbox_id);
    `,
  },
];

/** Clave del bloqueo consultivo que serializa las migraciones entre réplicas. */
const MIGRATION_LOCK_KEY = 727_001;

export async function migrate(pool: MigrationPool, migrations: readonly Migration[] = MIGRATIONS): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock(${MIGRATION_LOCK_KEY})`);

    // CREATE SCHEMA exige privilegio sobre la base de datos incluso con IF NOT EXISTS: solo se ejecuta si falta.
    const schema = await client.query("SELECT 1 FROM pg_namespace WHERE nspname = 'mail'");
    if (schema.rowCount === 0) {
      await client.query("CREATE SCHEMA mail");
    }

    await client.query(
      "CREATE TABLE IF NOT EXISTS mail.schema_migrations (id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
    );

    for (const migration of migrations) {
      const applied = await client.query("SELECT 1 FROM mail.schema_migrations WHERE id = $1", [migration.id]);
      if (applied.rowCount === 0) {
        await client.query(migration.sql);
        await client.query("INSERT INTO mail.schema_migrations (id) VALUES ($1)", [migration.id]);
      }
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export interface StartupMigrationOptions {
  /** auto = migrar; only = migrar y no servir; off = no migrar. */
  mode: "auto" | "only" | "off";
  /** Pool del rol de ejecución (sin permisos DDL cuando hay un migrador aparte). */
  runtime: MigrationPool;
  /** Conexión del rol propietario del esquema; si falta se migra con el rol de ejecución. */
  migratorUrl?: string | undefined;
  makePool?: (url: string) => MigrationPool & { end(): Promise<void> };
}

/**
 * Migra al arrancar según el modo. Con migrador aparte usa una conexión temporal que cierra al terminar,
 * de modo que el rol de ejecución nunca necesita (ni tiene) permisos para alterar el esquema.
 * Devuelve false cuando el proceso es una tarea de un solo uso y no debe arrancar el servidor.
 */
export async function runStartupMigrations(options: StartupMigrationOptions): Promise<boolean> {
  if (options.mode !== "off") {
    const dedicated = options.migratorUrl ? (options.makePool ?? createPool)(options.migratorUrl) : null;
    try {
      await migrate(dedicated ?? options.runtime);
    } finally {
      await dedicated?.end();
    }
  }
  return options.mode !== "only";
}
