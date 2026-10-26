import { describe, expect, it } from "vitest";
import { UMA_ROSTER, simulateRace } from "@marusensky/shared";
import { toEntryDto, toParticipantDto, toRaceDto, toRaceListItemDto, toResultDto } from "./dto";
import { buildRaceResult, type ResultHorse } from "./result";
import type { Horse, Race, RaceEntry, RaceWithFavorites } from "./types";

const SECRET = "semilla-secreta-de-prueba-0123456789";

const horses: ResultHorse[] = UMA_ROSTER.map((profile) => ({
  horseId: `id-${profile.slug}`,
  slug: profile.slug,
  name: profile.name,
  speed: profile.speed,
  stamina: profile.stamina,
  power: profile.power,
  guts: profile.guts,
  wisdom: profile.wisdom,
}));

function toHorse(h: ResultHorse): Horse {
  return {
    id: h.horseId,
    slug: h.slug,
    name: h.name,
    speed: h.speed,
    stamina: h.stamina,
    power: h.power,
    guts: h.guts,
    wisdom: h.wisdom,
    blurb: "x",
  };
}

const baseRace: Race = {
  id: "race-1",
  slug: "arima-kinen-202610241500",
  name: "Arima Kinen",
  distanceM: 2500,
  surface: "turf",
  venue: "Nakayama",
  status: "finished",
  startsAt: "2026-10-24T15:00:00.000Z",
  winnerHorseId: "id-oguri-cap",
};

describe("buildRaceResult", () => {
  it("reproduce la clasificación de la simulación con el ganador guardado", () => {
    const winner = simulateRace(horses, SECRET, 2500).winnerHorseId;
    const view = buildRaceResult(horses, SECRET, 2500, winner);
    expect(view).not.toBeNull();
    expect(view?.winnerHorseId).toBe(winner);
    expect(view?.rows).toHaveLength(horses.length);
    expect(view?.rows[0]?.position).toBe(1);
    expect(view?.rows[0]?.horseId).toBe(winner);
  });

  it("devuelve null si el ganador recalculado no coincide con el guardado", () => {
    const winner = simulateRace(horses, SECRET, 2500).winnerHorseId;
    const other = horses.find((h) => h.horseId !== winner)?.horseId ?? "";
    expect(buildRaceResult(horses, SECRET, 2500, other)).toBeNull();
  });

  it("no contiene la semilla", () => {
    const winner = simulateRace(horses, SECRET, 2500).winnerHorseId;
    const view = buildRaceResult(horses, SECRET, 2500, winner);
    expect(JSON.stringify(view)).not.toContain(SECRET);
  });
});

describe("DTO públicos", () => {
  it("copian solo campos conocidos: la semilla nunca sale aunque el objeto la lleve", () => {
    const first = horses[0] as ResultHorse;
    const leaky = { ...baseRace, seed: SECRET } as Race;
    expect(JSON.stringify(toRaceDto(leaky))).not.toContain(SECRET);
    expect(Object.keys(toRaceDto(leaky))).not.toContain("seed");

    const listItem = { ...leaky, favorites: [], winnerName: "Oguri Cap" } as RaceWithFavorites;
    expect(JSON.stringify(toRaceListItemDto(listItem))).not.toContain(SECRET);

    const entry = { raceId: "r", horseId: "h", oddsX100: 250, horse: { ...toHorse(first), seed: SECRET } } as RaceEntry;
    expect(JSON.stringify(toEntryDto(entry))).not.toContain(SECRET);
    const participant = toParticipantDto({ ...toHorse(first), seed: SECRET } as Horse, undefined);
    expect(JSON.stringify(participant)).not.toContain(SECRET);
  });

  it("oculta el ganador mientras la carrera no está terminada", () => {
    for (const status of ["open", "closed"] as const) {
      const dto = toRaceDto({ ...baseRace, status, winnerHorseId: "id-oguri-cap" });
      expect(dto.winnerHorseId).toBeNull();
      const item = toRaceListItemDto({
        ...baseRace,
        status,
        winnerHorseId: "id-oguri-cap",
        favorites: [],
        winnerName: "Oguri Cap",
      });
      expect(item.winnerName).toBeNull();
      expect(item.winnerHorseId).toBeNull();
    }
    expect(toRaceDto(baseRace).winnerHorseId).toBe("id-oguri-cap");
  });

  it("solo publica el resultado de carreras terminadas", () => {
    const winner = simulateRace(horses, SECRET, 2500).winnerHorseId;
    const view = buildRaceResult(horses, SECRET, 2500, winner);
    expect(toResultDto({ ...baseRace, status: "closed" }, view)).toBeNull();
    expect(toResultDto({ ...baseRace, status: "open" }, view)).toBeNull();
    const dto = toResultDto({ ...baseRace, winnerHorseId: winner }, view);
    expect(dto?.rows).toHaveLength(horses.length);
    expect(JSON.stringify(dto)).not.toContain(SECRET);
  });
});
