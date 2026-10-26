import { describe, expect, it } from "vitest";
import { SESSION_COOKIE } from "@marusensky/shared";
import {
  SESSION_TTL_SECONDS,
  isSecureOrigin,
  isValidSessionId,
  parseSessionIdFromCookieHeader,
  serializeClearedSessionCookie,
  serializeSessionCookie,
} from "./session-cookie";

const ID = "A".repeat(43);

describe("isValidSessionId", () => {
  it("exige 43 caracteres base64url", () => {
    expect(isValidSessionId(ID)).toBe(true);
    expect(isValidSessionId("A".repeat(42))).toBe(false);
    expect(isValidSessionId("A".repeat(44))).toBe(false);
    expect(isValidSessionId(`${"A".repeat(42)}*`)).toBe(false);
    expect(isValidSessionId(`${"A".repeat(42)}\n`)).toBe(false);
    expect(isValidSessionId(undefined)).toBe(false);
  });
});

describe("parseSessionIdFromCookieHeader", () => {
  it("extrae la cookie entre otras", () => {
    expect(parseSessionIdFromCookieHeader(`a=1; ${SESSION_COOKIE}=${ID}; b=2`)).toBe(ID);
  });

  it("devuelve null si falta o es inválida", () => {
    expect(parseSessionIdFromCookieHeader(null)).toBeNull();
    expect(parseSessionIdFromCookieHeader("a=1")).toBeNull();
    expect(parseSessionIdFromCookieHeader(`${SESSION_COOKIE}=corta`)).toBeNull();
    expect(parseSessionIdFromCookieHeader(`x${SESSION_COOKIE}=${ID}`)).toBeNull();
  });
});

describe("serializeSessionCookie", () => {
  it("incluye HttpOnly, SameSite=Lax, ruta y caducidad de 8 horas", () => {
    const cookie = serializeSessionCookie(ID, false);
    expect(cookie).toContain(`${SESSION_COOKIE}=${ID}`);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain(`Max-Age=${SESSION_TTL_SECONDS}`);
    expect(SESSION_TTL_SECONDS).toBe(28_800);
    expect(cookie).not.toContain("Secure");
  });

  it("añade Secure con https", () => {
    expect(serializeSessionCookie(ID, true)).toContain("Secure");
    expect(serializeClearedSessionCookie(true)).toContain("Secure");
  });

  it("la cookie de cierre caduca de inmediato", () => {
    const cookie = serializeClearedSessionCookie(false);
    expect(cookie).toContain("Max-Age=0");
    expect(cookie.startsWith(`${SESSION_COOKIE}=;`)).toBe(true);
  });
});

describe("isSecureOrigin", () => {
  it("detecta https", () => {
    expect(isSecureOrigin("https://marusensky.example")).toBe(true);
    expect(isSecureOrigin("http://localhost:3000")).toBe(false);
  });
});
