import { randomUUID } from "node:crypto";
import type { Db, Tx } from "./db.js";
import { withTransaction } from "./db.js";
import { AppError } from "./errors.js";
import { HOUSE_ACCOUNT_ID } from "./limits.js";
import { assertBalanced, toSafeInt } from "./money.js";

export interface UserAccount {
  id: string;
  balance: number;
}

/**
 * Bloquea la fila de la cartera del usuario (SELECT ... FOR UPDATE) y devuelve su saldo.
 * Toda operación monetaria empieza aquí: el bloqueo serializa las peticiones del mismo usuario,
 * de modo que el saldo leído es el vigente hasta el COMMIT.
 */
export async function lockUserAccount(tx: Tx, userId: string): Promise<UserAccount> {
  const result = await tx.query<{ id: string; balance: string }>(
    "SELECT id, balance FROM payments.accounts WHERE user_id = $1 AND kind = 'user' FOR UPDATE",
    [userId],
  );
  const row = result.rows[0];
  if (!row) throw new AppError(404, "wallet_not_found");
  return { id: row.id, balance: toSafeInt(row.balance) };
}

/**
 * Camino rápido para lecturas que no necesitan reservar la fila: igual que `lockUserAccount` pero
 * sin `FOR UPDATE`. Varias apuestas del mismo usuario no deben serializarse esperando turno en la
 * cartera; el saldo se usa solo para la comprobación de fondos, no como lock de escritura.
 */
export async function peekUserAccount(tx: Tx, userId: string): Promise<UserAccount> {
  const result = await tx.query<{ id: string; balance: string }>(
    "SELECT id, balance FROM payments.accounts WHERE user_id = $1 AND kind = 'user'",
    [userId],
  );
  const row = result.rows[0];
  if (!row) throw new AppError(404, "wallet_not_found");
  return { id: row.id, balance: toSafeInt(row.balance) };
}

/**
 * Orden global de bloqueos (evita deadlocks): bloqueo consultivo de carrera -> cuentas de usuario
 * (por id ascendente) -> cuenta de la casa. Todas las operaciones respetan este orden.
 */
export async function lockRaceShared(tx: Tx, raceId: string): Promise<void> {
  await tx.query("SELECT pg_advisory_xact_lock_shared(hashtext('payments.race'), hashtext($1::text))", [raceId]);
}

export async function lockRaceExclusive(tx: Tx, raceId: string): Promise<void> {
  await tx.query("SELECT pg_advisory_xact_lock(hashtext('payments.race'), hashtext($1::text))", [raceId]);
}

export interface Transfer {
  accountId: string;
  /** Desde la óptica del usuario: positivo = abono, negativo = cargo. La casa recibe lo contrario. */
  delta: number;
  reason: string;
  ref: string;
  /**
   * Saldo final a fijar para `accountId` (en vez de acumular `delta` sobre el saldo que haya al
   * aplicar el apunte). Útil cuando el saldo se leyó por el camino rápido (sin bloqueo) y la
   * intención es la de un saldo absoluto en el momento de la lectura, no un incremento relativo.
   */
  resultingBalance?: number;
}

/**
 * Movimiento de doble entrada usuario <-> casa dentro de la transacción en curso.
 * El libro mayor es el ÚNICO escritor de saldos: aquí solo se asientan los apuntes y el trigger
 * `payments.apply_ledger_to_balances` actualiza ambas cuentas en la misma sentencia. Un cargo que
 * dejara el saldo negativo aborta la transacción (23514, CHECK de la tabla) aunque el código de
 * arriba hubiese comprobado mal. Devuelve el saldo resultante del usuario.
 */
export async function postTransfer(tx: Tx, transfer: Transfer): Promise<number> {
  const { accountId, delta, reason, ref, resultingBalance } = transfer;
  assertBalanced([
    { accountId, delta },
    { accountId: HOUSE_ACCOUNT_ID, delta: -delta },
  ]);
  await tx.query(
    `INSERT INTO payments.ledger_entries (tx_id, account_id, delta, reason, ref, resulting_balance)
     VALUES ($1, $2, $3, $4, $5, $6), ($1, $7, $8, $4, $5, NULL)`,
    [randomUUID(), accountId, delta, reason, ref, resultingBalance ?? null, HOUSE_ACCOUNT_ID, -delta],
  );
  const updated = await tx.query<{ balance: string }>("SELECT balance FROM payments.accounts WHERE id = $1", [
    accountId,
  ]);
  const row = updated.rows[0];
  if (!row) throw new Error("cuenta de usuario inexistente");
  return toSafeInt(row.balance);
}

/** Registro de auditoría. Nunca incluir PAN, titular ni token en `data`. */
export async function writeAudit(
  tx: Tx | Db,
  event: string,
  userId: string | null,
  data: Record<string, string | number | boolean | null>,
): Promise<void> {
  await tx.query("INSERT INTO payments.audit_log (event, user_id, data) VALUES ($1, $2, $3::jsonb)", [
    event,
    userId,
    JSON.stringify(data),
  ]);
}

export interface IntegrityReport {
  /** Transacciones contables cuyos apuntes no suman cero. */
  unbalancedTransactions: number;
  /** Cuentas cuyo saldo difiere de la suma de sus apuntes. */
  balanceMismatches: number;
}

/**
 * Consulta de integridad: debe devolver todo a cero. Las dos comprobaciones leen la misma foto
 * (REPEATABLE READ, solo lectura), así que una operación en curso no produce falsos positivos.
 */
export async function checkLedgerIntegrity(db: Db): Promise<IntegrityReport> {
  return withTransaction(
    db,
    async (tx) => {
      const unbalanced = await tx.query<{ n: string }>(
        `SELECT count(*) AS n FROM (
           SELECT tx_id FROM payments.ledger_entries GROUP BY tx_id HAVING SUM(delta) <> 0
         ) t`,
      );
      const mismatches = await tx.query<{ n: string }>(
        `SELECT count(*) AS n FROM payments.accounts a
         WHERE a.balance <> COALESCE((SELECT SUM(l.delta) FROM payments.ledger_entries l WHERE l.account_id = a.id), 0)`,
      );
      return {
        unbalancedTransactions: toSafeInt(unbalanced.rows[0]?.n ?? "0"),
        balanceMismatches: toSafeInt(mismatches.rows[0]?.n ?? "0"),
      };
    },
    "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
  );
}
