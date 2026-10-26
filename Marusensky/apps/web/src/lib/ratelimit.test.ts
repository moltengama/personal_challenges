import { describe, expect, it } from "vitest";
import { backoffSeconds, clientIpFromHeaders, evaluatePeek, evaluateWindow, rateLimitKey } from "./ratelimit";

describe("rateLimitKey", () => {
  it("es estable y normaliza mayúsculas y espacios", () => {
    expect(rateLimitKey("login:user", "Misaki")).toBe(rateLimitKey("login:user", "  misaki "));
  });

  it("separa ámbitos e identificadores", () => {
    expect(rateLimitKey("login:user", "a")).not.toBe(rateLimitKey("reset:user", "a"));
    expect(rateLimitKey("login:user", "a")).not.toBe(rateLimitKey("login:user", "b"));
  });

  it("no incluye el identificador en claro y acota la longitud", () => {
    const key = rateLimitKey("login:ip", "203.0.113.9");
    expect(key).toMatch(/^rl:login:ip:[0-9a-f]{32}$/);
    expect(key).not.toContain("203.0.113.9");
    expect(rateLimitKey("x", "a".repeat(10_000)).length).toBeLessThan(64);
  });
});

describe("evaluateWindow", () => {
  it("permite hasta el límite inclusive", () => {
    expect(evaluateWindow(1, 3, 60_000)).toEqual({ allowed: true, remaining: 2, retryAfterSeconds: 0 });
    expect(evaluateWindow(3, 3, 60_000)).toEqual({ allowed: true, remaining: 0, retryAfterSeconds: 0 });
  });

  it("bloquea al superar el límite y redondea el reintento hacia arriba", () => {
    expect(evaluateWindow(4, 3, 59_001)).toEqual({ allowed: false, remaining: 0, retryAfterSeconds: 60 });
  });

  it("nunca devuelve un reintento inferior a 1 segundo", () => {
    expect(evaluateWindow(10, 3, 0).retryAfterSeconds).toBe(1);
    expect(evaluateWindow(10, 3, 200).retryAfterSeconds).toBe(1);
  });
});

describe("evaluatePeek", () => {
  it("admite mientras el contador sea inferior al límite y no consume", () => {
    expect(evaluatePeek(null, 10, 0)).toEqual({ allowed: true, remaining: 9, retryAfterSeconds: 0 });
    expect(evaluatePeek(9, 10, 0).allowed).toBe(true);
  });

  it("bloquea al alcanzar el límite y devuelve el tiempo restante", () => {
    expect(evaluatePeek(10, 10, 61_500)).toEqual({ allowed: false, remaining: 0, retryAfterSeconds: 62 });
    expect(evaluatePeek(25, 10, 1_000).allowed).toBe(false);
  });

  it("ante un contador corrupto bloquea (falla cerrado)", () => {
    expect(evaluatePeek(Number.NaN, 10, 5_000).allowed).toBe(false);
  });
});

describe("backoffSeconds", () => {
  it("no espera mientras no se supere el umbral", () => {
    expect(backoffSeconds(0, 20, 300)).toBe(0);
    expect(backoffSeconds(20, 20, 300)).toBe(0);
  });

  it("crece de forma exponencial y se detiene en el tope", () => {
    expect(backoffSeconds(21, 20, 300)).toBe(2);
    expect(backoffSeconds(22, 20, 300)).toBe(4);
    expect(backoffSeconds(23, 20, 300)).toBe(8);
    expect(backoffSeconds(28, 20, 300)).toBe(256);
    expect(backoffSeconds(29, 20, 300)).toBe(300);
    expect(backoffSeconds(10_000, 20, 300)).toBe(300);
  });
});

describe("clientIpFromHeaders", () => {
  const headers = (init: Record<string, string>) => new Headers(init);

  it("toma la entrada añadida por el último proxy de confianza", () => {
    const h = headers({ "x-forwarded-for": "198.51.100.7, 203.0.113.9" });
    expect(clientIpFromHeaders(h, 1)).toBe("203.0.113.9");
    expect(clientIpFromHeaders(h, 2)).toBe("198.51.100.7");
  });

  it("un valor falsificado por el cliente a la izquierda no cuenta con 1 salto", () => {
    const h = headers({ "x-forwarded-for": "1.2.3.4, 203.0.113.9" });
    expect(clientIpFromHeaders(h, 1)).toBe("203.0.113.9");
  });

  it("ignora la cabecera cuando no hay proxy de confianza", () => {
    expect(clientIpFromHeaders(headers({ "x-forwarded-for": "198.51.100.7" }), 0)).toBe("unknown");
  });

  it("descarta valores que no son IP", () => {
    expect(clientIpFromHeaders(headers({ "x-forwarded-for": "no-es-ip" }), 1)).toBe("unknown");
    expect(clientIpFromHeaders(headers({ "x-forwarded-for": "1.1.1.1" }), 3)).toBe("unknown");
  });

  it("admite IPv6 y recurre a x-real-ip", () => {
    expect(clientIpFromHeaders(headers({ "x-forwarded-for": "2001:db8::1" }), 1)).toBe("2001:db8::1");
    expect(clientIpFromHeaders(headers({ "x-real-ip": "192.0.2.4" }), 1)).toBe("192.0.2.4");
    expect(clientIpFromHeaders(headers({}), 1)).toBe("unknown");
  });
});
