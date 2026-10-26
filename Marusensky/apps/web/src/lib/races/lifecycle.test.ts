import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const redisSet = vi.fn();
const redisEval = vi.fn();
const dbQuery = vi.fn();
const settleRace = vi.fn();
const fetchDueRaces = vi.fn();
const fetchRaceToSettle = vi.fn();
const markClosed = vi.fn();
const markFinished = vi.fn();
const topUpSchedule = vi.fn();

vi.mock("@/lib/redis", () => ({
  redis: {
    set: (...args: unknown[]) => redisSet(...args),
    eval: (...args: unknown[]) => redisEval(...args),
  },
}));
vi.mock("@/lib/db", () => ({ db: { query: (...args: unknown[]) => dbQuery(...args) } }));
vi.mock("@/lib/payments-client", () => ({ settleRace: (...args: unknown[]) => settleRace(...args) }));
vi.mock("@marusensky/shared", async () => {
  const actual = await vi.importActual<typeof import("@marusensky/shared")>("@marusensky/shared");
  return { ...actual, simulateRace: () => ({ winnerHorseId: "ganador" }) };
});
vi.mock("./seed", () => ({ seedRacesIfEmpty: async () => ({ horsesInserted: 0, racesCreated: 0 }) }));
vi.mock("./schedule", () => ({ topUpSchedule: (...args: unknown[]) => topUpSchedule(...args) }));
vi.mock("./seed-store", () => ({
  fetchDueRaces: (...args: unknown[]) => fetchDueRaces(...args),
  fetchRaceToSettle: (...args: unknown[]) => fetchRaceToSettle(...args),
  markClosed: (...args: unknown[]) => markClosed(...args),
  markFinished: (...args: unknown[]) => markFinished(...args),
}));

const lifecycle = await import("./lifecycle");

const NOW = new Date("2026-10-24T20:00:00.000Z");
const dueRaces = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: `race-${i}`,
    status: "closed" as const,
    startsAtMs: NOW.getTime() - 10 * 60_000,
  }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  // La memoria global del módulo (instancia única) se reinicia entre pruebas.
  const g = globalThis as unknown as { __marusenskyRaces?: { inFlight: unknown; lastRunAt: number; lastReport: unknown } };
  if (g.__marusenskyRaces) {
    g.__marusenskyRaces.inFlight = null;
    g.__marusenskyRaces.lastRunAt = 0;
  }
  for (const mock of [redisSet, redisEval, dbQuery, settleRace, fetchDueRaces, fetchRaceToSettle, markClosed, markFinished, topUpSchedule]) {
    mock.mockReset();
  }
  redisSet.mockResolvedValue("OK");
  redisEval.mockResolvedValue(1);
  dbQuery.mockResolvedValue({ rows: [{ now: NOW }] });
  fetchRaceToSettle.mockImplementation(async (_db: unknown, id: string) => ({
    id,
    seed: "semilla-de-prueba-0123456789",
    distanceM: 1600,
    horses: [{ horseId: "a" }, { horseId: "b" }],
  }));
  markFinished.mockResolvedValue(true);
  markClosed.mockResolvedValue(true);
  topUpSchedule.mockResolvedValue(0);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("withinAdvanceBudget", () => {
  it("permite empezar otra carrera mientras no se agote el presupuesto", () => {
    expect(lifecycle.withinAdvanceBudget(0, 0)).toBe(true);
    expect(lifecycle.withinAdvanceBudget(0, lifecycle.ADVANCE_BUDGET_MS - 1)).toBe(true);
    expect(lifecycle.withinAdvanceBudget(0, lifecycle.ADVANCE_BUDGET_MS)).toBe(false);
  });

  it("el presupuesto más una liquidación (5 s) cabe en el TTL del bloqueo de 30 s", () => {
    expect(lifecycle.ADVANCE_BUDGET_MS + 5_000).toBeLessThan(30_000);
  });
});

describe("advanceRaces", () => {
  it("se detiene al agotar el presupuesto y deja el resto para la siguiente pasada", async () => {
    fetchDueRaces.mockResolvedValue(dueRaces(8));
    // Cada liquidación "tarda" 12 s de reloj (payments lento).
    settleRace.mockImplementation(async () => {
      vi.setSystemTime(Date.now() + 12_000);
    });

    const report = await lifecycle.advanceRaces();
    expect(report.ran).toBe(true);
    expect(report.truncated).toBe(true);
    expect(settleRace).toHaveBeenCalledTimes(2); // 0 s -> 12 s -> 24 s (>= 20 s: no empieza la tercera)
    expect(report.finished).toBe(2);
  });

  it("renueva el bloqueo antes de cada carrera, solo si sigue siendo suyo", async () => {
    fetchDueRaces.mockResolvedValue(dueRaces(3));
    settleRace.mockResolvedValue(undefined);
    await lifecycle.advanceRaces();

    const renewals = redisEval.mock.calls.filter(([script]) => String(script).includes("PEXPIRE"));
    expect(renewals).toHaveLength(3);
    for (const call of renewals) {
      expect(call[1]).toBe(1);
      expect(call[2]).toBe("lock:races:advance");
      expect(call[3]).toBe(redisSet.mock.calls[0]?.[1]); // el mismo token con el que se adquirió
      expect(Number(call[4])).toBeGreaterThanOrEqual(30_000);
    }
  });

  it("si pierde el bloqueo interrumpe la pasada sin tocar más carreras", async () => {
    fetchDueRaces.mockResolvedValue(dueRaces(4));
    settleRace.mockResolvedValue(undefined);
    redisEval.mockImplementation(async (script: string) => (String(script).includes("PEXPIRE") ? 0 : 1));

    const report = await lifecycle.advanceRaces();
    expect(report.truncated).toBe(true);
    expect(settleRace).not.toHaveBeenCalled();
    expect(topUpSchedule).not.toHaveBeenCalled();
  });

  it("no hace nada si otra instancia tiene el bloqueo", async () => {
    redisSet.mockResolvedValue(null);
    const report = await lifecycle.advanceRaces();
    expect(report.ran).toBe(false);
    expect(fetchDueRaces).not.toHaveBeenCalled();
  });
});

describe("requestRaceAdvance", () => {
  it("no retiene la petición más de maxWaitMs aunque payments no responda", async () => {
    fetchDueRaces.mockResolvedValue(dueRaces(1));
    settleRace.mockImplementation(() => new Promise<void>(() => undefined)); // colgado

    let done = false;
    const request = lifecycle.requestRaceAdvance(500).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(499);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    await request;
    expect(done).toBe(true);
  });

  it("termina enseguida cuando el avance es rápido y nunca lanza", async () => {
    fetchDueRaces.mockRejectedValue(new Error("fallo de base de datos"));
    await expect(lifecycle.requestRaceAdvance(10_000)).resolves.toBeUndefined();
  });
});
