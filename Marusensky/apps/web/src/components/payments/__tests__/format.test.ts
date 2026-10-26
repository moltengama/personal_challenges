import { describe, expect, it } from "vitest";
import {
  betStatusLabel,
  brandLabel,
  errorMessage,
  formatCarrats,
  formatDateTime,
  formatDelta,
  formatExpiry,
  formatOdds,
  formatPanInput,
  GENERIC_ERROR,
  isCardExpired,
  isUuid,
  keepKeyAfter,
  ledgerReasonLabel,
  maskedCard,
  newIdempotencyKey,
  nextAttempt,
  normalizeYear,
  panDigits,
  parseAmount,
  parseIdempotencyHeader,
  potentialPayout,
} from "../format";
import { TOPUP_MAX, TOPUP_MIN, betBodySchema, topupSchema, validateBet, validateCard, validateTopup } from "../validation";

const RACE = "33333333-3333-4333-8333-333333333333";
const HORSE = "44444444-4444-4444-8444-444444444444";

describe("potentialPayout", () => {
  it("calcula floor(importe * cuota / 100)", () => {
    expect(potentialPayout(100, 250)).toBe(250);
    expect(potentialPayout(10, 175)).toBe(17);
    expect(potentialPayout(33, 333)).toBe(109);
    expect(potentialPayout(50_000, 10_000)).toBe(5_000_000);
  });

  it("devuelve 0 con entradas inválidas", () => {
    expect(potentialPayout(0, 250)).toBe(0);
    expect(potentialPayout(-5, 250)).toBe(0);
    expect(potentialPayout(10.5, 250)).toBe(0);
    expect(potentialPayout(100, 0)).toBe(0);
    expect(potentialPayout(Number.NaN, 250)).toBe(0);
    expect(potentialPayout(Number.MAX_SAFE_INTEGER, 250)).toBe(0);
  });
});

describe("formato", () => {
  it("agrupa miles con punto y respeta el signo", () => {
    expect(formatCarrats(0)).toBe("0");
    expect(formatCarrats(999)).toBe("999");
    expect(formatCarrats(1000)).toBe("1.000");
    expect(formatCarrats(1234567)).toBe("1.234.567");
    expect(formatCarrats(-2500)).toBe("-2.500");
    expect(formatDelta(500)).toBe("+500");
    expect(formatDelta(-1500)).toBe("-1.500");
  });

  it("formatea cuotas", () => {
    expect(formatOdds(250)).toBe("x2.50");
    expect(formatOdds(105)).toBe("x1.05");
  });

  it("enmascara tarjetas mostrando solo los últimos 4 dígitos", () => {
    expect(maskedCard("1234")).toBe("•••• 1234");
    expect(maskedCard("12")).toBe("•••• ••••");
    expect(maskedCard("4242424242424242")).toBe("•••• ••••");
    expect(maskedCard("12a4")).toBe("•••• ••••");
  });

  it("formatea caducidad y marca", () => {
    expect(formatExpiry(3, 2029)).toBe("03/29");
    expect(formatExpiry(12, 2030)).toBe("12/30");
    expect(brandLabel("visa")).toBe("Visa");
    expect(brandLabel("")).toBe("Tarjeta");
  });

  it("formatea fechas en UTC y tolera valores inválidos", () => {
    expect(formatDateTime("2026-03-05T14:07:00Z")).toMatch(/2026.*14:07 UTC$/);
    expect(formatDateTime("no-es-fecha")).toBe("—");
    expect(formatDateTime(null)).toBe("—");
  });

  it("etiquetas de estado, movimientos y errores", () => {
    expect(betStatusLabel("open")).toBe("Abierta");
    expect(betStatusLabel("won")).toBe("Ganada");
    expect(betStatusLabel("lost")).toBe("Perdida");
    expect(ledgerReasonLabel("signup_grant")).toBe("Bono de bienvenida");
    expect(ledgerReasonLabel("algo_nuevo")).toBe("Algo nuevo");
    expect(ledgerReasonLabel("<b>x</b>")).toBe("Movimiento");
    expect(errorMessage("insufficient_funds")).toMatch(/saldo/i);
    expect(errorMessage("codigo_desconocido")).toMatch(/error/i);
    expect(errorMessage(undefined)).toMatch(/error/i);
  });
});

