/** Error de negocio con código estable; es lo único que se serializa hacia el cliente. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
    this.name = "AppError";
  }
}

export interface PgErrorInfo {
  code: string;
  constraint?: string | undefined;
}

/** Reconoce errores del driver `pg` (llevan un SQLSTATE de 5 caracteres en `code`). */
export function pgErrorInfo(error: unknown): PgErrorInfo | null {
  if (typeof error !== "object" || error === null) return null;
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  if (typeof code !== "string" || !/^[0-9A-Z]{5}$/.test(code)) return null;
  return { code, constraint: typeof constraint === "string" ? constraint : undefined };
}

export const BALANCE_CONSTRAINT = "accounts_balance_non_negative";
export const IDEMPOTENCY_PK = "idempotency_keys_pkey";

/** SQLSTATE 23514 = check_violation. Es la red de seguridad contra saldos negativos. */
export function isOverdraft(error: unknown): boolean {
  const info = pgErrorInfo(error);
  return info?.code === "23514" && info.constraint === BALANCE_CONSTRAINT;
}

/** Errores transitorios que se resuelven repitiendo la transacción completa. */
export function isRetryableTxError(error: unknown): boolean {
  const info = pgErrorInfo(error);
  if (!info) return false;
  if (info.code === "40001" || info.code === "40P01") return true; // serialización / deadlock
  // Dos peticiones con la misma clave de idempotencia: la segunda repite y encontrará el registro.
  return info.code === "23505" && info.constraint === IDEMPOTENCY_PK;
}
