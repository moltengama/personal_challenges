import pg from "pg";
import { getEnv } from "./env";

// Se guarda en globalThis para no crear un pool nuevo en cada recarga en desarrollo.
const globalForDb = globalThis as unknown as { __marusenskyPool?: pg.Pool };

function getPool(): pg.Pool {
  if (!globalForDb.__marusenskyPool) {
    const pool = new pg.Pool({
      connectionString: getEnv().DATABASE_URL,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      statement_timeout: 15_000,
      application_name: "marusensky-web",
    });
    // Un error en un cliente inactivo no debe tumbar el proceso.
    pool.on("error", (error) => {
      console.error("[db] error en cliente inactivo:", error.message);
    });
    globalForDb.__marusenskyPool = pool;
  }
  return globalForDb.__marusenskyPool;
}

/** Pool de PostgreSQL perezoso: no se crea hasta el primer uso. */
export const db: pg.Pool = new Proxy({} as pg.Pool, {
  get(_target, prop) {
    const pool = getPool();
    const value = Reflect.get(pool, prop, pool) as unknown;
    return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(pool) : value;
  },
});

/** Ejecuta `fn` dentro de una transacción; hace ROLLBACK si lanza. */
export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // La conexión puede estar rota; se descarta al liberarla.
    }
    throw error;
  } finally {
    client.release();
  }
}

/** Código SQLSTATE de violación de unicidad. */
export function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "23505";
}
