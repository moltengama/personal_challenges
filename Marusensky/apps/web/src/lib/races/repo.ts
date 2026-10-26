// Consultas tipadas de lectura (parametrizadas). Ninguna selecciona la semilla secreta de la carrera.
import { topFavorites } from "./format";
import type { Horse, HorseRecord, Queryable, Race, RaceEntry, RaceStatus, RaceWithFavorites, Surface } from "./types";

interface RaceRow {
  id: string;
  slug: string;
  name: string;
  distance_m: number;
  surface: Surface;
  venue: string;
  status: RaceStatus;
  starts_at: Date;
  winner_horse_id: string | null;
}

interface HorseRow {
  id: string;
  slug: string;
  name: string;
  speed: number;
  stamina: number;
  power: number;
  guts: number;
  wisdom: number;
  blurb: string;
}

interface EntryRow extends HorseRow {
  race_id: string;
  odds_x100: number;
}

// El ganador solo se expone cuando la carrera está terminada.
const RACE_COLUMNS = `r.id, r.slug, r.name, r.distance_m, r.surface, r.venue, r.status, r.starts_at,
  CASE WHEN r.status = 'finished' THEN r.winner_horse_id END AS winner_horse_id`;

const HORSE_COLUMNS = "h.id, h.slug, h.name, h.speed, h.stamina, h.power, h.guts, h.wisdom, h.blurb";

function toRace(row: RaceRow): Race {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    distanceM: row.distance_m,
    surface: row.surface,
    venue: row.venue,
    status: row.status,
    startsAt: row.starts_at.toISOString(),
    winnerHorseId: row.status === "finished" ? row.winner_horse_id : null,
  };
}

function toHorse(row: HorseRow): Horse {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    speed: row.speed,
    stamina: row.stamina,
    power: row.power,
    guts: row.guts,
    wisdom: row.wisdom,
    blurb: row.blurb,
  };
}

function toEntry(row: EntryRow): RaceEntry {
  return { raceId: row.race_id, horseId: row.id, oddsX100: row.odds_x100, horse: toHorse(row) };
}

export async function listHorses(db: Queryable): Promise<Horse[]> {
  const { rows } = await db.query<HorseRow>(`SELECT ${HORSE_COLUMNS} FROM web.horses h ORDER BY h.name ASC`);
  return rows.map(toHorse);
}

export async function getHorseBySlug(db: Queryable, slug: string): Promise<Horse | null> {
  const { rows } = await db.query<HorseRow>(`SELECT ${HORSE_COLUMNS} FROM web.horses h WHERE h.slug = $1`, [slug]);
  const row = rows[0];
  return row ? toHorse(row) : null;
}

/** Carreras disputadas y victorias por caballo (solo carreras terminadas). */
export async function listHorseRecords(db: Queryable): Promise<Map<string, HorseRecord>> {
  const { rows } = await db.query<{ horse_id: string; runs: number; wins: number }>(
    `SELECT e.horse_id,
            count(*)::int AS runs,
            count(*) FILTER (WHERE r.winner_horse_id = e.horse_id)::int AS wins
       FROM web.race_entries e
       JOIN web.races r ON r.id = e.race_id
      WHERE r.status = 'finished'
      GROUP BY e.horse_id`,
  );
  return new Map(rows.map((row) => [row.horse_id, { runs: row.runs, wins: row.wins }]));
}

export async function getHorseRecord(db: Queryable, horseId: string): Promise<HorseRecord> {
  const { rows } = await db.query<{ runs: number; wins: number }>(
    `SELECT count(*)::int AS runs,
            count(*) FILTER (WHERE r.winner_horse_id = e.horse_id)::int AS wins
       FROM web.race_entries e
       JOIN web.races r ON r.id = e.race_id
      WHERE e.horse_id = $1 AND r.status = 'finished'`,
    [horseId],
  );
  return rows[0] ?? { runs: 0, wins: 0 };
}

export async function getRaceBySlug(db: Queryable, slug: string): Promise<Race | null> {
  const { rows } = await db.query<RaceRow>(`SELECT ${RACE_COLUMNS} FROM web.races r WHERE r.slug = $1`, [slug]);
  const row = rows[0];
  return row ? toRace(row) : null;
}

/** Participantes de una carrera con su cuota, favoritos primero. */
export async function getRaceEntries(db: Queryable, raceId: string): Promise<RaceEntry[]> {
  const { rows } = await db.query<EntryRow>(
    `SELECT e.race_id, e.odds_x100, ${HORSE_COLUMNS}
       FROM web.race_entries e
       JOIN web.horses h ON h.id = e.horse_id
      WHERE e.race_id = $1
      ORDER BY e.odds_x100 ASC, h.name ASC`,
    [raceId],
  );
  return rows.map(toEntry);
}

async function entriesByRace(db: Queryable, raceIds: string[]): Promise<Map<string, RaceEntry[]>> {
  const grouped = new Map<string, RaceEntry[]>();
  if (raceIds.length === 0) return grouped;
  const { rows } = await db.query<EntryRow>(
    `SELECT e.race_id, e.odds_x100, ${HORSE_COLUMNS}
       FROM web.race_entries e
       JOIN web.horses h ON h.id = e.horse_id
      WHERE e.race_id = ANY($1::uuid[])
      ORDER BY e.odds_x100 ASC, h.name ASC`,
    [raceIds],
  );
  for (const row of rows) {
    const list = grouped.get(row.race_id) ?? [];
    list.push(toEntry(row));
    grouped.set(row.race_id, list);
  }
  return grouped;
}

export interface RaceListing {
  /** Abiertas y en curso, por hora de salida ascendente. */
  upcoming: RaceWithFavorites[];
  /** Últimas carreras terminadas, la más reciente primero. */
  recent: RaceWithFavorites[];
}

export const UPCOMING_LIMIT = 12;
export const RECENT_LIMIT = 6;

export async function listRaces(db: Queryable): Promise<RaceListing> {
  const [active, finished] = await Promise.all([
    db.query<RaceRow>(
      `SELECT ${RACE_COLUMNS} FROM web.races r
        WHERE r.status IN ('open', 'closed')
        ORDER BY r.starts_at ASC
        LIMIT $1`,
      [UPCOMING_LIMIT],
    ),
    db.query<RaceRow>(
      `SELECT ${RACE_COLUMNS} FROM web.races r
        WHERE r.status = 'finished'
        ORDER BY r.starts_at DESC
        LIMIT $1`,
      [RECENT_LIMIT],
    ),
  ]);
  const activeRaces = active.rows.map(toRace);
  const finishedRaces = finished.rows.map(toRace);
  const entries = await entriesByRace(
    db,
    [...activeRaces, ...finishedRaces].map((race) => race.id),
  );
  const withFavorites = (race: Race): RaceWithFavorites => {
    const raceEntries = entries.get(race.id) ?? [];
    const winner = race.winnerHorseId ? raceEntries.find((entry) => entry.horseId === race.winnerHorseId) : undefined;
    return {
      ...race,
      winnerName: winner ? winner.horse.name : null,
      favorites: topFavorites(
        raceEntries.map((entry) => ({
          horseId: entry.horseId,
          name: entry.horse.name,
          slug: entry.horse.slug,
          oddsX100: entry.oddsX100,
        })),
        3,
      ),
    };
  };
  return {
    upcoming: activeRaces.map(withFavorites),
    recent: finishedRaces.map(withFavorites),
  };
}
