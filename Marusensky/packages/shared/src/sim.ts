/**
 * Simulador de carreras y cálculo de cuotas.
 *
 * - Determinista: el resultado depende solo de (entradas, semilla, distancia).
 * - La puntuación de cada caballo es `rating + T * Gumbel`, de modo que la probabilidad
 *   de victoria es exactamente softmax(rating / T). Las cuotas se derivan de esa misma
 *   distribución, así el margen de la casa es real y no depende de la suerte del simulador.
 * - La semilla debe generarse y guardarse en el servidor; este módulo nunca la devuelve.
 */

export interface HorseStats {
  speed: number;
  stamina: number;
  power: number;
  guts: number;
  wisdom: number;
}

export interface SimEntry extends HorseStats {
  horseId: string;
}

export type RunningStyle = "front" | "stalker" | "closer";

export interface SimFinisher {
  horseId: string;
  /** Posición final, empezando en 1. */
  position: number;
  timeMs: number;
  /** Diferencia con el ganador (0 para el ganador). */
  marginMs: number;
  avgSpeedKmh: number;
  /** Tiempo acumulado en cada punto de control; el último coincide con `timeMs`. */
  splitsMs: number[];
  /** Posición en cada punto de control; la última coincide con `position`. */
  checkpointPositions: number[];
  style: RunningStyle;
}

export interface SimResult {
  distanceM: number;
  winnerHorseId: string;
  /** Ordenados por posición de llegada. */
  finishers: SimFinisher[];
  /** Distancia acumulada (m) de cada punto de control. */
  checkpointsM: number[];
  /** Caballo que iba en cabeza en cada punto de control. */
  leaders: string[];
  leadChanges: number;
  /** Los dos primeros llegan con menos de 100 ms de diferencia. */
  photoFinish: boolean;
  /** Ganó un caballo que no era el de mayor rating. */
  upset: boolean;
  /** Mayor remontada entre el primer cuarto de carrera y la meta. */
  biggestComeback: { horseId: string; placesGained: number } | null;
}

export interface OddsEntry {
  horseId: string;
  oddsX100: number;
  /** Probabilidad de victoria estimada (sin margen), entre 0 y 1. */
  winProbability: number;
}

export const HOUSE_MARGIN = 0.08;
export const MIN_ODDS_X100 = 110;
export const MAX_ODDS_X100 = 5000;
export const SIM_CHECKPOINTS = 8;
/** Temperatura del modelo: a mayor valor, más impredecibles son las carreras. */
export const SIM_TEMPERATURE = 5;

const PHOTO_FINISH_MS = 100;

/* ------------------------------------------------------------------ */
/* PRNG determinista                                                    */
/* ------------------------------------------------------------------ */

/** Hash de cadena a cuatro enteros de 32 bits (variante xmur3). */
export function hashSeed(seed: string): [number, number, number, number] {
  let h = (1779033703 ^ seed.length) >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  const next = (): number => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return h >>> 0;
  };
  return [next(), next(), next(), next()];
}

/** Generador sfc32 inicializado desde una cadena. Devuelve valores en [0, 1). */
export function createRng(seed: string): () => number {
  let [a, b, c, d] = hashSeed(seed);
  const next = (): number => {
    a |= 0;
    b |= 0;
    c |= 0;
    d |= 0;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  for (let i = 0; i < 16; i++) next();
  return next;
}

/* ------------------------------------------------------------------ */
/* Rating y cuotas                                                      */
/* ------------------------------------------------------------------ */

function assertStats(stats: HorseStats): void {
  for (const value of [stats.speed, stats.stamina, stats.power, stats.guts, stats.wisdom]) {
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      throw new RangeError("Estadística fuera de rango (0-100)");
    }
  }
}

function assertDistance(distanceM: number): void {
  if (!Number.isFinite(distanceM) || distanceM < 400 || distanceM > 10_000) {
    throw new RangeError("Distancia fuera de rango");
  }
}

/**
 * Valoración global (0-100) a partir de las estadísticas. En distancias largas pesa más la
 * resistencia y en las cortas la velocidad.
 */
export function ratingOf(horse: HorseStats, distanceM = 2000): number {
  assertStats(horse);
  assertDistance(distanceM);
  const shift = Math.min(1, Math.max(-1, (distanceM - 2000) / 1000));
  const wSpeed = 0.34 - 0.1 * shift;
  const wStamina = 0.22 + 0.1 * shift;
  return wSpeed * horse.speed + wStamina * horse.stamina + 0.18 * horse.power + 0.14 * horse.guts + 0.12 * horse.wisdom;
}

