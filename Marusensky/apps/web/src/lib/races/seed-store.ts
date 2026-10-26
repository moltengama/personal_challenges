// ÚNICO módulo que lee la columna races.seed. Solo se importa desde código de servidor
// (ciclo de vida y reconstrucción de resultados). Ninguna API ni página debe devolver la semilla.
import { buildRaceResult, type RaceResultView, type ResultHorse } from "./result";
import type { Queryable, RaceStatus } from "./types";

export interface DueRace {
  id: string;
  status: RaceStatus;
  startsAtMs: number;
}

/** Carreras abiertas o cerradas cuya hora de salida ya pasó (las más antiguas primero). */
export async function fetchDueRaces(db: Queryable, now: Date, limit = 20): Promise<DueRace[]> {
  const { rows } = await db.query<{ id: string; status: RaceStatus; starts_at: Date }>(
    `SELECT id, status, starts_at
       FROM web.races
      WHERE status IN ('open', 'closed') AND starts_at <= $1
      ORDER BY starts_at ASC
      LIMIT $2`,
    [now, limit],
  );
  return rows.map((row) => ({ id: row.id, status: row.status, startsAtMs: row.starts_at.getTime() }));
}

/** open -> closed. Devuelve false si otra instancia ya la cerró. */
export async function markClosed(db: Queryable, raceId: string): Promise<boolean> {
  const result = await db.query(`UPDATE web.races SET status = 'closed' WHERE id = $1 AND status = 'open'`, [raceId]);
  return (result.rowCount ?? 0) > 0;
}

export interface RaceToSettle {
  id: string;
  seed: string;
  distanceM: number;
  horses: ResultHorse[];
}

function toResultHorse(row: HorseRow): ResultHorse {
  return {
    horseId: row.horse_id,
    slug: row.slug,
    name: row.name,
    speed: row.speed,
    stamina: row.stamina,
    power: row.power,
    guts: row.guts,
    wisdom: row.wisdom,
  };
}

interface HorseRow {
  race_id: string;
  horse_id: string;
  slug: string;
  name: string;
  speed: number;
  stamina: number;
  power: number;
  guts: number;
  wisdom: number;
}

const ENTRY_HORSE_SQL = `
  SELECT e.race_id, e.horse_id, h.slug, h.name, h.speed, h.stamina, h.power, h.guts, h.wisdom
    FROM web.race_entries e
    JOIN web.horses h ON h.id = e.horse_id`;

/** Carrera cerrada lista para resolverse (con su semilla). null si ya no está cerrada. */
export async function fetchRaceToSettle(db: Queryable, raceId: string): Promise<RaceToSettle | null> {
  const race = await db.query<{ id: string; seed: string; distance_m: number }>(
    `SELECT id, seed, distance_m FROM web.races WHERE id = $1 AND status = 'closed'`,
    [raceId],
  );
  const row = race.rows[0];
  if (!row) return null;
  const entries = await db.query<HorseRow>(`${ENTRY_HORSE_SQL} WHERE e.race_id = $1`, [raceId]);
  return { id: row.id, seed: row.seed, distanceM: row.distance_m, horses: entries.rows.map(toResultHorse) };
}

/** closed -> finished con ganador. Devuelve false si otra instancia ya la terminó. */
export async function markFinished(db: Queryable, raceId: string, winnerHorseId: string): Promise<boolean> {
  const result = await db.query(
    `UPDATE web.races SET status = 'finished', winner_horse_id = $2 WHERE id = $1 AND status = 'closed'`,
    [raceId, winnerHorseId],
  );
  return (result.rowCount ?? 0) > 0;
}

/**
 * Clasificación de una carrera terminada. La consulta solo lee la semilla si el estado es
 * 'finished', por lo que nunca puede adelantar el resultado de una carrera en curso.
 */
export async function fetchFinishedResult(db: Queryable, raceId: string): Promise<RaceResultView | null> {
  const race = await db.query<{ seed: string; distance_m: number; winner_horse_id: string }>(
    `SELECT seed, distance_m, winner_horse_id
       FROM web.races
      WHERE id = $1 AND status = 'finished' AND winner_horse_id IS NOT NULL`,
    [raceId],
  );
  const row = race.rows[0];
  if (!row) return null;
  const entries = await db.query<HorseRow>(`${ENTRY_HORSE_SQL} WHERE e.race_id = $1`, [raceId]);
  return buildRaceResult(entries.rows.map(toResultHorse), row.seed, row.distance_m, row.winner_horse_id);
}

export interface HorseRaceResult {
  raceId: string;
  raceSlug: string;
  raceName: string;
  distanceM: number;
  startsAt: string;
  won: boolean;
  /** null si no se pudo reconstruir la clasificación. */
  position: number | null;
  fieldSize: number;
  timeMs: number | null;
}

/** Últimos resultados (carreras terminadas) de un caballo. */
export async function fetchRecentResultsForHorse(
  db: Queryable,
  horseId: string,
  limit = 8,
): Promise<HorseRaceResult[]> {
  const races = await db.query<{
    id: string;
    slug: string;
    name: string;
    distance_m: number;
    starts_at: Date;
    winner_horse_id: string;
    seed: string;
  }>(
    `SELECT r.id, r.slug, r.name, r.distance_m, r.starts_at, r.winner_horse_id, r.seed
       FROM web.race_entries e
       JOIN web.races r ON r.id = e.race_id
      WHERE e.horse_id = $1 AND r.status = 'finished' AND r.winner_horse_id IS NOT NULL
      ORDER BY r.starts_at DESC
      LIMIT $2`,
    [horseId, limit],
  );
  if (races.rows.length === 0) return [];

  const entries = await db.query<HorseRow>(`${ENTRY_HORSE_SQL} WHERE e.race_id = ANY($1::uuid[])`, [
    races.rows.map((race) => race.id),
  ]);
  const byRace = new Map<string, ResultHorse[]>();
  for (const entry of entries.rows) {
    const list = byRace.get(entry.race_id) ?? [];
    list.push(toResultHorse(entry));
    byRace.set(entry.race_id, list);
  }

  return races.rows.map((race) => {
    const field = byRace.get(race.id) ?? [];
    const view = buildRaceResult(field, race.seed, race.distance_m, race.winner_horse_id);
    const row = view?.rows.find((candidate) => candidate.horseId === horseId) ?? null;
    return {
      raceId: race.id,
      raceSlug: race.slug,
      raceName: race.name,
      distanceM: race.distance_m,
      startsAt: race.starts_at.toISOString(),
      won: race.winner_horse_id === horseId,
      position: row ? row.position : race.winner_horse_id === horseId ? 1 : null,
      fieldSize: field.length,
      timeMs: row ? row.timeMs : null,
    };
  });
}
