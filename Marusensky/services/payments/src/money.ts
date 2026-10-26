import { createHash } from "node:crypto";
import { AppError } from "./errors.js";

/**
 * Convierte un valor `bigint` de PostgreSQL (llega como string) en número entero seguro.
 * Si no cabe de forma exacta en un double se lanza: nunca se redondea dinero en silencio.
 */
export function toSafeInt(value: string | number | bigint): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(n)) throw new RangeError("valor monetario fuera del rango seguro");
  return n;
}

/**
 * Pago de una apuesta ganadora: floor(importe * cuota / 100), con aritmética entera (BigInt)
 * para no depender de decimales. `oddsX100` = 250 significa x2.50.
 */
export function payoutFor(amount: number, oddsX100: number): number {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new RangeError("importe inválido");
  if (!Number.isSafeInteger(oddsX100) || oddsX100 <= 0) throw new RangeError("cuota inválida");
  return toSafeInt((BigInt(amount) * BigInt(oddsX100)) / 100n);
}

export interface LedgerLine {
  accountId: string;
  delta: number;
}

/**
 * Invariante de la contabilidad por partida doble: las líneas de una transacción suman cero.
 * Se comprueba en código antes de escribir; la base de datos lo vuelve a exigir con un trigger diferido.
 */
export function assertBalanced(lines: readonly LedgerLine[]): void {
  if (lines.length < 2) throw new Error("una transacción contable necesita al menos dos apuntes");
  let sum = 0n;
  for (const line of lines) {
    if (!Number.isSafeInteger(line.delta) || line.delta === 0) throw new Error("apunte contable inválido");
    sum += BigInt(line.delta);
  }
  if (sum !== 0n) throw new Error("transacción contable descuadrada");
}

/** Hash estable de una petición para detectar reutilización de una clave de idempotencia con otro contenido. */
export function requestHash(endpoint: string, fields: readonly (string | number)[]): string {
  return createHash("sha256")
    .update(JSON.stringify([endpoint, ...fields]))
    .digest("hex");
}

const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_.:-]{8,128}$/;

/** Extrae y valida la cabecera `idempotency-key`. */
export function parseIdempotencyKey(header: string | string[] | undefined): string {
  if (header === undefined) throw new AppError(400, "idempotency_key_required");
  if (typeof header !== "string" || !IDEMPOTENCY_KEY_RE.test(header)) {
    throw new AppError(400, "idempotency_key_invalid");
  }
  return header;
}
