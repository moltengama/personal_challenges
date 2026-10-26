import { describe, expect, it } from "vitest";
import { buildCsp, generateNonce, isProtectedPath } from "./csp";

describe("generateNonce", () => {
  it("es base64 de 128 bits y no se repite", () => {
    const nonce = generateNonce();
    expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(generateNonce()).not.toBe(nonce);
  });
});

describe("buildCsp", () => {
  const directives = (csp: string) => new Map(csp.split("; ").map((part) => [part.split(" ")[0], part] as const));

  it("incluye las directivas exigidas en producción", () => {
    const d = directives(buildCsp("abc123", false));
    expect(d.get("default-src")).toBe("default-src 'self'");
    expect(d.get("script-src")).toBe("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(d.get("style-src")).toBe("style-src 'self' 'unsafe-inline'");
    expect(d.get("img-src")).toBe("img-src 'self' data:");
    expect(d.get("connect-src")).toBe("connect-src 'self'");
    expect(d.get("frame-ancestors")).toBe("frame-ancestors 'none'");
    expect(d.get("base-uri")).toBe("base-uri 'none'");
    expect(d.get("object-src")).toBe("object-src 'none'");
    expect(d.get("form-action")).toBe("form-action 'self'");
  });

  it("solo permite unsafe-eval en desarrollo", () => {
    expect(buildCsp("n", false)).not.toContain("unsafe-eval");
    expect(buildCsp("n", true)).toContain("script-src 'self' 'nonce-n' 'strict-dynamic' 'unsafe-eval'");
  });

  it("nunca permite scripts en línea sin nonce", () => {
    const script = directives(buildCsp("n", false)).get("script-src") ?? "";
    expect(script).not.toContain("'unsafe-inline'");
  });
});

describe("isProtectedPath", () => {
  it("protege las secciones autenticadas y sus subrutas", () => {
    for (const path of ["/races", "/races/arima-kinen", "/participants", "/bets", "/cards", "/wallet"]) {
      expect(isProtectedPath(path)).toBe(true);
    }
  });

  it("no protege las rutas públicas ni prefijos parecidos", () => {
    for (const path of ["/", "/login", "/register", "/reset/confirm", "/racesx", "/walletx/y", "/api/health"]) {
      expect(isProtectedPath(path)).toBe(false);
    }
  });
});