function assertEntries(entries: readonly SimEntry[]): void {
  if (entries.length < 2) throw new RangeError("Una carrera necesita al menos dos participantes");
  const ids = new Set(entries.map((entry) => entry.horseId));
  if (ids.size !== entries.length) throw new RangeError("Participantes duplicados");
}

/** Probabilidades de victoria (softmax de rating / T), en el orden de entrada. */
function winProbabilities(ratings: readonly number[]): number[] {
  const max = Math.max(...ratings);
  const strengths = ratings.map((rating) => Math.exp((rating - max) / SIM_TEMPERATURE));
  const total = strengths.reduce((sum, value) => sum + value, 0);
  return strengths.map((value) => value / total);
}

/**
 * Cuotas por caballo (en el orden recibido). Cuota ofrecida = (1 - margen) / probabilidad,
 * en centésimas, con suelo en x1.10 y techo en x50.00.
 */
export function computeOdds(horses: readonly SimEntry[], distanceM = 2000): OddsEntry[] {
  assertEntries(horses);
  const probabilities = winProbabilities(horses.map((horse) => ratingOf(horse, distanceM)));
  return horses.map((horse, index) => {
    const probability = probabilities[index] ?? 0;
    const raw = Math.round((100 * (1 - HOUSE_MARGIN)) / probability);
    return {
      horseId: horse.horseId,
      oddsX100: Math.min(MAX_ODDS_X100, Math.max(MIN_ODDS_X100, raw)),
      winProbability: probability,
    };
  });
}

/* ------------------------------------------------------------------ */
/* Simulación                                                           */
/* ------------------------------------------------------------------ */

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

function gumbel(rng: () => number): number {
  const u = clamp(rng(), 1e-12, 1 - 1e-12);
  return -Math.log(-Math.log(u));
}

/** Velocidad media de referencia (m/s) según distancia. */
function referenceSpeed(distanceM: number): number {
  return 17.6 - 0.0005 * distanceM;
}

interface Draft {
  entry: SimEntry;
  score: number;
  timeMs: number;
  weights: number[];
}

/** Pesos por segmento: reparten el tiempo total a lo largo de la carrera (solo ambientación). */
function segmentWeights(entry: SimEntry, distanceM: number, rng: () => number): number[] {
  const closerBias = (entry.stamina + entry.guts - entry.speed - entry.power) / 400;
  const bias = clamp(closerBias * 1.5 + (rng() - 0.5) * 0.06, -0.12, 0.12);
  const staminaNeeded = distanceM / 30;
  const fade = clamp((staminaNeeded - entry.stamina) / staminaNeeded, 0, 0.5);
  const startDrag = ((100 - entry.power) / 100) * 0.12;
  const finalKick = (entry.guts / 100) * 0.06;
  const noiseScale = 0.03 + ((100 - entry.wisdom) / 100) * 0.05;

  const weights: number[] = [];
  for (let k = 0; k < SIM_CHECKPOINTS; k++) {
    const x = (k + 0.5) / SIM_CHECKPOINTS;
    let w = 1 + bias * (1 - 2 * x);
    if (k === 0) w += startDrag;
    if (k === SIM_CHECKPOINTS - 1) w -= finalKick;
    if (x > 0.6) w += fade * 0.5 * ((x - 0.6) / 0.4);
    w += (rng() - 0.5) * 2 * noiseScale;
    weights.push(Math.max(0.5, w));
  }
  return weights;
}

function styleOf(earlyPosition: number, fieldSize: number): RunningStyle {
  if (earlyPosition <= Math.max(1, Math.round(fieldSize * 0.3))) return "front";
  if (earlyPosition > fieldSize / 2) return "closer";
  return "stalker";
}

/**
 * Simula una carrera. El orden de `entries` no influye en el resultado. No devuelve ni
 * conserva la semilla.
 */
