// Historial de apuestas enriquecido con nombres de carrera y participante.
import { db } from "@/lib/db";
import { listBets, type Bet } from "@/lib/payments-client";
import { isUuid } from "./format";

export interface BetRow extends Bet {
  raceName: string;
  horseName: string;
}

// Consultas fijas: los valores van siempre como parámetros.
const NAME_QUERIES = {
  races: "SELECT id, name FROM web.races WHERE id = ANY($1::uuid[])",
  horses: "SELECT id, name FROM web.horses WHERE id = ANY($1::uuid[])",
} as const;

async function namesById(table: keyof typeof NAME_QUERIES, ids: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (ids.length === 0) return names;
  const sql = NAME_QUERIES[table];
  try {
    const { rows } = await db.query<{ id: string; name: string }>(sql, [ids]);
    for (const row of rows) names.set(row.id, row.name);
  } catch {
    // Si falla la consulta se muestran etiquetas genéricas en lugar de romper la página.
  }
  return names;
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(isUuid))];
}

export async function getBetHistory(userId: string): Promise<BetRow[]> {
  const bets = await listBets(userId);
  const [races, horses] = await Promise.all([
    namesById("races", unique(bets.map((bet) => bet.raceId))),
    namesById("horses", unique(bets.map((bet) => bet.horseId))),
  ]);
  return bets
    .map((bet) => ({
      ...bet,
      raceName: races.get(bet.raceId) ?? "Carrera",
      horseName: horses.get(bet.horseId) ?? "Participante",
    }))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}
