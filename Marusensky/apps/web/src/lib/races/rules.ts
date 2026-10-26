// Lógica pura del ciclo de vida de las carreras: sin base de datos, Redis ni reloj implícito.
import { RACE_SEEDS, type RaceSeed } from "@marusensky/shared";
import type { RaceStatus } from "./types";

/** Tiempo que una carrera pasa en curso ("closed") antes de resolverse. */
export const CLOSED_TO_FINISHED_MS = 60_000;
/** Número mínimo de carreras abiertas con salida en el futuro. */
export const MIN_FUTURE_OPEN_RACES = 3;
/** Separación entre salidas consecutivas: entre 5 y 10 minutos. */
export const MIN_GAP_MS = 5 * 60_000;
export const MAX_GAP_MS = 10 * 60_000;
/** Margen para que la primera carrera de un calendario vacío sea apostable. */
export const FIRST_RACE_LEAD_MS = 2 * 60_000;
export const MIN_ENTRANTS = 6;
export const MAX_ENTRANTS = 8;

export type RaceStep = "close" | "finish";

/**
 * Decide qué transiciones corresponden a una carrera en el instante `nowMs`:
 * - abierta y pasada su hora de salida -> cerrar;
 * - cerrada y pasados `CLOSED_TO_FINISHED_MS` desde la salida -> terminar.
 * Una carrera abierta muy atrasada (servidor parado) encadena ambos pasos.
 * Las carreras terminadas no cambian nunca.
 */
export function planRaceSteps(status: RaceStatus, startsAtMs: number, nowMs: number): RaceStep[] {
  if (!Number.isFinite(startsAtMs) || !Number.isFinite(nowMs)) return [];
  const steps: RaceStep[] = [];
  let current = status;
  if (current === "open" && nowMs >= startsAtMs) {
    steps.push("close");
    current = "closed";
  }
  if (current === "closed" && nowMs >= startsAtMs + CLOSED_TO_FINISHED_MS) {
    steps.push("finish");
  }
  return steps;
}

/** Segundos que faltan para un instante (nunca negativo), redondeando hacia arriba. */
export function secondsUntil(targetMs: number, nowMs: number): number {
  return Math.max(0, Math.ceil((targetMs - nowMs) / 1000));
}

/** Entero aleatorio uniforme en [min, max] a partir de un generador en [0, 1). */
export function randomIntBetween(rand: () => number, min: number, max: number): number {
  return min + Math.min(max - min, Math.floor(rand() * (max - min + 1)));
}

/**
 * Calcula las horas de salida que faltan para mantener `minFuture` carreras abiertas en el
 * futuro. `existingFutureStartsMs` son las salidas ya programadas (posteriores a `nowMs`).
 */
export function planNewRaceStarts(
  existingFutureStartsMs: readonly number[],
  nowMs: number,
  rand: () => number,
  minFuture: number = MIN_FUTURE_OPEN_RACES,
): number[] {
  const missing = Math.max(0, minFuture - existingFutureStartsMs.length);
  if (missing === 0) return [];
  let last = existingFutureStartsMs.length > 0 ? Math.max(...existingFutureStartsMs) : nowMs + FIRST_RACE_LEAD_MS;
  const starts: number[] = [];
  for (let i = 0; i < missing; i++) {
    if (i > 0 || existingFutureStartsMs.length > 0) {
      // Los huecos son múltiplos de 15 s para que los horarios resulten legibles.
      const gapSteps = randomIntBetween(rand, MIN_GAP_MS / 15_000, MAX_GAP_MS / 15_000);
      last += gapSteps * 15_000;
    }
    starts.push(last);
  }
  return starts;
}

/** Rota los nombres de `RACE_SEEDS` según cuántas carreras existen ya. */
export function pickRaceSeed(existingRaceCount: number, offset = 0, seeds: readonly RaceSeed[] = RACE_SEEDS): RaceSeed {
  if (seeds.length === 0) throw new RangeError("No hay carreras semilla");
  const index = (((existingRaceCount + offset) % seeds.length) + seeds.length) % seeds.length;
  return seeds[index] as RaceSeed;
}

/** Slug único por carrera: base + marca UTC al minuto (p. ej. arima-kinen-202610241535). */
export function raceSlug(baseSlug: string, startsAtMs: number): string {
  const d = new Date(startsAtMs);
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  const stamp = `${pad(d.getUTCFullYear(), 4)}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}`;
  return `${baseSlug}-${stamp}`;
}

/** Selecciona entre MIN_ENTRANTS y MAX_ENTRANTS participantes distintos (mezcla Fisher-Yates). */
export function pickEntrants<T>(pool: readonly T[], rand: () => number): T[] {
  if (pool.length < 2) throw new RangeError("Hacen falta al menos dos caballos");
  const upper = Math.min(MAX_ENTRANTS, pool.length);
  const lower = Math.min(MIN_ENTRANTS, upper);
  const count = randomIntBetween(rand, lower, upper);
  const copy = [...pool];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(rand() * (i + 1)));
    const a = copy[i] as T;
    copy[i] = copy[j] as T;
    copy[j] = a;
  }
  return copy.slice(0, count);
}

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Valida un slug recibido por URL antes de usarlo en consultas. */
export function isValidSlug(value: unknown): value is string {
  return typeof value === "string" && value.length >= 1 && value.length <= 80 && SLUG_RE.test(value);
}
