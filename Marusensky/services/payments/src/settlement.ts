import { randomUUID } from "node:crypto";
import type { Db } from "./db.js";
import { withTransaction } from "./db.js";
import { AppError } from "./errors.js";
import { lockRaceExclusive, writeAudit } from "./ledger.js";
import { HOUSE_ACCOUNT_ID } from "./limits.js";
import { assertBalanced, payoutFor, toSafeInt } from "./money.js";

export interface SettlementResult {
  settled: number;
  won: number;
  lost: number;
  totalPaid: number;
}

interface OpenBet {
  id: string;
  user_id: string;
  horse_id: string;
  amount: string;
  odds_x100: number;
}

interface SettlementRow {
  winner_horse_id: string;
  settled: number;
  won: number;
  lost: number;
  total_paid: string;
}

function toResult(row: SettlementRow): SettlementResult {
  return { settled: row.settled, won: row.won, lost: row.lost, totalPaid: toSafeInt(row.total_paid) };
}

/**
 * Liquida las apuestas abiertas de una carrera en UNA transacción.
 * - Bloqueo consultivo exclusivo por carrera: serializa liquidaciones y deja fuera apuestas en vuelo.
 * - Las apuestas abiertas se leen con FOR UPDATE; las carteras ganadoras se bloquean por id ascendente
 *   y la casa al final (mismo orden global que el resto de operaciones: sin deadlocks).
 * - Idempotente: `race_settlements` guarda el resultado; repetir devuelve las mismas cifras sin pagar de nuevo.
 *   Repetir con otro ganador es un conflicto (409), nunca una segunda liquidación.
 */
export async function settleRace(db: Db, raceId: string, winnerHorseId: string): Promise<SettlementResult> {
  return withTransaction(db, async (tx) => {
    await lockRaceExclusive(tx, raceId);

    const previous = await tx.query<SettlementRow>(
      "SELECT winner_horse_id, settled, won, lost, total_paid FROM payments.race_settlements WHERE race_id = $1",
      [raceId],
    );
    const done = previous.rows[0];
    if (done) {
      if (done.winner_horse_id !== winnerHorseId) throw new AppError(409, "race_already_settled");
      return toResult(done);
    }

    const open = await tx.query<OpenBet>(
      `SELECT id, user_id, horse_id, amount, odds_x100
         FROM payments.bets
        WHERE race_id = $1 AND status = 'open'
        ORDER BY id
        FOR UPDATE`,
      [raceId],
    );

    const betIds: string[] = [];
    const statuses: string[] = [];
    const payouts: number[] = [];
    const winners: { betId: string; userId: string; payout: number }[] = [];
    let totalPaid = 0;

    for (const bet of open.rows) {
      const isWinner = bet.horse_id === winnerHorseId;
      const payout = isWinner ? payoutFor(toSafeInt(bet.amount), bet.odds_x100) : 0;
      betIds.push(bet.id);
      statuses.push(isWinner ? "won" : "lost");
      payouts.push(payout);
      if (isWinner) {
        winners.push({ betId: bet.id, userId: bet.user_id, payout });
        totalPaid += payout;
      }
    }
    if (!Number.isSafeInteger(totalPaid)) throw new RangeError("total pagado fuera del rango seguro");

    if (betIds.length > 0) {
      await tx.query(
        `UPDATE payments.bets b
            SET status = t.status, payout = t.payout, settled_at = now()
           FROM unnest($1::uuid[], $2::text[], $3::bigint[]) AS t(id, status, payout)
          WHERE b.id = t.id AND b.status = 'open'`,
        [betIds, statuses, payouts],
      );
    }

    if (winners.length > 0) {
      const userIds = [...new Set(winners.map((w) => w.userId))];
      const accounts = await tx.query<{ id: string; user_id: string }>(
        `SELECT id, user_id FROM payments.accounts
          WHERE user_id = ANY($1::uuid[]) AND kind = 'user'
          ORDER BY id
          FOR UPDATE`,
        [userIds],
      );
      if (accounts.rows.length !== userIds.length) throw new Error("cartera de un ganador inexistente");
      const accountByUser = new Map(accounts.rows.map((a) => [a.user_id, a.id]));

      // Un asiento (tx_id) por apuesta: usuario +pago / casa -pago. Los saldos los actualiza el trigger
      // del libro mayor al insertar los apuntes (no hay UPDATE manual de saldos).
      const txIds: string[] = [];
      const ledgerAccounts: string[] = [];
      const deltas: number[] = [];
      const refs: string[] = [];
      for (const winner of winners) {
        const accountId = accountByUser.get(winner.userId);
        if (!accountId) throw new Error("cartera de un ganador inexistente");
        assertBalanced([
          { accountId, delta: winner.payout },
          { accountId: HOUSE_ACCOUNT_ID, delta: -winner.payout },
        ]);
        const txId = randomUUID();
        txIds.push(txId, txId);
        ledgerAccounts.push(accountId, HOUSE_ACCOUNT_ID);
        deltas.push(winner.payout, -winner.payout);
        refs.push(winner.betId, winner.betId);
      }

      await tx.query(
        `INSERT INTO payments.ledger_entries (tx_id, account_id, delta, reason, ref)
         SELECT t.tx_id, t.account_id, t.delta, 'bet_payout', t.ref
           FROM unnest($1::uuid[], $2::uuid[], $3::bigint[], $4::text[]) AS t(tx_id, account_id, delta, ref)`,
        [txIds, ledgerAccounts, deltas, refs],
      );
    }

    const won = winners.length;
    const lost = betIds.length - won;
    const result: SettlementResult = { settled: betIds.length, won, lost, totalPaid };
    await tx.query(
      `INSERT INTO payments.race_settlements (race_id, winner_horse_id, settled, won, lost, total_paid)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [raceId, winnerHorseId, result.settled, won, lost, totalPaid],
    );
    await writeAudit(tx, "race_settled", null, { raceId, winnerHorseId, ...result });
    return result;
  });
}
