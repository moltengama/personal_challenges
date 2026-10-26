import { authorizeCard } from "./card-vault.js";
import type { Db } from "./db.js";
import { withTransaction } from "./db.js";
import { AppError } from "./errors.js";
import { findIdempotent, saveIdempotent, type MoneyResult, type StoredResponse } from "./idempotency.js";
import { lockUserAccount, postTransfer, writeAudit } from "./ledger.js";
import { MAX_BALANCE } from "./limits.js";
import { requestHash } from "./money.js";

export interface TopupInput {
  userId: string;
  cardId: string;
  amount: number;
  idempotencyKey: string;
}

const ENDPOINT = "POST /v1/topups";

/**
 * Recarga con tarjeta. Una única transacción: bloqueo de la cartera -> idempotencia -> tarjeta del usuario
 * -> autorización simulada -> doble entrada -> registro de idempotencia.
 */
export async function topup(db: Db, input: TopupInput, now: Date = new Date()): Promise<MoneyResult> {
  const { userId, cardId, amount, idempotencyKey } = input;
  const hash = requestHash(ENDPOINT, [userId, cardId, amount]);

  try {
    return await withTransaction(db, async (tx) => {
      const account = await lockUserAccount(tx, userId);

      const stored = await findIdempotent(tx, userId, idempotencyKey, ENDPOINT, hash);
      if (stored) return { ...stored, replayed: true };

      // Autorización: la tarjeta debe ser del propio usuario (si no, 404 como si no existiera).
      const card = await tx.query<{ last4: string; token: string; exp_month: number; exp_year: number }>(
        "SELECT last4, token, exp_month, exp_year FROM payments.cards WHERE id = $1 AND user_id = $2",
        [cardId, userId],
      );
      const row = card.rows[0];
      if (!row) throw new AppError(404, "card_not_found");
      const auth = authorizeCard(
        { token: row.token, last4: row.last4, expMonth: row.exp_month, expYear: row.exp_year },
        now,
      );
      if (!auth.approved) throw new AppError(402, "card_declined");

      if (account.balance + amount > MAX_BALANCE) throw new AppError(422, "balance_limit_exceeded");

      const balance = await postTransfer(tx, { accountId: account.id, delta: amount, reason: "topup", ref: cardId });
      await writeAudit(tx, "topup", userId, { cardId, amount });

      const response: StoredResponse = { status: 201, body: { balance } };
      await saveIdempotent(tx, userId, idempotencyKey, ENDPOINT, hash, response);
      return { ...response, replayed: false };
    });
  } catch (error) {
    if (error instanceof AppError && error.code === "card_declined") {
      // La transacción se revirtió; el intento rechazado queda en auditoría (mejor esfuerzo).
      await writeAudit(db, "topup_declined", userId, { cardId, amount }).catch(() => undefined);
    }
    throw error;
  }
}
