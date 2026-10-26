import { randomUUID } from "node:crypto";
import type { CardRegisterInput } from "@marusensky/shared";
import { detectBrand, isExpired, lastFour, type CardVault } from "./card-vault.js";
import type { Db } from "./db.js";
import { withTransaction } from "./db.js";
import { AppError } from "./errors.js";
import { writeAudit } from "./ledger.js";
import { MAX_CARDS_PER_USER } from "./limits.js";

export interface CardView {
  id: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
  holder: string;
  createdAt: string;
}

interface CardRow {
  id: string;
  brand: string;
  last4: string;
  exp_month: number;
  exp_year: number;
  holder: string;
  created_at: Date;
}

const CARD_COLUMNS = "id, brand, last4, exp_month, exp_year, holder, created_at";

function toView(row: CardRow): CardView {
  return {
    id: row.id,
    brand: row.brand,
    last4: row.last4,
    expMonth: row.exp_month,
    expYear: row.exp_year,
    holder: row.holder,
    createdAt: row.created_at.toISOString(),
  };
}

/**
 * Tokenización simulada. El PAN solo vive en memoria durante esta función: se derivan marca, últimos 4,
 * huella HMAC y token aleatorio, y únicamente eso se persiste.
 */
export async function registerCard(
  db: Db,
  vault: CardVault,
  userId: string,
  input: CardRegisterInput,
  now: Date = new Date(),
): Promise<CardView> {
  if (isExpired(input.expMonth, input.expYear, now)) throw new AppError(422, "card_expired");

  const brand = detectBrand(input.pan);
  const last4 = lastFour(input.pan);
  const fingerprint = vault.fingerprint(input.pan);
  const token = vault.newToken();

  return withTransaction(db, async (tx) => {
    // Serializa los altas del mismo usuario para que el límite de tarjetas sea exacto.
    await tx.query("SELECT pg_advisory_xact_lock(hashtext('payments.cards'), hashtext($1::text))", [userId]);
    const count = await tx.query<{ n: string }>("SELECT count(*) AS n FROM payments.cards WHERE user_id = $1", [
      userId,
    ]);
    if (Number(count.rows[0]?.n ?? 0) >= MAX_CARDS_PER_USER) throw new AppError(422, "card_limit_reached");

    const inserted = await tx.query<CardRow>(
      `INSERT INTO payments.cards (id, user_id, holder, brand, last4, exp_month, exp_year, token, fingerprint)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (user_id, fingerprint) DO NOTHING
       RETURNING ${CARD_COLUMNS}`,
      [randomUUID(), userId, input.holder, brand, last4, input.expMonth, input.expYear, token, fingerprint],
    );
    const row = inserted.rows[0];
    if (!row) throw new AppError(409, "card_duplicate");
    await writeAudit(tx, "card_registered", userId, { cardId: row.id, brand, last4 });
    return toView(row);
  });
}

export async function listCards(db: Db, userId: string): Promise<CardView[]> {
  const result = await db.query<CardRow>(
    `SELECT ${CARD_COLUMNS} FROM payments.cards WHERE user_id = $1 ORDER BY created_at, id`,
    [userId],
  );
  return result.rows.map(toView);
}

/** Borra solo si la tarjeta pertenece a `userId`; si es de otro usuario es indistinguible de "no existe". */
export async function deleteCard(db: Db, userId: string, cardId: string): Promise<void> {
  await withTransaction(db, async (tx) => {
    const deleted = await tx.query<{ id: string }>(
      "DELETE FROM payments.cards WHERE id = $1 AND user_id = $2 RETURNING id",
      [cardId, userId],
    );
    if (deleted.rowCount === 0) throw new AppError(404, "card_not_found");
    await writeAudit(tx, "card_deleted", userId, { cardId });
  });
}
