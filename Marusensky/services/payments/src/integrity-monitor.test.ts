import { afterEach, describe, expect, it, vi } from "vitest";
import { createIntegrityMonitor, isReportClean, type MonitorLogger } from "./integrity-monitor.js";

const CLEAN = { unbalancedTransactions: 0, balanceMismatches: 0 };

function logger() {
  const calls: { level: string; obj: object; msg: string }[] = [];
  const make = (level: string) => (obj: object, msg: string) => void calls.push({ level, obj, msg });
  const log: MonitorLogger = { info: make("info"), error: make("error"), warn: make("warn") };
  return { log, calls };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("isReportClean", () => {
  it("solo es limpio con todo a cero", () => {
    expect(isReportClean(CLEAN)).toBe(true);
    expect(isReportClean({ unbalancedTransactions: 1, balanceMismatches: 0 })).toBe(false);
    expect(isReportClean({ unbalancedTransactions: 0, balanceMismatches: 2 })).toBe(false);
  });
});

describe("createIntegrityMonitor", () => {
  it("un informe limpio se registra como info", async () => {
    const { log, calls } = logger();
    const monitor = createIntegrityMonitor({ check: async () => CLEAN, logger: log, intervalSeconds: 0 });
    expect(await monitor.runOnce()).toEqual(CLEAN);
    expect(calls.map((c) => c.level)).toEqual(["info"]);
  });

  it("una violación se registra como error con las cifras", async () => {
    const { log, calls } = logger();
    const bad = { unbalancedTransactions: 2, balanceMismatches: 1 };
    const monitor = createIntegrityMonitor({ check: async () => bad, logger: log, intervalSeconds: 0 });
    await monitor.runOnce();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ level: "error", obj: bad });
    expect(calls[0]?.msg).toMatch(/ALERTA/);
  });

  it("un fallo de la comprobación no lanza y se registra como aviso sin detalles", async () => {
    const { log, calls } = logger();
    const monitor = createIntegrityMonitor({
      check: async () => {
        throw new Error("password=hunter2");
      },
      logger: log,
      intervalSeconds: 0,
    });
    expect(await monitor.runOnce()).toBeNull();
    expect(calls.map((c) => c.level)).toEqual(["warn"]);
    expect(JSON.stringify(calls)).not.toContain("hunter2");
  });

  it("no solapa comprobaciones", async () => {
    const { log } = logger();
    let release: (() => void) | undefined;
    const check = vi.fn(
      () =>
        new Promise<typeof CLEAN>((resolve) => {
          release = () => resolve(CLEAN);
        }),
    );
    const monitor = createIntegrityMonitor({ check, logger: log, intervalSeconds: 0 });
    const first = monitor.runOnce();
    expect(await monitor.runOnce()).toBeNull();
    release?.();
    await first;
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("con intervalo repite hasta que se detiene", async () => {
    vi.useFakeTimers();
    const { log } = logger();
    const check = vi.fn(async () => CLEAN);
    const monitor = createIntegrityMonitor({ check, logger: log, intervalSeconds: 60 });
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(check).toHaveBeenCalledTimes(2);
    monitor.stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(check).toHaveBeenCalledTimes(2);
  });
});
