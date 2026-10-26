import type { Tx } from "./db.js";
import { AppError } from "./errors.js";

/** Respuesta que se guarda y se reproduce tal cual ante una repetición de la misma clave. */
export interface StoredResponse {
  status: number;
  body: Record<string, unknown>;
}

export interface MoneyResult extends StoredResponse {
  replayed: boolean;
}

interface IdempotencyRow {
  endpoint: string;
  request_hash: string;
  response: StoredResponse;
}

/**
 * Busca una clave ya usada por este usuario. Debe llamarse con la cartera bloqueada: así dos peticiones
 * simultáneas con la misma clave se serializan y la segunda ve el registro de la primera.
 * Misma clave con otro endpoint o contenido distinto -> 409 `idempotency_conflict`.
 */
export async function findIdempotent(
  tx: Tx,
  userId: string,
  key: string,
  endpoint: string,
  hash: string,
): Promise<StoredResponse | null> {
  const result = await tx.query<IdempotencyRow>(
    "SELECT endpoint, request_hash, response FROM payments.idempotency_keys WHERE user_id = $1 AND key = $2",
    [userId, key],
  );
  const row = result.rows[0];
  if (!row) return null;
  if (row.endpoint !== endpoint || row.request_hash !== hash) throw new AppError(409, "idempotency_conflict");
  return row.response;
}

/** Guarda el resultado en la MISMA transacción que la operación; la PK (user_id, key) es la red de seguridad. */
export async function saveIdempotent(
  tx: Tx,
  userId: string,
  key: string,
  endpoint: string,
  hash: string,
  response: StoredResponse,
): Promise<void> {
  await tx.query(
    `INSERT INTO payments.idempotency_keys (user_id, key, endpoint, request_hash, response)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [userId, key, endpoint, hash, JSON.stringify(response)],
  );
}
