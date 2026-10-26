// Utilidades puras de presentación para carreras y participantes.
import type { RaceStatus, Surface } from "./types";

/** 250 -> "x2.50" */
export function formatOdds(oddsX100: number): string {
  if (!Number.isFinite(oddsX100)) return "—";
  return `x${(oddsX100 / 100).toFixed(2)}`;
}

/** 147390 -> "2:27.39" */
export function formatRaceTime(timeMs: number): string {
  if (!Number.isFinite(timeMs) || timeMs < 0) return "—";
  const totalCs = Math.round(timeMs / 10);
  const minutes = Math.floor(totalCs / 6000);
  const seconds = Math.floor((totalCs % 6000) / 100);
  const cents = totalCs % 100;
  return `${minutes}:${String(seconds).padStart(2, "0")}.${String(cents).padStart(2, "0")}`;
}

/** 240 -> "+0.24 s"; 0 -> "—" */
export function formatMargin(marginMs: number): string {
  if (!Number.isFinite(marginMs) || marginMs <= 0) return "—";
  return `+${(marginMs / 1000).toFixed(2)} s`;
}

/** 125 -> "02:05"; 3725 -> "1:02:05" */
export function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** 2500 -> "2.500 m" (agrupación fija, igual en servidor y navegador) */
export function formatDistance(distanceM: number): string {
  return `${String(Math.trunc(distanceM)).replace(/\B(?=(\d{3})+(?!\d))/g, ".")} m`;
}

export function surfaceLabel(surface: Surface): string {
  return surface === "turf" ? "Césped" : "Tierra";
}

export function statusLabel(status: RaceStatus): string {
  switch (status) {
    case "open":
      return "Abierta";
    case "closed":
      return "En carrera";
    case "finished":
      return "Finalizada";
  }
}

const startsAtFormat = new Intl.DateTimeFormat("es-ES", {
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "UTC",
});

export function formatStartsAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return `${startsAtFormat.format(date)} UTC`;
}

export function styleLabel(style: "front" | "stalker" | "closer"): string {
  switch (style) {
    case "front":
      return "Puntera";
    case "stalker":
      return "Perseguidora";
    case "closer":
      return "Remontadora";
  }
}

export const STAT_LABELS = [
  { key: "speed", label: "Velocidad" },
  { key: "stamina", label: "Resistencia" },
  { key: "power", label: "Potencia" },
  { key: "guts", label: "Agallas" },
  { key: "wisdom", label: "Inteligencia" },
] as const;

export type StatKey = (typeof STAT_LABELS)[number]["key"];

export function positionLabel(position: number): string {
  return `${position}.º`;
}

/** Ordena por cuota ascendente (favoritos primero) y devuelve los `count` primeros. */
export function topFavorites<T extends { oddsX100: number; name: string }>(entries: readonly T[], count = 3): T[] {
  return [...entries]
    .sort((a, b) => a.oddsX100 - b.oddsX100 || a.name.localeCompare(b.name, "es"))
    .slice(0, count);
}

/** Tono pastel estable (0-5) para un caballo, a partir de su slug. */
export function slugTone(slug: string): number {
  let hash = 0;
  for (let i = 0; i < slug.length; i++) hash = (hash * 31 + slug.charCodeAt(i)) >>> 0;
  return hash % 6;
}

/** Iniciales para el avatar: "Oguri Cap" -> "OC". */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.slice(0, 2).map((part) => part.charAt(0).toUpperCase());
  return letters.join("") || "?";
}
