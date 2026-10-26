// Mantiene el calendario rodante de carreras abiertas. Seguro bajo concurrencia: toda la
// operación va en una transacción protegida por un bloqueo asesor de PostgreSQL.
import type { Pool } from "pg";
import { computeOdds, type SimEntry } from "@marusensky/shared";
import { cryptoRand, newRaceSeed } from "./random";
import { listHorses } from "./repo";
import { pickEntrants, pickRaceSeed, planNewRaceStarts, raceSlug } from "./rules";
import type { Horse } from "./types";

const SCHEDULE_LOCK_KEY = "marusensky.races.schedule";

function toSimEntry(horse: Horse): SimEntry {
  return {
    horseId: horse.id,
    speed: horse.speed,
    stamina: horse.stamina,
    power: horse.power,
    guts: horse.guts,
    wisdom: horse.wisdom,
  };
}

/**
 * Crea las carreras que falten para tener al menos MIN_FUTURE_OPEN_RACES abiertas con salida
 * futura. Devuelve cuántas se crearon.
 */
export async function topUpSchedule(pool: Pool, nowMs: number = Date.now(), rand: () => number = cryptoRand): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [SCHEDULE_LOCK_KEY]);

    const horses = await listHorses(client);
    if (horses.length < 2) {
      await client.query("ROLLBACK");
      return 0;
    }

    const future = await client.query<{ starts_at: Date }>(
      `SELECT starts_at FROM web.races WHERE status = 'open' AND starts_at > $1 ORDER BY starts_at ASC`,
      [new Date(nowMs)],
    );
    const starts = planNewRaceStarts(
      future.rows.map((row) => row.starts_at.getTime()),
      nowMs,
      rand,
    );
    if (starts.length === 0) {
      await client.query("ROLLBACK");
      return 0;
    }

    const total = await client.query<{ count: number }>("SELECT count(*)::int AS count FROM web.races");
    const existing = total.rows[0]?.count ?? 0;

    let created = 0;
    for (const [index, startMs] of starts.entries()) {
      const definition = pickRaceSeed(existing, index);
      const entrants = pickEntrants(horses, rand);
      const odds = computeOdds(entrants.map(toSimEntry), definition.distanceM);

      const inserted = await client.query<{ id: string }>(
        `INSERT INTO web.races (slug, name, distance_m, surface, venue, status, starts_at, seed)
         VALUES ($1, $2, $3, $4, $5, 'open', $6, $7)
         ON CONFLICT (slug) DO NOTHING
         RETURNING id`,
        [
          raceSlug(definition.slug, startMs),
          definition.name,
          definition.distanceM,
          definition.surface,
          definition.venue,
          new Date(startMs),
          newRaceSeed(),
        ],
      );
      const raceId = inserted.rows[0]?.id;
      if (!raceId) continue;

      await client.query(
        `INSERT INTO web.race_entries (race_id, horse_id, odds_x100)
         SELECT $1::uuid, t.horse_id, t.odds_x100
           FROM unnest($2::uuid[], $3::int[]) AS t(horse_id, odds_x100)`,
        [raceId, odds.map((entry) => entry.horseId), odds.map((entry) => entry.oddsX100)],
      );
      created++;
    }

    await client.query("COMMIT");
    return created;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // La conexión puede estar rota; se descarta al liberarla.
    }
    throw error;
  } finally {
    client.release();
  }
}
