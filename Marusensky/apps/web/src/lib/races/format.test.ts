import { describe, expect, it } from "vitest";
import {
  formatCountdown,
  formatDistance,
  formatMargin,
  formatOdds,
  formatRaceTime,
  initialsOf,
  slugTone,
  statusLabel,
  surfaceLabel,
  topFavorites,
} from "./format";

describe("formato de carreras", () => {
  it("formatea cuotas", () => {
    expect(formatOdds(250)).toBe("x2.50");
    expect(formatOdds(110)).toBe("x1.10");
    expect(formatOdds(5000)).toBe("x50.00");
  });

  it("formatea tiempos de carrera", () => {
    expect(formatRaceTime(147_390)).toBe("2:27.39");
    expect(formatRaceTime(59_999)).toBe("1:00.00");
    expect(formatRaceTime(-1)).toBe("—");
  });

  it("formatea diferencias", () => {
    expect(formatMargin(0)).toBe("—");
    expect(formatMargin(240)).toBe("+0.24 s");
  });

  it("formatea cuentas atrás", () => {
    expect(formatCountdown(0)).toBe("00:00");
    expect(formatCountdown(125)).toBe("02:05");
    expect(formatCountdown(3725)).toBe("1:02:05");
    expect(formatCountdown(-5)).toBe("00:00");
  });

  it("formatea distancia, estado y superficie", () => {
    expect(formatDistance(2500)).toBe("2.500 m");
    expect(formatDistance(800)).toBe("800 m");
    expect(statusLabel("open")).toBe("Abierta");
    expect(statusLabel("closed")).toBe("En carrera");
    expect(statusLabel("finished")).toBe("Finalizada");
    expect(surfaceLabel("turf")).toBe("Césped");
    expect(surfaceLabel("dirt")).toBe("Tierra");
  });

  it("ordena favoritos por cuota", () => {
    const list = [
      { name: "C", oddsX100: 900 },
      { name: "A", oddsX100: 210 },
      { name: "B", oddsX100: 450 },
      { name: "D", oddsX100: 210 },
    ];
    expect(topFavorites(list, 3).map((entry) => entry.name)).toEqual(["A", "D", "B"]);
    expect(list[0]?.name).toBe("C");
  });

  it("calcula iniciales y tono estable", () => {
    expect(initialsOf("Oguri Cap")).toBe("OC");
    expect(initialsOf("Maruzensky")).toBe("M");
    expect(initialsOf("  ")).toBe("?");
    expect(slugTone("oguri-cap")).toBe(slugTone("oguri-cap"));
    expect(slugTone("gold-ship")).toBeGreaterThanOrEqual(0);
    expect(slugTone("gold-ship")).toBeLessThan(6);
  });
});
