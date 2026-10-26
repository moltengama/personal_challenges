import { randomUUID } from "node:crypto";
import type { Db } from "./db.js";
import { withTransaction } from "./db.js";
import { AppError } from "./errors.js";
import { postTransfer, writeAudit } from "./ledger.js";
import { SIGNUP_GRANT, WALLET_HISTORY_LIMIT } from "./limits.js";
import { toSafeInt } from "./money.js";

export interface WalletView {
  userId: string;
  balance: number;
}

export interface WalletEntry {
  id: number;
  delta: number;
  reason: string;
  ref: string | null;
  createdAt: string;
}

export interface WalletDetail extends WalletView {
  entries: WalletEntry[];
}

/**
 * Crea la cartera si no existe y abona 1000 carrats una única vez (`signup_grant`).
 * Es seguro ante peticiones simultáneas: el INSERT ... ON CONFLICT DO NOTHING solo "gana" una vez
 * (la UNIQUE sobre user_id decide) y el abono se hace únicamente si esta transacción insertó la fila.
 */
export async function ensureWallet(db: Db, userId: string): Promise<WalletView> {
  return withTransaction(db, async (tx) => {
    const inserted = await tx.query<{ id: string }>(
      `INSERT INTO payments.accounts (id, kind, user_id, balance)
       VALUES ($1, 'user', $2, 0)
       ON CONFLICT (user_id) DO NOTHING
       RETURNING id`,
      [randomUUID(), userId],
    );
    const created = inserted.rows[0];
    if (created) {
      const balance = await postTransfer(tx, {
        accountId: created.id,
        delta: SIGNUP_GRANT,
        reason: "signup_grant",
        ref: "signup",
      });
      await writeAudit(tx, "wallet_created", userId, { grant: SIGNUP_GRANT });
      return { userId, balance };
    }
    const existing = await tx.query<{ balance: string }>(
      "SELECT balance FROM payments.accounts WHERE user_id = $1 AND kind = 'user'",
      [userId],
    );
    const row = existing.rows[0];
    if (!row) throw new AppError(404, "wallet_not_found");
    return { userId, balance: toSafeInt(row.balance) };
  });
}

/** Saldo y últimos movimientos, leídos con una foto consistente (REPEATABLE READ, solo lectura). */
export async function getWallet(db: Db, userId: string): Promise<WalletDetail> {
  return withTransaction(
    db,
    async (tx) => {
      const account = await tx.query<{ id: string; balance: string }>(
        "SELECT id, balance FROM payments.accounts WHERE user_id = $1 AND kind = 'user'",
        [userId],
      );
      const row = account.rows[0];
      if (!row) throw new AppError(404, "wallet_not_found");
      const entries = await tx.query<{
        id: string;
        delta: string;
        reason: string;
        ref: string | null;
        created_at: Date;
      }>(
        `SELECT id, delta, reason, ref, created_at
           FROM payments.ledger_entries
          WHERE account_id = $1
          ORDER BY id DESC
          LIMIT $2`,
        [row.id, WALLET_HISTORY_LIMIT],
      );
      return {
        userId,
        balance: toSafeInt(row.balance),
        entries: entries.rows.map((entry) => ({
          id: toSafeInt(entry.id),
          delta: toSafeInt(entry.delta),
          reason: entry.reason,
          ref: entry.ref,
          createdAt: entry.created_at.toISOString(),
        })),
      };
    },
    "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
  );
}
