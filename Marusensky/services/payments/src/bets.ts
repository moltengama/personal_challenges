import { randomUUID } from "node:crypto";
import type { Db } from "./db.js";
import { withTransaction } from "./db.js";
import { AppError } from "./errors.js";
import { findIdempotent, saveIdempotent, type MoneyResult, type StoredResponse } from "./idempotency.js";
import { lockRaceShared, peekUserAccount, postTransfer, writeAudit } from "./ledger.js";
import { BETS_LIST_LIMIT } from "./limits.js";
import { requestHash, toSafeInt } from "./money.js";

export interface PlaceBetInput {
  userId: string;
  raceId: string;
  horseId: string;
  amount: number;
  oddsX100: number;
  /** ISO 8601: a partir de este instante (reloj de PostgreSQL) ya no se admiten apuestas. */
  closesAt: string;
  idempotencyKey: string;
}

export interface BetView {
  id: string;
  raceId: string;
  horseId: string;
  amount: number;
  oddsX100: number;
  status: "open" | "won" | "lost";
  payout: number;
  createdAt: string;
  settledAt: string | null;
}

const ENDPOINT = "POST /v1/bets";

/**
 * Apuesta atómica. Orden de bloqueos (compartido con la liquidación): carrera -> cartera -> casa.
 * - El bloqueo consultivo compartido de la carrera impide que una liquidación en curso se pierda esta apuesta.
 * - La lectura de la cartera usa el camino rápido (sin `FOR UPDATE`): no serializa al usuario, así que
 *   varias apuestas suyas en vuelo se resuelven en paralelo en vez de hacer cola por la cartera.
 * - El corte de apuestas (`closesAt`) se decide AQUÍ, dentro de la transacción y con los bloqueos ya
 *   tomados, y siempre DESPUÉS de buscar la clave de idempotencia: un reintento de una apuesta que sí se
 *   aceptó recibe su respuesta original (201) aunque llegue pasada la hora de salida.
 */
export async function placeBet(db: Db, input: PlaceBetInput): Promise<MoneyResult> {
  const { userId, raceId, horseId, amount, oddsX100, closesAt, idempotencyKey } = input;
  // `closesAt` no entra en el hash: es un dato de la carrera, no de la intención del usuario.
  const hash = requestHash(ENDPOINT, [userId, raceId, horseId, amount, oddsX100]);

  return withTransaction(db, async (tx) => {
    await lockRaceShared(tx, raceId);
    // Camino rápido: no reservamos la fila de la cartera, así varias apuestas del mismo usuario
    // pueden resolverse en paralelo en vez de esperar turno por el bloqueo de la cuenta.
    const account = await peekUserAccount(tx, userId);

    const stored = await findIdempotent(tx, userId, idempotencyKey, ENDPOINT, hash);
    if (stored) return { ...stored, replayed: true };

    // clock_timestamp() y no now(): now() es el inicio de la transacción, anterior a la espera por los bloqueos.
    const cutoff = await tx.query<{ closed: boolean }>("SELECT clock_timestamp() >= $1::timestamptz AS closed", [
      closesAt,
    ]);
    if (cutoff.rows[0]?.closed) throw new AppError(409, "race_closed");

    const settled = await tx.query("SELECT 1 FROM payments.race_settlements WHERE race_id = $1", [raceId]);
    if (settled.rowCount !== 0) throw new AppError(409, "race_settled");

    if (account.balance < amount) throw new AppError(402, "insufficient_funds");

    const betId = randomUUID();
    await tx.query(
      `INSERT INTO payments.bets (id, user_id, race_id, horse_id, amount, odds_x100)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [betId, userId, raceId, horseId, amount, oddsX100],
    );
    const balance = await postTransfer(tx, {
      accountId: account.id,
      delta: -amount,
      reason: "bet_stake",
      ref: betId,
      resultingBalance: account.balance - amount,
    });
    await writeAudit(tx, "bet_placed", userId, { betId, raceId, horseId, amount, oddsX100 });

    const response: StoredResponse = {
      status: 201,
      body: { id: betId, status: "open", amount, oddsX100, balance },
    };
    await saveIdempotent(tx, userId, idempotencyKey, ENDPOINT, hash, response);
    return { ...response, replayed: false };
  });
}

interface BetRow {
  id: string;
  race_id: string;
  horse_id: string;
  amount: string;
  odds_x100: number;
  status: "open" | "won" | "lost";
  payout: string;
  created_at: Date;
  settled_at: Date | null;
}

/** Apuestas del usuario, de la más reciente a la más antigua. Siempre acotadas por `userId`. */
export async function listBets(db: Db, userId: string): Promise<BetView[]> {
  const result = await db.query<BetRow>(
    `SELECT id, race_id, horse_id, amount, odds_x100, status, payout, created_at, settled_at
       FROM payments.bets
      WHERE user_id = $1
      ORDER BY created_at DESC, id DESC
      LIMIT $2`,
    [userId, BETS_LIST_LIMIT],
  );
  return result.rows.map((row) => ({
    id: row.id,
    raceId: row.race_id,
    horseId: row.horse_id,
    amount: toSafeInt(row.amount),
    oddsX100: row.odds_x100,
    status: row.status,
    payout: toSafeInt(row.payout),
    createdAt: row.created_at.toISOString(),
    settledAt: row.settled_at ? row.settled_at.toISOString() : null,
  }));
}
