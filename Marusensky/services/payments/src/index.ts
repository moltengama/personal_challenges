import { loadConfig } from "./config.js";
import { createPool, runStartupMigrations } from "./db.js";
import { createIntegrityMonitor } from "./integrity-monitor.js";
import { checkLedgerIntegrity } from "./ledger.js";
import { buildServer } from "./server.js";

const config = loadConfig();
const db = createPool(config.DATABASE_URL);

const serve = await runStartupMigrations({
  mode: config.MIGRATIONS_MODE,
  runtime: db,
  migratorUrl: config.MIGRATOR_DATABASE_URL,
});
if (!serve) {
  // Tarea de un solo uso (MIGRATIONS_MODE=only): migrar y terminar.
  console.log("payments: migraciones al día; fin de la tarea.");
  await db.end();
  process.exit(0);
}

const app = buildServer(config, db);

// El libro mayor se verifica al arrancar y de forma periódica; una violación se registra como ERROR (alerta).
const integrity = createIntegrityMonitor({
  check: () => checkLedgerIntegrity(db),
  logger: app.log,
  intervalSeconds: config.INTEGRITY_CHECK_INTERVAL_SECONDS,
});
await integrity.runOnce();

const shutdown = async () => {
  integrity.stop();
  await app.close();
  await db.end();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

await app.listen({ host: "0.0.0.0", port: config.PORT });
