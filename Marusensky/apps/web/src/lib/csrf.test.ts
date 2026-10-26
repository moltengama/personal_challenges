import { describe, expect, it } from "vitest";
import { checkCsrf, isAllowedOrigin, isSafeMethod, isValidCsrfToken } from "./csrf";

const ORIGIN = "https://marusensky.example";
const TOKEN = "t".repeat(43);

function request(method: string, headers: Record<string, string> = {}): Request {
  return new Request("https://marusensky.example/api/x", { method, headers });
}

describe("isSafeMethod", () => {
  it("distingue métodos seguros de los que modifican estado", () => {
    expect(isSafeMethod("GET")).toBe(true);
    expect(isSafeMethod("head")).toBe(true);
    expect(isSafeMethod("POST")).toBe(false);
    expect(isSafeMethod("DELETE")).toBe(false);
  });
});

describe("isAllowedOrigin", () => {
  it("exige coincidencia exacta", () => {
    expect(isAllowedOrigin(ORIGIN, ORIGIN)).toBe(true);
    expect(isAllowedOrigin("https://evil.example", ORIGIN)).toBe(false);
    expect(isAllowedOrigin("https://marusensky.example.evil.com", ORIGIN)).toBe(false);
    expect(isAllowedOrigin("http://marusensky.example", ORIGIN)).toBe(false);
    expect(isAllowedOrigin(`${ORIGIN}/`, ORIGIN)).toBe(false);
  });

  it("rechaza Origin ausente o 'null'", () => {
    expect(isAllowedOrigin(null, ORIGIN)).toBe(false);
    expect(isAllowedOrigin("", ORIGIN)).toBe(false);
    expect(isAllowedOrigin("null", ORIGIN)).toBe(false);
  });
});

describe("isValidCsrfToken", () => {
  it("acepta solo el token idéntico", () => {
    expect(isValidCsrfToken(TOKEN, TOKEN)).toBe(true);
    expect(isValidCsrfToken("x".repeat(43), TOKEN)).toBe(false);
    expect(isValidCsrfToken(TOKEN.slice(1), TOKEN)).toBe(false);
  });

  it("rechaza ausentes y vacíos", () => {
    expect(isValidCsrfToken(null, TOKEN)).toBe(false);
    expect(isValidCsrfToken("", TOKEN)).toBe(false);
    expect(isValidCsrfToken(TOKEN, "")).toBe(false);
  });
});

describe("checkCsrf", () => {
  it("no exige nada en métodos seguros", () => {
    expect(checkCsrf(request("GET"), TOKEN, ORIGIN)).toBeNull();
  });

  it("acepta POST con Origin y token correctos", () => {
    const req = request("POST", { origin: ORIGIN, "x-csrf-token": TOKEN });
    expect(checkCsrf(req, TOKEN, ORIGIN)).toBeNull();
  });

  it("rechaza POST sin Origin o con Origin ajeno", () => {
    expect(checkCsrf(request("POST", { "x-csrf-token": TOKEN }), TOKEN, ORIGIN)).toBe("origin_invalid");
    expect(
      checkCsrf(request("POST", { origin: "https://evil.example", "x-csrf-token": TOKEN }), TOKEN, ORIGIN),
    ).toBe("origin_invalid");
  });

  it("rechaza POST sin token o con token erróneo", () => {
    expect(checkCsrf(request("POST", { origin: ORIGIN }), TOKEN, ORIGIN)).toBe("csrf_invalid");
    expect(checkCsrf(request("DELETE", { origin: ORIGIN, "x-csrf-token": "otro" }), TOKEN, ORIGIN)).toBe(
      "csrf_invalid",
    );
  });
});
