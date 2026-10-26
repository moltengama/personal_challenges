import { describe, expect, it } from "vitest";
import { UMA_ROSTER } from "./umamusume.js";
import {
  HOUSE_MARGIN,
  MAX_ODDS_X100,
  MIN_ODDS_X100,
  SIM_CHECKPOINTS,
  computeOdds,
  createRng,
  ratingOf,
  simulateRace,
  type SimEntry,
} from "./sim.js";

const field: SimEntry[] = UMA_ROSTER.map((horse) => ({
  horseId: `horse-${horse.slug}`,
  speed: horse.speed,
  stamina: horse.stamina,
  power: horse.power,
  guts: horse.guts,
  wisdom: horse.wisdom,
}));

describe("createRng", () => {
  it("es determinista y devuelve valores en [0, 1)", () => {
    const a = createRng("semilla-1");
    const b = createRng("semilla-1");
    const seqA = Array.from({ length: 50 }, () => a());
    const seqB = Array.from({ length: 50 }, () => b());
    expect(seqA).toEqual(seqB);
    for (const value of seqA) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it("semillas distintas dan secuencias distintas y la media ronda 0.5", () => {
    const a = createRng("a");
    const b = createRng("b");
    expect(a()).not.toBe(b());
    const rng = createRng("media");
    let sum = 0;
    for (let i = 0; i < 5000; i++) sum += rng();
    expect(sum / 5000).toBeGreaterThan(0.47);
    expect(sum / 5000).toBeLessThan(0.53);
  });
});

describe("ratingOf", () => {
  it("pondera por distancia: la velocidad pesa más en cortas y la resistencia en largas", () => {
    const sprinter = { speed: 100, stamina: 40, power: 70, guts: 70, wisdom: 70 };
    const stayer = { speed: 40, stamina: 100, power: 70, guts: 70, wisdom: 70 };
    expect(ratingOf(sprinter, 1200)).toBeGreaterThan(ratingOf(stayer, 1200));
    expect(ratingOf(stayer, 3200)).toBeGreaterThan(ratingOf(sprinter, 3200));
  });

  it("rechaza estadísticas fuera de rango", () => {
    expect(() => ratingOf({ speed: 101, stamina: 1, power: 1, guts: 1, wisdom: 1 })).toThrow(RangeError);
    expect(() => ratingOf({ speed: Number.NaN, stamina: 1, power: 1, guts: 1, wisdom: 1 })).toThrow(RangeError);
  });
});

describe("computeOdds", () => {
  it("aplica un margen de la casa de ~8 % sobre las probabilidades", () => {
    const odds = computeOdds(field, 2000);
    const overround = odds.reduce((sum, entry) => sum + 100 / entry.oddsX100, 0);
    expect(overround).toBeGreaterThan(1 / (1 - HOUSE_MARGIN) - 0.01);
    expect(overround).toBeLessThan(1 / (1 - HOUSE_MARGIN) + 0.01);
    const probabilities = odds.reduce((sum, entry) => sum + entry.winProbability, 0);
    expect(probabilities).toBeCloseTo(1, 10);
  });

  it("el favorito tiene la cuota más baja y todas son enteros dentro de los límites", () => {
    const odds = computeOdds(field, 2400);
    const favourite = [...odds].sort((a, b) => a.oddsX100 - b.oddsX100)[0];
    const best = [...field].sort((a, b) => ratingOf(b, 2400) - ratingOf(a, 2400))[0];
    expect(favourite?.horseId).toBe(best?.horseId);
    for (const entry of odds) {
      expect(Number.isInteger(entry.oddsX100)).toBe(true);
      expect(entry.oddsX100).toBeGreaterThanOrEqual(MIN_ODDS_X100);
      expect(entry.oddsX100).toBeLessThanOrEqual(MAX_ODDS_X100);
    }
  });

  it("respeta el suelo de x1.10 y el techo de x50.00", () => {
    const dominant: SimEntry = { horseId: "a", speed: 100, stamina: 100, power: 100, guts: 100, wisdom: 100 };
    const hopeless: SimEntry = { horseId: "b", speed: 0, stamina: 0, power: 0, guts: 0, wisdom: 0 };
    const odds = computeOdds([dominant, hopeless], 2000);
    expect(odds[0]?.oddsX100).toBe(MIN_ODDS_X100);
    expect(odds[1]?.oddsX100).toBe(MAX_ODDS_X100);
  });

  it("exige al menos dos participantes distintos", () => {
    expect(() => computeOdds([field[0] as SimEntry])).toThrow(RangeError);
    expect(() => computeOdds([field[0] as SimEntry, field[0] as SimEntry])).toThrow(RangeError);
  });
});

describe("simulateRace", () => {
  it("es determinista para la misma semilla e independiente del orden de entrada", () => {
    const a = simulateRace(field, "seed-fija", 2000);
    const b = simulateRace(field, "seed-fija", 2000);
    const shuffled = simulateRace([...field].reverse(), "seed-fija", 2000);
    expect(b).toEqual(a);
    expect(shuffled).toEqual(a);
  });

  it("semillas distintas pueden dar resultados distintos", () => {
    const winners = new Set<string>();
    const orders = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const result = simulateRace(field, `variacion-${i}`, 2000);
      winners.add(result.winnerHorseId);
      orders.add(result.finishers.map((f) => f.horseId).join(","));
    }
    expect(winners.size).toBeGreaterThan(1);
    expect(orders.size).toBeGreaterThan(20);
  });

  it("produce una clasificación coherente: tiempos crecientes, parciales y posiciones", () => {
    const result = simulateRace(field, "coherencia", 2500);
    expect(result.finishers).toHaveLength(field.length);
    expect(new Set(result.finishers.map((f) => f.horseId)).size).toBe(field.length);
    expect(result.winnerHorseId).toBe(result.finishers[0]?.horseId);
    expect(result.checkpointsM).toHaveLength(SIM_CHECKPOINTS);
    expect(result.checkpointsM.at(-1)).toBe(2500);
    expect(result.leaders).toHaveLength(SIM_CHECKPOINTS);

    result.finishers.forEach((finisher, index) => {
      expect(finisher.position).toBe(index + 1);
      expect(Number.isInteger(finisher.timeMs)).toBe(true);
      expect(finisher.timeMs).toBeGreaterThan(100_000);
      expect(finisher.timeMs).toBeLessThan(200_000);
      expect(finisher.splitsMs).toHaveLength(SIM_CHECKPOINTS);
      expect(finisher.splitsMs.at(-1)).toBe(finisher.timeMs);
      for (let k = 1; k < finisher.splitsMs.length; k++) {
        expect(finisher.splitsMs[k] as number).toBeGreaterThan(finisher.splitsMs[k - 1] as number);
      }
      expect(finisher.checkpointPositions.at(-1)).toBe(finisher.position);
      if (index > 0) {
        expect(finisher.timeMs).toBeGreaterThan(result.finishers[index - 1]?.timeMs as number);
      }
    });
    expect(result.finishers[0]?.marginMs).toBe(0);
  });

  it("no incluye la semilla en el resultado", () => {
    const secret = "SEMILLA-SECRETA-123";
    expect(JSON.stringify(simulateRace(field, secret, 2000))).not.toContain(secret);
  });

  it("cualquier caballo puede ganar con alguna semilla", () => {
    const wins = new Map<string, number>();
    for (let i = 0; i < 600; i++) {
      const { winnerHorseId } = simulateRace(field, `ganadores-${i}`, 2000);
      wins.set(winnerHorseId, (wins.get(winnerHorseId) ?? 0) + 1);
    }
    for (const entry of field) {
      expect(wins.get(entry.horseId) ?? 0).toBeGreaterThan(0);
    }
    const favourite = [...field].sort((a, b) => ratingOf(b) - ratingOf(a))[0] as SimEntry;
    const longshot = [...field].sort((a, b) => ratingOf(a) - ratingOf(b))[0] as SimEntry;
    expect(wins.get(favourite.horseId) ?? 0).toBeGreaterThan(wins.get(longshot.horseId) ?? 0);
  });

  it("la frecuencia de victorias se acerca a la probabilidad implícita en las cuotas", () => {
    const odds = computeOdds(field, 2000);
    const runs = 1500;
    const wins = new Map<string, number>();
    for (let i = 0; i < runs; i++) {
      const { winnerHorseId } = simulateRace(field, `calibracion-${i}`, 2000);
      wins.set(winnerHorseId, (wins.get(winnerHorseId) ?? 0) + 1);
    }
    for (const entry of odds) {
      const frequency = (wins.get(entry.horseId) ?? 0) / runs;
      expect(Math.abs(frequency - entry.winProbability)).toBeLessThan(0.05);
    }
  });

  it("valida las entradas", () => {
    expect(() => simulateRace([field[0] as SimEntry], "x", 2000)).toThrow(RangeError);
    expect(() => simulateRace(field, "", 2000)).toThrow(RangeError);
    expect(() => simulateRace(field, "x", 0)).toThrow(RangeError);
  });
});
