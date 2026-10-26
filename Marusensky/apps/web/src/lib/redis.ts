import { Redis } from "ioredis";
import { getEnv } from "./env";

const globalForRedis = globalThis as unknown as { __marusenskyRedis?: Redis };

function getRedis(): Redis {
  if (!globalForRedis.__marusenskyRedis) {
    const client = new Redis(getEnv().REDIS_URL, {
      connectTimeout: 5_000,
      commandTimeout: 5_000,
      maxRetriesPerRequest: 2,
    });
    // Sin manejador, un 'error' sin escuchar tumbaría el proceso.
    client.on("error", (error: Error) => {
      console.error("[redis] error:", error.message);
    });
    globalForRedis.__marusenskyRedis = client;
  }
  return globalForRedis.__marusenskyRedis;
}

/** Cliente ioredis perezoso: la conexión se abre en el primer uso. */
export const redis: Redis = new Proxy({} as Redis, {
  get(_target, prop) {
    const client = getRedis();
    const value = Reflect.get(client, prop, client) as unknown;
    return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(client) : value;
  },
});
