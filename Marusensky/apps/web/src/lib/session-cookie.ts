import { SESSION_COOKIE } from "@marusensky/shared";

/** Duración absoluta de la sesión: 8 horas. */
export const SESSION_TTL_SECONDS = 8 * 60 * 60;

// 32 bytes aleatorios en base64url = 43 caracteres.
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function isValidSessionId(value: unknown): value is string {
  return typeof value === "string" && SESSION_ID_PATTERN.test(value);
}

/** Extrae el identificador de sesión de una cabecera Cookie; null si falta o es inválido. */
export function parseSessionIdFromCookieHeader(header: string | null | undefined): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() !== SESSION_COOKIE) continue;
    const value = part.slice(index + 1).trim();
    return isValidSessionId(value) ? value : null;
  }
  return null;
}

/** Cookie de sesión: HttpOnly, SameSite=Lax y Secure cuando la app se sirve por https. */
export function serializeSessionCookie(sessionId: string, secure: boolean): string {
  const parts = [
    `${SESSION_COOKIE}=${sessionId}`,
    "Path=/",
    `Max-Age=${SESSION_TTL_SECONDS}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function serializeClearedSessionCookie(secure: boolean): string {
  const parts = [`${SESSION_COOKIE}=`, "Path=/", "Max-Age=0", "Expires=Thu, 01 Jan 1970 00:00:00 GMT", "HttpOnly", "SameSite=Lax"];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function isSecureOrigin(appOrigin: string): boolean {
  return appOrigin.startsWith("https://");
}
