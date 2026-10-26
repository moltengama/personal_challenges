// Reconstrucción pura del resultado de una carrera terminada a partir de su simulación.
import { simulateRace, type RunningStyle, type SimEntry } from "@marusensky/shared";

export interface ResultHorse extends SimEntry {
  slug: string;
  name: string;
}

export interface ResultRow {
  position: number;
  horseId: string;
  slug: string;
  name: string;
  timeMs: number;
  marginMs: number;
  avgSpeedKmh: number;
  style: RunningStyle;
}

/** Resultado apto para mostrar. No contiene la semilla. */
export interface RaceResultView {
  winnerHorseId: string;
  rows: ResultRow[];
  photoFinish: boolean;
  upset: boolean;
  leadChanges: number;
}

/**
 * Recalcula la clasificación de una carrera TERMINADA. Si el ganador recalculado no coincide
 * con el guardado (p. ej. cambiaron las estadísticas del caballo), devuelve null y la UI se
 * limita a mostrar el ganador almacenado.
 */
export function buildRaceResult(
  horses: readonly ResultHorse[],
  seed: string,
  distanceM: number,
  storedWinnerId: string,
): RaceResultView | null {
  if (horses.length < 2) return null;
  const simulated = simulateRace(horses, seed, distanceM);
  if (simulated.winnerHorseId !== storedWinnerId) return null;
  const byId = new Map(horses.map((horse) => [horse.horseId, horse]));
  const rows: ResultRow[] = [];
  for (const finisher of simulated.finishers) {
    const horse = byId.get(finisher.horseId);
    if (!horse) return null;
    rows.push({
      position: finisher.position,
      horseId: finisher.horseId,
      slug: horse.slug,
      name: horse.name,
      timeMs: finisher.timeMs,
      marginMs: finisher.marginMs,
      avgSpeedKmh: finisher.avgSpeedKmh,
      style: finisher.style,
    });
  }
  return {
    winnerHorseId: simulated.winnerHorseId,
    rows,
    photoFinish: simulated.photoFinish,
    upset: simulated.upset,
    leadChanges: simulated.leadChanges,
  };
}
