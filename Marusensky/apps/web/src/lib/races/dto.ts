// Transformaciones puras hacia el JSON público. Copian campo a campo (lista blanca): lo que
// no se nombra aquí, como la semilla, nunca sale hacia el navegador.
import type { RaceResultView } from "./result";
import type { Horse, HorseRecord, Race, RaceEntry, RaceWithFavorites } from "./types";

export interface RaceDto {
  id: string;
  slug: string;
  name: string;
  distanceM: number;
  surface: Race["surface"];
  venue: string;
  status: Race["status"];
  startsAt: string;
  /** Solo cuando la carrera está terminada. */
  winnerHorseId: string | null;
}

export interface FavoriteDto {
  horseId: string;
  slug: string;
  name: string;
  oddsX100: number;
}

export interface HorseDto {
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

export interface EntryDto {
  horseId: string;
  slug: string;
  name: string;
  oddsX100: number;
  speed: number;
  stamina: number;
  power: number;
  guts: number;
  wisdom: number;
}

export interface ResultDto {
  winnerHorseId: string;
  photoFinish: boolean;
  upset: boolean;
  leadChanges: number;
  rows: {
    position: number;
    horseId: string;
    slug: string;
    name: string;
    timeMs: number;
    marginMs: number;
    avgSpeedKmh: number;
  }[];
}

export function toRaceDto(race: Race): RaceDto {
  const finished = race.status === "finished";
  return {
    id: race.id,
    slug: race.slug,
    name: race.name,
    distanceM: race.distanceM,
    surface: race.surface,
    venue: race.venue,
    status: race.status,
    startsAt: race.startsAt,
    winnerHorseId: finished ? race.winnerHorseId : null,
  };
}

export function toRaceListItemDto(race: RaceWithFavorites): RaceDto & { favorites: FavoriteDto[]; winnerName: string | null } {
  return {
    ...toRaceDto(race),
    winnerName: race.status === "finished" ? race.winnerName : null,
    favorites: race.favorites.map((favorite) => ({
      horseId: favorite.horseId,
      slug: favorite.slug,
      name: favorite.name,
      oddsX100: favorite.oddsX100,
    })),
  };
}

export function toHorseDto(horse: Horse): HorseDto {
  return {
    id: horse.id,
    slug: horse.slug,
    name: horse.name,
    speed: horse.speed,
    stamina: horse.stamina,
    power: horse.power,
    guts: horse.guts,
    wisdom: horse.wisdom,
    blurb: horse.blurb,
  };
}

export function toParticipantDto(horse: Horse, record: HorseRecord | undefined): HorseDto & { record: HorseRecord } {
  return { ...toHorseDto(horse), record: { runs: record?.runs ?? 0, wins: record?.wins ?? 0 } };
}

export function toEntryDto(entry: RaceEntry): EntryDto {
  return {
    horseId: entry.horseId,
    slug: entry.horse.slug,
    name: entry.horse.name,
    oddsX100: entry.oddsX100,
    speed: entry.horse.speed,
    stamina: entry.horse.stamina,
    power: entry.horse.power,
    guts: entry.horse.guts,
    wisdom: entry.horse.wisdom,
  };
}

/** El resultado solo se publica para carreras terminadas. */
export function toResultDto(race: Race, result: RaceResultView | null): ResultDto | null {
  if (race.status !== "finished" || !result) return null;
  return {
    winnerHorseId: result.winnerHorseId,
    photoFinish: result.photoFinish,
    upset: result.upset,
    leadChanges: result.leadChanges,
    rows: result.rows.map((row) => ({
      position: row.position,
      horseId: row.horseId,
      slug: row.slug,
      name: row.name,
      timeMs: row.timeMs,
      marginMs: row.marginMs,
      avgSpeedKmh: row.avgSpeedKmh,
    })),
  };
}
