import { jsonError, jsonOk, readJson, withSession } from "@/lib/api";
import { db } from "@/lib/db";
import { placeBet } from "@/lib/payments-client";
import { getBetHistory } from "@/components/payments/bet-history";
import { enforceLimit, failure, readIdempotencyKey } from "@/components/payments/http";
import { betBodySchema } from "@/components/payments/validation";

export const dynamic = "force-dynamic";

export const GET = withSession(async (_req, { session }) => {
  try {
    return jsonOk({ bets: await getBetHistory(session.userId) });
  } catch (error) {
    return failure("bets.list", error);
  }
});

interface EntryRow {
  closes_at: Date;
  odds_x100: number | string;
}

export const POST = withSession(async (req, { session }) => {
  const key = readIdempotencyKey(req);
  if (!key.ok) return jsonError(400, key.code);

  const limited = await enforceLimit("bets", session.userId, 60, 60);
  if (limited) return limited;

  // El cuerpo solo admite { raceId, horseId, amount }: la cuota nunca viene del cliente.
  const input = await readJson(req, betBodySchema);
  if (!input) return jsonError(400, "invalid_request");

  try {
    // Solo se comprueba que la carrera y el participante existen y se leen cuota y hora de corte de la base
    // de datos. El corte lo decide `payments`, DESPUÉS de buscar la clave de idempotencia: así el reintento
    // de una apuesta que sí se aceptó (p. ej. tras un timeout de 5 s) recibe su respuesta original aunque
    // llegue pasada la hora de salida. Si la carrera ya no está abierta, el corte se fija en el pasado y
    // `payments` responde 409 race_closed a las apuestas nuevas.
    const { rows } = await db.query<EntryRow>(
      `SELECT CASE WHEN r.status = 'open' THEN r.starts_at ELSE 'epoch'::timestamptz END AS closes_at,
              e.odds_x100
         FROM web.races r
         JOIN web.race_entries e ON e.race_id = r.id
        WHERE r.id = $1 AND e.horse_id = $2`,
      [input.raceId, input.horseId],
    );
    const entry = rows[0];
    if (!entry) return jsonError(404, "race_not_found");

    const oddsX100 = Number(entry.odds_x100);
    if (!Number.isSafeInteger(oddsX100) || oddsX100 <= 0) return jsonError(500, "internal_error");

    const bet = await placeBet(
      {
        userId: session.userId,
        raceId: input.raceId,
        horseId: input.horseId,
        amount: input.amount,
        oddsX100,
        closesAt: entry.closes_at.toISOString(),
      },
      key.key,
    );
    return jsonOk(bet, 201);
  } catch (error) {
    return failure("bets.create", error);
  }
});
