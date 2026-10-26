import type { QueryResult, QueryResultRow } from "pg";

export type RaceStatus = "open" | "closed" | "finished";
export type Surface = "turf" | "dirt";

/** Lo mínimo que necesitan las consultas: lo cumplen tanto `Pool` como `PoolClient`. */
export interface Queryable {
  query<R extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]): Promise<QueryResult<R>>;
}

export interface Horse {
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

/** Carrera tal y como se expone a páginas y API. NO incluye la semilla. */
export interface Race {
  id: string;
  slug: string;
  name: string;
  distanceM: number;
  surface: Surface;
  venue: string;
  status: RaceStatus;
  /** ISO 8601 UTC. */
  startsAt: string;
  /** Solo presente cuando `status === "finished"`. */
  winnerHorseId: string | null;
}

export interface RaceEntry {
  raceId: string;
  horseId: string;
  oddsX100: number;
  horse: Horse;
}

export interface Favorite {
  horseId: string;
  name: string;
  slug: string;
  oddsX100: number;
}

export interface RaceWithFavorites extends Race {
  favorites: Favorite[];
  /** Nombre del ganador; solo con la carrera terminada. */
  winnerName: string | null;
}

export interface HorseRecord {
  runs: number;
  wins: number;
}
