// Límites de autenticación que no se pueden agotar desde el anonimato ni esquivar regenerando desafíos.
//
// - IP: tope general por origen de red (se mantiene).
// - (IP, usuario): límite estrecho; un atacante solo se bloquea a sí mismo para ese usuario.
// - Usuario, solo FALLOS de contraseña: umbral alto y, al superarlo, una espera corta y creciente
//   (no un bloqueo definitivo). Los clientes de confianza (IP que ya completó un acceso) la saltan.
// - Fallos de OTP por usuario: presupuesto que abarca todos los desafíos, para que pedir un código
//   nuevo no restablezca el número de intentos.
import { jsonError } from "./api";
import { backoffSeconds, countInWindow, extendLock, lockRemainingSeconds, rateLimitKey, type RateLimitRule } from "./ratelimit";
import { redis } from "./redis";

export const LOGIN_IP_LIMIT = { limit: 30, windowSeconds: 600 } as const;
export const LOGIN_IP_USER_LIMIT = { limit: 10, windowSeconds: 900 } as const;
/** Fallos de contraseña por usuario (de cualquier origen) tolerados por ventana antes de aplicar espera. */
export const LOGIN_USER_FREE_FAILURES = 20;
export const LOGIN_USER_FAILURE_WINDOW_SECONDS = 3600;
export const LOGIN_USER_MAX_LOCK_SECONDS = 300;

/** Fallos de OTP por usuario y hora, sumando todos los desafíos. */
export const OTP_USER_FAIL_LIMIT = { limit: 10, windowSeconds: 3600 } as const;

export const RESET_IP_LIMIT = { limit: 10, windowSeconds: 3600 } as const;
export const RESET_IP_USER_LIMIT = { limit: 3, windowSeconds: 3600 } as const;
/** Tope global por usuario (contra el correo masivo); mayor que el de (IP, usuario). */
export const RESET_USER_LIMIT = { limit: 20, windowSeconds: 3600 } as const;

const TRUSTED_CLIENT_TTL_SECONDS = 30 * 24 * 3600;

export function loginIpUserRule(ip: string, username: string): RateLimitRule {
  return { key: rateLimitKey("login:ipuser", `${ip}|${username}`), ...LOGIN_IP_USER_LIMIT };
}

export function otpUserFailRule(userId: string): RateLimitRule {
  return { key: rateLimitKey("otp:fail:user", userId), ...OTP_USER_FAIL_LIMIT };
}

export function resetIpUserRule(ip: string, username: string): RateLimitRule {
  return { key: rateLimitKey("reset:ipuser", `${ip}|${username}`), ...RESET_IP_USER_LIMIT };
}

export function resetUserRule(username: string): RateLimitRule {
  return { key: rateLimitKey("reset:user", username), ...RESET_USER_LIMIT };
}

/** 429 estándar con `Retry-After`. */
export function tooManyRequests(retryAfterSeconds: number): Response {
  return jsonError(429, "rate_limited", { "retry-after": String(Math.max(1, Math.ceil(retryAfterSeconds))) });
}

// ---------- Clientes de confianza ----------

const trustedKey = (username: string, ip: string) => rateLimitKey("trusted", `${username}|${ip}`);

/** Recuerda que esta IP completó un acceso completo (contraseña + OTP) para este usuario. */
export async function markTrustedClient(username: string, ip: string): Promise<void> {
  if (ip === "unknown") return; // sin IP fiable no se puede asociar nada
  await redis.set(trustedKey(username, ip), "1", "EX", TRUSTED_CLIENT_TTL_SECONDS);
}

export async function isTrustedClient(username: string, ip: string): Promise<boolean> {
  if (ip === "unknown") return false;
  return (await redis.exists(trustedKey(username, ip))) === 1;
}

// ---------- Fallos de contraseña por usuario ----------

const failureKey = (username: string) => rateLimitKey("login:fail:user", username);
const lockKey = (username: string) => rateLimitKey("login:lock:user", username);

/**
 * Segundos que debe esperar este cliente por la espera por usuario (0 = puede intentarlo).
 * Los clientes de confianza no se ven afectados, de modo que un tercero no puede dejar fuera al
 * propietario de la cuenta provocando fallos desde otras IP.
 */
export async function loginLockSeconds(username: string, ip: string): Promise<number> {
  const remaining = await lockRemainingSeconds(lockKey(username));
  if (remaining === 0) return 0;
  return (await isTrustedClient(username, ip)) ? 0 : remaining;
}

/** Registra un fallo de contraseña (exista o no la cuenta) y aplica la espera creciente. */
export async function recordLoginFailure(username: string): Promise<void> {
  const failures = await countInWindow(failureKey(username), LOGIN_USER_FAILURE_WINDOW_SECONDS);
  const wait = backoffSeconds(failures, LOGIN_USER_FREE_FAILURES, LOGIN_USER_MAX_LOCK_SECONDS);
  if (wait > 0) await extendLock(lockKey(username), wait);
}