export function simulateRace(entries: readonly SimEntry[], seed: string, distanceM: number): SimResult {
  assertEntries(entries);
  assertDistance(distanceM);
  if (seed.length === 0) throw new RangeError("Semilla vacía");

  const sorted = [...entries].sort((a, b) => (a.horseId < b.horseId ? -1 : a.horseId > b.horseId ? 1 : 0));
  const rng = createRng(seed);
  const reference = referenceSpeed(distanceM);

  const drafts: Draft[] = sorted.map((entry) => {
    const rating = ratingOf(entry, distanceM);
    const score = rating + SIM_TEMPERATURE * gumbel(rng);
    const speed = clamp(reference + 0.06 * (score - 84), 10, 22);
    return {
      entry,
      score,
      timeMs: Math.round((distanceM / speed) * 1000),
      weights: segmentWeights(entry, distanceM, rng),
    };
  });

  // Orden de llegada por puntuación; los empates se rompen por identificador.
  const ordered = [...drafts].sort((a, b) => b.score - a.score || (a.entry.horseId < b.entry.horseId ? -1 : 1));
  for (let i = 1; i < ordered.length; i++) {
    const previous = ordered[i - 1];
    const current = ordered[i];
    if (previous && current && current.timeMs <= previous.timeMs) current.timeMs = previous.timeMs + 1;
  }

  // Tiempos acumulados por punto de control.
  const splits = new Map<string, number[]>();
  for (const draft of ordered) {
    const total = draft.weights.reduce((sum, w) => sum + w, 0);
    let acc = 0;
    const cumulative = draft.weights.map((w, k) => {
      acc += w;
      return k === draft.weights.length - 1 ? draft.timeMs : Math.round((acc / total) * draft.timeMs);
    });
    splits.set(draft.entry.horseId, cumulative);
  }

  const finalPosition = new Map(ordered.map((draft, index) => [draft.entry.horseId, index + 1]));

  // Posición en cada punto de control (tiempo acumulado menor = más adelante).
  const positionsAt: Map<string, number>[] = [];
  const leaders: string[] = [];
  for (let k = 0; k < SIM_CHECKPOINTS; k++) {
    const ranking = [...ordered].sort((a, b) => {
      const ta = splits.get(a.entry.horseId)?.[k] ?? 0;
      const tb = splits.get(b.entry.horseId)?.[k] ?? 0;
      return ta - tb || (finalPosition.get(a.entry.horseId) ?? 0) - (finalPosition.get(b.entry.horseId) ?? 0);
    });
    positionsAt.push(new Map(ranking.map((draft, index) => [draft.entry.horseId, index + 1])));
    const leader = ranking[0];
    if (leader) leaders.push(leader.entry.horseId);
  }

  let leadChanges = 0;
  for (let k = 1; k < leaders.length; k++) if (leaders[k] !== leaders[k - 1]) leadChanges++;

  const winnerDraft = ordered[0];
  const runnerUp = ordered[1];
  if (!winnerDraft || !runnerUp) throw new RangeError("Simulación sin participantes");

  const fieldSize = ordered.length;
  const earlyIndex = Math.max(0, Math.floor(SIM_CHECKPOINTS / 4) - 1);
  const finishers: SimFinisher[] = ordered.map((draft, index) => {
    const id = draft.entry.horseId;
    const checkpointPositions = positionsAt.map((map) => map.get(id) ?? fieldSize);
    return {
      horseId: id,
      position: index + 1,
      timeMs: draft.timeMs,
      marginMs: draft.timeMs - winnerDraft.timeMs,
      avgSpeedKmh: Math.round(((distanceM / draft.timeMs) * 3600) * 10) / 10,
      splitsMs: splits.get(id) ?? [],
      checkpointPositions,
      style: styleOf(checkpointPositions[earlyIndex] ?? fieldSize, fieldSize),
    };
  });

  let biggestComeback: SimResult["biggestComeback"] = null;
  for (const finisher of finishers) {
    const gained = (finisher.checkpointPositions[earlyIndex] ?? finisher.position) - finisher.position;
    if (gained > 0 && (!biggestComeback || gained > biggestComeback.placesGained)) {
      biggestComeback = { horseId: finisher.horseId, placesGained: gained };
    }
  }

  const topRated = drafts.reduce((best, draft) => {
    const bestRating = ratingOf(best.entry, distanceM);
    const rating = ratingOf(draft.entry, distanceM);
    return rating > bestRating ? draft : best;
  });

  return {
    distanceM,
    winnerHorseId: winnerDraft.entry.horseId,
    finishers,
    checkpointsM: Array.from({ length: SIM_CHECKPOINTS }, (_, k) => Math.round(((k + 1) * distanceM) / SIM_CHECKPOINTS)),
    leaders,
    leadChanges,
    photoFinish: runnerUp.timeMs - winnerDraft.timeMs < PHOTO_FINISH_MS,
    upset: winnerDraft.entry.horseId !== topRated.entry.horseId,
    biggestComeback,
  };
}
