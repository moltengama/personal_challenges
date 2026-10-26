// Casos de uso de lectura compartidos por páginas y API.
import type { RaceResultView } from "./result";
import { getHorseBySlug, getHorseRecord, getRaceBySlug, getRaceEntries } from "./repo";
import { fetchFinishedResult, fetchRecentResultsForHorse, type HorseRaceResult } from "./seed-store";
import type { Horse, HorseRecord, Queryable, Race, RaceEntry } from "./types";

export interface RaceDetail {
  race: Race;
  entries: RaceEntry[];
  /** null mientras la carrera no ha terminado (o si no se pudo reconstruir). */
  result: RaceResultView | null;
}

export async function loadRaceDetail(db: Queryable, slug: string): Promise<RaceDetail | null> {
  const race = await getRaceBySlug(db, slug);
  if (!race) return null;
  const entries = await getRaceEntries(db, race.id);
  const result = race.status === "finished" ? await fetchFinishedResult(db, race.id) : null;
  return { race, entries, result };
}

export interface HorseDetail {
  horse: Horse;
  record: HorseRecord;
  recent: HorseRaceResult[];
}

export async function loadHorseDetail(db: Queryable, slug: string): Promise<HorseDetail | null> {
  const horse = await getHorseBySlug(db, slug);
  if (!horse) return null;
  const [record, recent] = await Promise.all([getHorseRecord(db, horse.id), fetchRecentResultsForHorse(db, horse.id)]);
  return { horse, record, recent };
}
