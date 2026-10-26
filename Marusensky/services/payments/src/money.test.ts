import { describe, expect, it } from "vitest";
import { AppError, isOverdraft, isRetryableTxError } from "./errors.js";
import { assertBalanced, parseIdempotencyKey, payoutFor, requestHash, toSafeInt } from "./money.js";

describe("payoutFor", () => {
  it("calcula floor(importe * cuota / 100) con enteros", () => {
    expect(payoutFor(100, 250)).toBe(250);
    expect(payoutFor(10, 101)).toBe(10); // 10.1 -> 10
    expect(payoutFor(333, 150)).toBe(499); // 499.5 -> 499
    expect(payoutFor(1, 199)).toBe(1);
    expect(payoutFor(50_000, 10_000)).toBe(5_000_000);
  });

  it("coincide con la aritmética BigInt en un barrido determinista", () => {
    let seed = 12345;
    const next = (max: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return (seed % max) + 1;
    };
    for (let i = 0; i < 2000; i++) {
      const amount = next(50_000);
      const odds = 100 + next(9_900);
      expect(payoutFor(amount, odds)).toBe(Number((BigInt(amount) * BigInt(odds)) / 100n));
    }
  });

  it("rechaza importes y cuotas inválidos", () => {
    expect(() => payoutFor(0, 250)).toThrow(RangeError);
    expect(() => payoutFor(-5, 250)).toThrow(RangeError);
    expect(() => payoutFor(10.5, 250)).toThrow(RangeError);
    expect(() => payoutFor(10, Number.NaN)).toThrow(RangeError);
    expect(() => payoutFor(Number.MAX_SAFE_INTEGER + 1, 250)).toThrow(RangeError);
  });
});

describe("toSafeInt", () => {
  it("convierte los bigint de PostgreSQL (string) y rechaza lo no exacto", () => {
    expect(toSafeInt("123")).toBe(123);
    expect(toSafeInt("-7")).toBe(-7);
    expect(() => toSafeInt("9007199254740993")).toThrow(RangeError);
    expect(() => toSafeInt("1.5")).toThrow(RangeError);
    expect(() => toSafeInt("abc")).toThrow(RangeError);
  });
});

describe("assertBalanced", () => {
  it("acepta apuntes que suman cero", () => {
    expect(() =>
      assertBalanced([
        { accountId: "a", delta: 100 },
        { accountId: "b", delta: -100 },
      ]),
    ).not.toThrow();
  });

  it("rechaza asientos descuadrados, incompletos o con apuntes inválidos", () => {
    expect(() => assertBalanced([{ accountId: "a", delta: 100 }])).toThrow();
    expect(() =>
      assertBalanced([
        { accountId: "a", delta: 100 },
        { accountId: "b", delta: -99 },
      ]),
    ).toThrow(/descuadrada/);
    expect(() =>
      assertBalanced([
        { accountId: "a", delta: 0 },
        { accountId: "b", delta: 0 },
      ]),
    ).toThrow();
    expect(() =>
      assertBalanced([
        { accountId: "a", delta: 0.5 },
        { accountId: "b", delta: -0.5 },
      ]),
    ).toThrow();
  });
});

describe("requestHash", () => {
  it("es estable y sensible a cualquier campo o al endpoint", () => {
    const base = requestHash("POST /v1/bets", ["u", "r", "h", 100, 250]);
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(requestHash("POST /v1/bets", ["u", "r", "h", 100, 250])).toBe(base);
    expect(requestHash("POST /v1/bets", ["u", "r", "h", 101, 250])).not.toBe(base);
    expect(requestHash("POST /v1/topups", ["u", "r", "h", 100, 250])).not.toBe(base);
    // "1" y 1 no deben colisionar
    expect(requestHash("e", ["1"])).not.toBe(requestHash("e", [1]));
  });
});

describe("parseIdempotencyKey", () => {
  it("acepta claves razonables", () => {
    expect(parseIdempotencyKey("3f2b8c1e-aaaa-4bbb-8ccc-123456789abc")).toBe("3f2b8c1e-aaaa-4bbb-8ccc-123456789abc");
    expect(parseIdempotencyKey("order_2024:retry.1")).toBe("order_2024:retry.1");
  });

  it("rechaza ausente, corta, larga, con caracteres raros o repetida", () => {
    const code = (value: string | string[] | undefined) => {
      try {
        parseIdempotencyKey(value);
        return "ok";
      } catch (error) {
        return error instanceof AppError ? `${error.status}:${error.code}` : "otro";
      }
    };
    expect(code(undefined)).toBe("400:idempotency_key_required");
    expect(code("corta")).toBe("400:idempotency_key_invalid");
    expect(code("x".repeat(129))).toBe("400:idempotency_key_invalid");
    expect(code("clave con espacios")).toBe("400:idempotency_key_invalid");
    expect(code("clave\r\ninyectada")).toBe("400:idempotency_key_invalid");
    expect(code(["clave-uno-123", "clave-dos-123"])).toBe("400:idempotency_key_invalid");
  });
});

describe("clasificación de errores de PostgreSQL", () => {
  it("reconoce el CHECK de saldo como saldo insuficiente", () => {
    expect(isOverdraft({ code: "23514", constraint: "accounts_balance_non_negative" })).toBe(true);
    expect(isOverdraft({ code: "23514", constraint: "otra" })).toBe(false);
    expect(isOverdraft({ code: "23505", constraint: "accounts_balance_non_negative" })).toBe(false);
    expect(isOverdraft(new Error("x"))).toBe(false);
  });

  it("solo reintenta deadlocks, fallos de serialización y colisión de idempotencia", () => {
    expect(isRetryableTxError({ code: "40P01" })).toBe(true);
    expect(isRetryableTxError({ code: "40001" })).toBe(true);
    expect(isRetryableTxError({ code: "23505", constraint: "idempotency_keys_pkey" })).toBe(true);
    expect(isRetryableTxError({ code: "23505", constraint: "cards_token_key" })).toBe(false);
    expect(isRetryableTxError({ code: "23514", constraint: "accounts_balance_non_negative" })).toBe(false);
  });
});
