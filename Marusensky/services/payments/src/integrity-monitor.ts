import type { IntegrityReport } from "./ledger.js";

/** Superficie mínima del registro (pino la satisface). */
export interface MonitorLogger {
  info(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

export interface IntegrityMonitor {
  /** Ejecuta una comprobación ahora (si no hay otra en curso) y devuelve su informe. */
  runOnce(): Promise<IntegrityReport | null>;
  stop(): void;
}

export function isReportClean(report: IntegrityReport): boolean {
  return report.unbalancedTransactions === 0 && report.balanceMismatches === 0;
}

/**
 * Comprueba la integridad del libro mayor al arrancar y, si `intervalSeconds` > 0, de forma periódica.
 * Un informe distinto de cero se registra como ERROR (es lo que debe disparar una alerta); un fallo al
 * comprobar se registra como aviso. Nunca lanza y nunca solapa dos comprobaciones.
 */
export function createIntegrityMonitor(options: {
  check: () => Promise<IntegrityReport>;
  logger: MonitorLogger;
  intervalSeconds: number;
}): IntegrityMonitor {
  const { check, logger, intervalSeconds } = options;
  let running = false;
  let timer: ReturnType<typeof setInterval> | null = null;

  async function runOnce(): Promise<IntegrityReport | null> {
    if (running) return null;
    running = true;
    try {
      const report = await check();
      if (isReportClean(report)) logger.info({ ...report }, "integridad del libro mayor correcta");
      else logger.error({ ...report }, "ALERTA: integridad del libro mayor violada");
      return report;
    } catch (error) {
      logger.warn({ errorName: error instanceof Error ? error.name : "unknown" }, "no se pudo comprobar la integridad");
      return null;
    } finally {
      running = false;
    }
  }

  if (intervalSeconds > 0) {
    timer = setInterval(() => void runOnce(), intervalSeconds * 1000);
    timer.unref();
  }

  return {
    runOnce,
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