describe("entrada de tarjeta", () => {
  it("agrupa el número y limita a 19 dígitos", () => {
    expect(formatPanInput("4242424242424242")).toBe("4242 4242 4242 4242");
    expect(formatPanInput("4242-4242 abc 42")).toBe("4242 4242 42");
    expect(formatPanInput("1".repeat(30))).toBe("1111 1111 1111 1111 111");
    expect(panDigits("4242 4242-4242 4242")).toBe("4242424242424242");
  });

  it("detecta tarjetas caducadas por mes completo", () => {
    const now = new Date(Date.UTC(2026, 9, 24)); // octubre de 2026
    expect(isCardExpired(10, 2026, now)).toBe(false);
    expect(isCardExpired(9, 2026, now)).toBe(true);
    expect(isCardExpired(1, 2027, now)).toBe(false);
    expect(isCardExpired(12, 2025, now)).toBe(true);
  });

  it("normaliza años y importes", () => {
    expect(normalizeYear("2030")).toBe(2030);
    expect(normalizeYear("30")).toBe(2030);
    expect(normalizeYear("203")).toBeNull();
    expect(normalizeYear("abcd")).toBeNull();
    expect(parseAmount(" 150 ")).toBe(150);
    expect(parseAmount("0")).toBeNull();
    expect(parseAmount("-5")).toBeNull();
    expect(parseAmount("1.5")).toBeNull();
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("1234567890")).toBeNull();
  });
});

describe("mensajes de error de la API", () => {
  // Códigos que devuelven realmente la API web (lib/api.ts, csrf.ts) y payments (pasan por toHttpError).
  const SERVER_CODES = [
    "rate_limited",
    "csrf_invalid",
    "origin_invalid",
    "unauthorized",
    "invalid_request",
    "idempotency_key_required",
    "idempotency_key_invalid",
    "idempotency_conflict",
    "insufficient_funds",
    "card_declined",
    "card_duplicate",
    "card_expired",
    "card_not_found",
    "card_limit_reached",
    "balance_limit_exceeded",
    "wallet_not_found",
    "race_not_found",
    "race_closed",
    "race_settled",
    "payments_timeout",
    "payments_unavailable",
  ];

  it("todos los códigos que puede devolver el servidor tienen un mensaje propio, no el genérico", () => {
    for (const code of SERVER_CODES) {
      expect(errorMessage(code), code).not.toBe(GENERIC_ERROR);
    }
  });

  it("un código desconocido o no textual usa el mensaje genérico", () => {
    expect(errorMessage("algo_raro")).toBe(GENERIC_ERROR);
    expect(errorMessage(42)).toBe(GENERIC_ERROR);
    expect(errorMessage(null)).toBe(GENERIC_ERROR);
  });
});

describe("cabecera Idempotency-Key", () => {
  it("distingue la ausente de la mal formada", () => {
    expect(parseIdempotencyHeader(null)).toEqual({ ok: false, code: "idempotency_key_required" });
    expect(parseIdempotencyHeader("")).toEqual({ ok: false, code: "idempotency_key_required" });
    expect(parseIdempotencyHeader("no-es-un-uuid")).toEqual({ ok: false, code: "idempotency_key_invalid" });
    expect(parseIdempotencyHeader(`${RACE}-extra`)).toEqual({ ok: false, code: "idempotency_key_invalid" });
  });

  it("acepta un UUID", () => {
    expect(parseIdempotencyHeader(RACE)).toEqual({ ok: true, key: RACE });
  });
});

describe("claves de idempotencia", () => {
  it("genera UUID v4 distintos", () => {
    const a = newIdempotencyKey();
    const b = newIdempotencyKey();
    expect(isUuid(a)).toBe(true);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
  });

  it("reutiliza la clave solo si se repite la misma operación", () => {
    let n = 0;
    const make = () => `k${++n}`;
    const first = nextAttempt(null, "a:1", make);
    expect(nextAttempt(first, "a:1", make)).toBe(first);
    const second = nextAttempt(first, "a:2", make);
    expect(second.key).toBe("k2");
    expect(second.fingerprint).toBe("a:2");
  });

  it("conserva la clave solo ante resultados inciertos", () => {
    expect(keepKeyAfter(null)).toBe(true);
    expect(keepKeyAfter(502)).toBe(true);
    expect(keepKeyAfter(201)).toBe(false);
    expect(keepKeyAfter(402)).toBe(false);
    expect(keepKeyAfter(409)).toBe(false);
  });
});

