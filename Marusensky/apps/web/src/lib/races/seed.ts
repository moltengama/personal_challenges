// Datos iniciales: roster de caballos y calendario rodante de carreras.
import type { Pool } from "pg";
import { UMA_ROSTER } from "@marusensky/shared";
import { topUpSchedule } from "./schedule";

export interface SeedReport {
  horsesInserted: number;
  racesCreated: number;
}

/**
 * Inserta los caballos si la tabla está vacía y deja programadas las carreras abiertas
 * necesarias. Idempotente y segura si varias instancias la ejecutan a la vez.
 */
export async function seedRacesIfEmpty(db: Pool): Promise<SeedReport> {
  let horsesInserted = 0;
  const count = await db.query<{ count: number }>("SELECT count(*)::int AS count FROM web.horses");
  if ((count.rows[0]?.count ?? 0) === 0) {
    const result = await db.query(
      `INSERT INTO web.horses (slug, name, speed, stamina, power, guts, wisdom, blurb)
       SELECT * FROM unnest($1::text[], $2::text[], $3::int[], $4::int[], $5::int[], $6::int[], $7::int[], $8::text[])
       ON CONFLICT (slug) DO NOTHING`,
      [
        UMA_ROSTER.map((horse) => horse.slug),
        UMA_ROSTER.map((horse) => horse.name),
        UMA_ROSTER.map((horse) => horse.speed),
        UMA_ROSTER.map((horse) => horse.stamina),
        UMA_ROSTER.map((horse) => horse.power),
        UMA_ROSTER.map((horse) => horse.guts),
        UMA_ROSTER.map((horse) => horse.wisdom),
        UMA_ROSTER.map((horse) => horse.blurb),
      ],
    );
    horsesInserted = result.rowCount ?? 0;
  }
  const racesCreated = await topUpSchedule(db);
  return { horsesInserted, racesCreated };
}
