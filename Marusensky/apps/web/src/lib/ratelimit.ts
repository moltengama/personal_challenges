import { isIP } from "node:net";
import { sha256Hex } from "./crypto";
import { redis } from "./redis";

export interface RateLimitRule {
  /** Clave ya construida con `rateLimitKey`. */
  key: string;
  /** Peticiones permitidas por ventana. */
  limit: number;
  /** Duración de la ventana en segundos. */
  windowSeconds: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Clave de Redis para un ámbito y un identificador. El identificador se normaliza y se
 * resume con SHA-256 para acotar el tamaño de la clave y evitar caracteres arbitrarios.
 */
export function rateLimitKey(scope: string, identifier: string): string {
  const digest = sha256Hex(identifier.trim().toLowerCase()).slice(0, 32);
  return `rl:${scope}:${digest}`;
}

/** Decisión pura a partir del contador actual de la ventana. */
export function evaluateWindow(count: number, limit: number, ttlMs: number): RateLimitResult {
  const allowed = count <= limit;
  return {
    allowed,
    remaining: Math.max(0, limit - count),
    retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil(ttlMs / 1000)),
  };
}

/**
 * IP del cliente según los saltos de proxy de confianza: se toma la entrada que añadió el
 * proxy más cercano (contando desde la derecha). Con 0 saltos se ignora X-Forwarded-For.
 */
export function clientIpFromHeaders(headers: Headers, trustedHops: number): string {
  if (trustedHops <= 0) return "unknown";
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const entries = forwarded
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
    const candidate = entries[entries.length - trustedHops];
    if (candidate && isIP(candidate)) return candidate;
    return "unknown";
  }
  const real = headers.get("x-real-ip")?.trim();
  return real && isIP(real) ? real : "unknown";
}

/**
 * Decisión pura de una consulta sin consumo: la regla sigue admitiendo una unidad más mientras el
 * contador (null = clave inexistente) sea inferior al límite.
 */
export function evaluatePeek(count: number | null, limit: number, ttlMs: number): RateLimitResult {
  // Un valor no numérico no debería existir (solo se escribe con INCR); ante la duda se bloquea.
  const current = count === null ? 0 : Number.isFinite(count) ? count : limit;
  return evaluateWindow(current + 1, limit, ttlMs);
}

/**
 * Espera creciente tras sucesivos fallos: ninguna hasta `freeFailures`; después 2, 4, 8... segundos
 * con tope. Es un retardo corto, no un bloqueo definitivo.
 */
export function backoffSeconds(failures: number, freeFailures: number, maxSeconds: number): number {
  const over = failures - freeFailures;
  if (over <= 0) return 0;
  return Math.min(maxSeconds, 2 ** Math.min(over, 30));
}

// Ventana fija atómica: INCR y, en la primera petición, PEXPIRE. Devuelve contador y TTL restante.
const WINDOW_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { count, ttl }
`;

async function incrementWindow(key: string, windowSeconds: number): Promise<{ count: number; ttlMs: number }> {
  const reply = (await redis.eval(WINDOW_SCRIPT, 1, key, String(windowSeconds * 1000))) as unknown;
  if (!Array.isArray(reply) || typeof reply[0] !== "number" || typeof reply[1] !== "number") {
    throw new Error("Respuesta inesperada del limitador");
  }
  return { count: reply[0], ttlMs: reply[1] };
}

/** Consume una unidad de la regla y devuelve si se permite. */
export async function consumeRateLimit(rule: RateLimitRule): Promise<RateLimitResult> {
  const { count, ttlMs } = await incrementWindow(rule.key, rule.windowSeconds);
  return evaluateWindow(count, rule.limit, ttlMs);
}

/**
 * Consulta la regla SIN consumir una unidad. Sirve para contadores de fallos: se comprueba antes de
 * la operación sensible y solo se incrementan (con `consumeRateLimit`) los intentos fallidos.
 */
export async function peekRateLimit(rule: RateLimitRule): Promise<RateLimitResult> {
  const raw = await redis.get(rule.key);
  const count = raw === null ? null : Number.parseInt(raw, 10);
  const ttlMs = count === null || count < rule.limit ? 0 : await redis.pttl(rule.key);
  return evaluatePeek(count, rule.limit, ttlMs);
}

/** Cuenta un hecho (p. ej. un fallo) en una ventana fija y devuelve el total acumulado. */
export async function countInWindow(key: string, windowSeconds: number): Promise<number> {
  return (await incrementWindow(key, windowSeconds)).count;
}

// Bloqueo temporal monótono: solo se amplía, nunca se acorta por una carrera entre peticiones.
const LOCK_SCRIPT = `
local current = redis.call('PTTL', KEYS[1])
if current < tonumber(ARGV[1]) then
  redis.call('SET', KEYS[1], '1', 'PX', ARGV[1])
end
return 1
`;

/** Bloquea la clave durante `seconds` (si ya había un bloqueo más largo, se conserva). */
export async function extendLock(key: string, seconds: number): Promise<void> {
  await redis.eval(LOCK_SCRIPT, 1, key, String(Math.ceil(seconds * 1000)));
}

/** Segundos de bloqueo restantes (0 si no hay). */
export async function lockRemainingSeconds(key: string): Promise<number> {
  const ttlMs = await redis.pttl(key);
  return ttlMs > 0 ? Math.ceil(ttlMs / 1000) : 0;
}

/**
 * Aplica varias reglas; devuelve el resultado más restrictivo si alguna se supera.
 * Se consumen todas para que los contadores reflejen la actividad real.
 */
export async function checkRateLimits(rules: RateLimitRule[]): Promise<RateLimitResult> {
  const results = await Promise.all(rules.map((rule) => consumeRateLimit(rule)));
  const blocked = results.filter((result) => !result.allowed);
  if (blocked.length === 0) {
    return { allowed: true, remaining: Math.min(...results.map((r) => r.remaining)), retryAfterSeconds: 0 };
  }
  return {
    allowed: false,
    remaining: 0,
    retryAfterSeconds: Math.max(...blocked.map((r) => r.retryAfterSeconds)),
  };
}
