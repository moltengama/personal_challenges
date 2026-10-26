import { describe, expect, it } from "vitest";
import { RACE_SEEDS } from "@marusensky/shared";
import {
  CLOSED_TO_FINISHED_MS,
  MAX_ENTRANTS,
  MAX_GAP_MS,
  MIN_ENTRANTS,
  MIN_FUTURE_OPEN_RACES,
  MIN_GAP_MS,
  isValidSlug,
  pickEntrants,
  pickRaceSeed,
  planNewRaceStarts,
  planRaceSteps,
  raceSlug,
  randomIntBetween,
  secondsUntil,
} from "./rules";

/** Generador determinista para las pruebas (LCG). */
function seededRand(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const T0 = Date.UTC(2026, 9, 24, 15, 0, 0);

describe("planRaceSteps", () => {
  it("no hace nada antes de la hora de salida", () => {
    expect(planRaceSteps("open", T0, T0 - 1)).toEqual([]);
    expect(planRaceSteps("open", T0, T0 - 3_600_000)).toEqual([]);
  });

  it("cierra una carrera abierta cuando llega su hora de salida", () => {
    expect(planRaceSteps("open", T0, T0)).toEqual(["close"]);
    expect(planRaceSteps("open", T0, T0 + CLOSED_TO_FINISHED_MS - 1)).toEqual(["close"]);
  });

  it("no termina una carrera cerrada antes de 60 s", () => {
    expect(planRaceSteps("closed", T0, T0 + CLOSED_TO_FINISHED_MS - 1)).toEqual([]);
  });

  it("termina una carrera cerrada pasados 60 s", () => {
    expect(planRaceSteps("closed", T0, T0 + CLOSED_TO_FINISHED_MS)).toEqual(["finish"]);
    expect(planRaceSteps("closed", T0, T0 + 10 * CLOSED_TO_FINISHED_MS)).toEqual(["finish"]);
  });

  it("encadena cierre y final si el servidor estuvo parado", () => {
    expect(planRaceSteps("open", T0, T0 + CLOSED_TO_FINISHED_MS)).toEqual(["close", "finish"]);
    expect(planRaceSteps("open", T0, T0 + 86_400_000)).toEqual(["close", "finish"]);
  });

  it("nunca modifica una carrera terminada", () => {
    expect(planRaceSteps("finished", T0, T0 + 86_400_000)).toEqual([]);
  });

  it("ignora tiempos no finitos", () => {
    expect(planRaceSteps("open", Number.NaN, T0)).toEqual([]);
    expect(planRaceSteps("closed", T0, Number.POSITIVE_INFINITY)).toEqual([]);
  });

  it("es idempotente: aplicar el plan dos veces con el mismo reloj no repite pasos", () => {
    const first = planRaceSteps("open", T0, T0 + 5_000);
    const next = first.includes("close") ? "closed" : "open";
    expect(planRaceSteps(next, T0, T0 + 5_000)).toEqual([]);
  });
});

describe("secondsUntil", () => {
  it("redondea hacia arriba y no baja de cero", () => {
    expect(secondsUntil(T0 + 1_001, T0)).toBe(2);
    expect(secondsUntil(T0 + 1_000, T0)).toBe(1);
    expect(secondsUntil(T0, T0 + 5_000)).toBe(0);
  });
});

describe("planNewRaceStarts", () => {
  it("con el calendario vacío crea las carreras mínimas, la primera con margen para apostar", () => {
    const starts = planNewRaceStarts([], T0, seededRand(1));
    expect(starts).toHaveLength(MIN_FUTURE_OPEN_RACES);
    expect(starts[0]).toBeGreaterThan(T0);
    expect((starts[0] as number) - T0).toBeGreaterThanOrEqual(60_000);
  });

  it("separa las salidas entre 5 y 10 minutos y en orden creciente", () => {
    for (let seed = 1; seed <= 50; seed++) {
      const starts = planNewRaceStarts([], T0, seededRand(seed), 6);
      for (let i = 1; i < starts.length; i++) {
        const gap = (starts[i] as number) - (starts[i - 1] as number);
        expect(gap).toBeGreaterThanOrEqual(MIN_GAP_MS);
        expect(gap).toBeLessThanOrEqual(MAX_GAP_MS);
      }
    }
  });

  it("continúa a partir de la última salida existente", () => {
    const existing = [T0 + 120_000, T0 + 600_000];
    const starts = planNewRaceStarts(existing, T0, seededRand(7));
    expect(starts).toHaveLength(MIN_FUTURE_OPEN_RACES - existing.length);
    const gap = (starts[0] as number) - (T0 + 600_000);
    expect(gap).toBeGreaterThanOrEqual(MIN_GAP_MS);
    expect(gap).toBeLessThanOrEqual(MAX_GAP_MS);
  });

  it("no crea nada si ya hay suficientes", () => {
    const existing = [T0 + 1, T0 + 2, T0 + 3, T0 + 4];
    expect(planNewRaceStarts(existing, T0, seededRand(3))).toEqual([]);
  });
});

describe("pickRaceSeed y raceSlug", () => {
  it("rota los nombres de RACE_SEEDS", () => {
    const names = Array.from({ length: RACE_SEEDS.length * 2 }, (_, i) => pickRaceSeed(i).slug);
    expect(names.slice(0, RACE_SEEDS.length)).toEqual(RACE_SEEDS.map((seed) => seed.slug));
    expect(names.slice(RACE_SEEDS.length)).toEqual(RACE_SEEDS.map((seed) => seed.slug));
    expect(pickRaceSeed(0, 1).slug).toBe(RACE_SEEDS[1]?.slug);
  });

  it("genera slugs válidos y distintos para salidas distintas", () => {
    const a = raceSlug("arima-kinen", T0);
    const b = raceSlug("arima-kinen", T0 + 60_000);
    expect(a).toBe("arima-kinen-202610241500");
    expect(a).not.toBe(b);
    expect(isValidSlug(a)).toBe(true);
  });
});

describe("pickEntrants", () => {
  const pool = Array.from({ length: 8 }, (_, i) => `h${i}`);

  it("elige entre 6 y 8 participantes distintos del grupo", () => {
    for (let seed = 1; seed <= 100; seed++) {
      const picked = pickEntrants(pool, seededRand(seed));
      expect(picked.length).toBeGreaterThanOrEqual(MIN_ENTRANTS);
      expect(picked.length).toBeLessThanOrEqual(MAX_ENTRANTS);
      expect(new Set(picked).size).toBe(picked.length);
      for (const horse of picked) expect(pool).toContain(horse);
    }
  });

  it("con un grupo pequeño usa todos los disponibles", () => {
    expect(pickEntrants(["a", "b", "c"], seededRand(1))).toHaveLength(3);
  });

  it("rechaza grupos de menos de dos caballos", () => {
    expect(() => pickEntrants(["a"], seededRand(1))).toThrow(RangeError);
  });

  it("no modifica el grupo original", () => {
    const copy = [...pool];
    pickEntrants(pool, seededRand(9));
    expect(pool).toEqual(copy);
  });
});

describe("randomIntBetween e isValidSlug", () => {
  it("devuelve enteros dentro del rango, incluidos los extremos", () => {
    const seen = new Set<number>();
    const rand = seededRand(11);
    for (let i = 0; i < 500; i++) seen.add(randomIntBetween(rand, 3, 6));
    expect([...seen].sort()).toEqual([3, 4, 5, 6]);
    expect(randomIntBetween(() => 0.999999999, 1, 2)).toBe(2);
  });

  it("acepta slugs seguros y rechaza el resto", () => {
    expect(isValidSlug("oguri-cap")).toBe(true);
    expect(isValidSlug("arima-kinen-202610241500")).toBe(true);
    for (const bad of ["", "Oguri", "a b", "../etc", "a;drop", "-x", "x-", "a--b", "x".repeat(81), 12, null, undefined]) {
      expect(isValidSlug(bad)).toBe(false);
    }
  });
});