describe("validateBet", () => {
  it("acepta apuestas dentro de los límites", () => {
    const result = validateBet({ raceId: RACE, horseId: HORSE, amountText: "100" });
    expect(result).toEqual({ ok: true, data: { raceId: RACE, horseId: HORSE, amount: 100 } });
  });

  it("rechaza importes fuera de límites con mensajes en español", () => {
    const low = validateBet({ raceId: RACE, horseId: HORSE, amountText: "5" });
    expect(low.ok).toBe(false);
    if (!low.ok) expect(low.message).toMatch(/mínima/);
    const high = validateBet({ raceId: RACE, horseId: HORSE, amountText: "50001" });
    expect(high.ok).toBe(false);
    if (!high.ok) expect(high.message).toMatch(/máxima/);
    expect(validateBet({ raceId: RACE, horseId: HORSE, amountText: "abc" }).ok).toBe(false);
    expect(validateBet({ raceId: "no-uuid", horseId: HORSE, amountText: "100" }).ok).toBe(false);
  });

  it("el cuerpo de la API no admite cuota ni usuario", () => {
    expect(betBodySchema.safeParse({ raceId: RACE, horseId: HORSE, amount: 100 }).success).toBe(true);
    expect(betBodySchema.safeParse({ raceId: RACE, horseId: HORSE, amount: 100, oddsX100: 99999 }).success).toBe(false);
    expect(betBodySchema.safeParse({ raceId: RACE, horseId: HORSE, amount: 100, userId: RACE }).success).toBe(false);
  });
});

describe("validateTopup", () => {
  it("aplica los límites de recarga", () => {
    expect(validateTopup({ cardId: RACE, amountText: String(TOPUP_MIN) }).ok).toBe(true);
    expect(validateTopup({ cardId: RACE, amountText: String(TOPUP_MIN - 1) }).ok).toBe(false);
    expect(validateTopup({ cardId: RACE, amountText: String(TOPUP_MAX + 1) }).ok).toBe(false);
    expect(validateTopup({ cardId: "x", amountText: "500" }).ok).toBe(false);
    expect(topupSchema.safeParse({ cardId: RACE, amount: 500, userId: "x" }).success).toBe(false);
  });
});

describe("validateCard", () => {
  const now = new Date(Date.UTC(2026, 9, 24));
  const valid = { holder: "Oguri Cap", number: "4242 4242 4242 4242", month: "12", year: "2030" };

  it("acepta una tarjeta válida y entrega el PAN sin espacios", () => {
    const result = validateCard(valid, now);
    expect(result).toEqual({
      ok: true,
      data: { holder: "Oguri Cap", pan: "4242424242424242", expMonth: 12, expYear: 2030 },
    });
  });

  it("rechaza Luhn inválido, caducidad y campos vacíos", () => {
    const luhn = validateCard({ ...valid, number: "4242 4242 4242 4241" }, now);
    expect(luhn.ok).toBe(false);
    if (!luhn.ok) expect(luhn.message).toMatch(/no es válido/);
    expect(validateCard({ ...valid, month: "13" }, now).ok).toBe(false);
    expect(validateCard({ ...valid, month: "" }, now).ok).toBe(false);
    expect(validateCard({ ...valid, year: "2025" }, now).ok).toBe(false);
    expect(validateCard({ ...valid, month: "9", year: "2026" }, now).ok).toBe(false);
    expect(validateCard({ ...valid, holder: " " }, now).ok).toBe(false);
    expect(validateCard({ ...valid, number: "1234" }, now).ok).toBe(false);
  });

  it("no incluye el número en los mensajes de error", () => {
    const result = validateCard({ ...valid, number: "4242 4242 4242 4241" }, now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).not.toContain("4242");
  });
});
