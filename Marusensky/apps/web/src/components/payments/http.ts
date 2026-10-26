// Ayudantes de servidor para las rutas API de pagos.
import { enforceRateLimit, jsonError } from "@/lib/api";
import { toHttpError } from "@/lib/payments-client";
import { rateLimitKey } from "@/lib/ratelimit";
import { parseIdempotencyHeader, type IdempotencyHeader } from "./format";

/** Traduce un error de `payments` (o cualquier otro) a una respuesta sin detalles internos. */
export function failure(scope: string, error: unknown): Response {
  const { status, code } = toHttpError(error);
  if (status >= 500) {
    // Solo se registra el tipo de fallo: nunca cuerpos, tarjetas ni mensajes del servicio.
    const kind = error instanceof Error ? error.name : "unknown";
    console.error(`[pagos] ${scope}: ${kind} (${status} ${code})`);
  }
  return jsonError(status, code);
}

/**
 * Límite por usuario y ámbito. Devuelve la respuesta 429 o null si se puede continuar.
 * Si Redis falla, la excepción llega a `withSession` y se responde 500 (no se deja pasar).
 */
export function enforceLimit(
  scope: string,
  userId: string,
  limit: number,
  windowSeconds: number,
): Promise<Response | null> {
  return enforceRateLimit([{ key: rateLimitKey(`pagos:${scope}`, userId), limit, windowSeconds }]);
}

/**
 * La clave de idempotencia es obligatoria y debe ser un UUID. Se distingue la ausente
 * (`idempotency_key_required`) de la mal formada (`idempotency_key_invalid`).
 */
export function readIdempotencyKey(req: Request): IdempotencyHeader {
  return parseIdempotencyHeader(req.headers.get("idempotency-key"));
}
