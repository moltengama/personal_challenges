import { loadConfig } from "./config.js";
import { createPool, runStartupMigrations } from "./db.js";
import { buildServer } from "./server.js";
import { purgeExpiredSessions } from "./sessions.js";

const PURGE_INTERVAL_MS = 15 * 60 * 1000;

const config = loadConfig();
const pool = createPool(config.DATABASE_URL);
const serve = await runStartupMigrations({
  mode: config.MIGRATIONS_MODE,
  runtime: pool,
  migratorUrl: config.MIGRATOR_DATABASE_URL,
});
if (!serve) {
  // Tarea de un solo uso (MIGRATIONS_MODE=only): migrar y terminar.
  console.log("mail: migraciones al día; fin de la tarea.");
  await pool.end();
  process.exit(0);
}
await purgeExpiredSessions(pool, new Date());

const app = buildServer(config, pool);

// Limpieza periódica de sesiones caducadas (las consultas ya ignoran las vencidas).
const purgeTimer = setInterval(() => {
  purgeExpiredSessions(pool, new Date()).catch((error: unknown) => {
    app.log.warn({ err: error }, "no se pudieron purgar las sesiones caducadas");
  });
}, PURGE_INTERVAL_MS);
purgeTimer.unref();

const shutdown = async () => {
  clearInterval(purgeTimer);
  await app.close();
  await pool.end();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

await app.listen({ host: "0.0.0.0", port: config.PORT });
