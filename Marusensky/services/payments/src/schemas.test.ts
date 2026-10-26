import { MAX_BET, MIN_BET, cardRegisterSchema } from "@marusensky/shared";
import { describe, expect, it } from "vitest";
import { MAX_TOPUP, MIN_TOPUP } from "./limits.js";
import { betBody, settleBody, topupBody, uuidSchema } from "./schemas.js";

const U = "3f2b8c1e-aaaa-4bbb-8ccc-123456789abc";
const R = "11111111-2222-4333-8444-555555555555";
const H = "99999999-8888-4777-8666-555555555555";

const validBet = { userId: U, raceId: R, horseId: H, amount: 100, oddsX100: 250, closesAt: "2030-01-01T00:00:00.000Z" };

describe("uuidSchema", () => {
  it("acepta UUID y los normaliza a minúsculas", () => {
    expect(uuidSchema.parse(U.toUpperCase())).toBe(U);
  });

  it("rechaza formatos alternativos que PostgreSQL sí aceptaría", () => {
    expect(uuidSchema.safeParse(`{${U}}`).success).toBe(false);
    expect(uuidSchema.safeParse(U.replaceAll("-", "")).success).toBe(false);
    expect(uuidSchema.safeParse(`${U} `).success).toBe(false);
    expect(uuidSchema.safeParse("no-es-uuid").success).toBe(false);
    expect(uuidSchema.safeParse(123).success).toBe(false);
  });
});

describe("betBody", () => {
  it("acepta una apuesta válida y los límites exactos", () => {
    expect(betBody.safeParse(validBet).success).toBe(true);
    expect(betBody.safeParse({ ...validBet, amount: MIN_BET, oddsX100: 101 }).success).toBe(true);
    expect(betBody.safeParse({ ...validBet, amount: MAX_BET, oddsX100: 10_000 }).success).toBe(true);
  });

  it.each([
    ["importe bajo el mínimo", { amount: MIN_BET - 1 }],
    ["importe sobre el máximo", { amount: MAX_BET + 1 }],
    ["importe decimal", { amount: 100.5 }],
    ["importe string", { amount: "100" }],
    ["importe NaN", { amount: Number.NaN }],
    ["importe Infinity", { amount: Number.POSITIVE_INFINITY }],
    ["importe negativo", { amount: -100 }],
    ["importe no seguro", { amount: 2 ** 60 }],
    ["cuota 100", { oddsX100: 100 }],
    ["cuota 10001", { oddsX100: 10_001 }],
    ["cuota decimal", { oddsX100: 250.5 }],
    ["cuota string", { oddsX100: "250" }],
    ["userId inválido", { userId: "1" }],
    ["raceId ausente", { raceId: undefined }],
    ["horseId inválido", { horseId: "'; DROP TABLE bets;--" }],
  ])("rechaza %s", (_name, patch) => {
    expect(betBody.safeParse({ ...validBet, ...patch }).success).toBe(false);
  });

  it("closesAt es obligatorio, ISO 8601 con zona y se normaliza a UTC", () => {
    const { closesAt: _omit, ...withoutClose } = validBet;
    void _omit;
    expect(betBody.safeParse(withoutClose).success).toBe(false);
    for (const closesAt of ["mañana", "2030-01-01", "2030-01-01T00:00:00", 1893456000000, null, ""]) {
      expect(betBody.safeParse({ ...validBet, closesAt }).success).toBe(false);
    }
    const offset = betBody.parse({ ...validBet, closesAt: "2030-01-01T02:00:00+02:00" });
    expect(offset.closesAt).toBe("2030-01-01T00:00:00.000Z");
  });

  it("ignora campos desconocidos sin copiarlos al resultado", () => {
    const parsed = betBody.parse({ ...validBet, status: "won", payout: 999999 });
    expect(parsed).toEqual(validBet);
  });
});

describe("topupBody", () => {
  const valid = { userId: U, cardId: R, amount: 500 };

  it("acepta importes dentro del rango", () => {
    expect(topupBody.safeParse(valid).success).toBe(true);
    expect(topupBody.safeParse({ ...valid, amount: MIN_TOPUP }).success).toBe(true);
    expect(topupBody.safeParse({ ...valid, amount: MAX_TOPUP }).success).toBe(true);
  });

  it("rechaza importes fuera de rango o no enteros", () => {
    for (const amount of [0, -1, MIN_TOPUP - 1, MAX_TOPUP + 1, 10.5, Number.NaN, "500", null]) {
      expect(topupBody.safeParse({ ...valid, amount }).success).toBe(false);
    }
  });
});

describe("settleBody", () => {
  it("exige un UUID de caballo ganador", () => {
    expect(settleBody.safeParse({ winnerHorseId: H }).success).toBe(true);
    expect(settleBody.safeParse({ winnerHorseId: "x" }).success).toBe(false);
    expect(settleBody.safeParse({}).success).toBe(false);
  });
});

describe("cardRegisterSchema (compartido)", () => {
  const valid = { holder: "Special Week", pan: "4111 1111 1111 1111", expMonth: 12, expYear: 2030 };

  it("normaliza el PAN y acepta una tarjeta de prueba válida", () => {
    const parsed = cardRegisterSchema.parse(valid);
    expect(parsed.pan).toBe("4111111111111111");
  });

  it("rechaza Luhn inválido, caducidad fuera de rango y titular corto", () => {
    expect(cardRegisterSchema.safeParse({ ...valid, pan: "4111111111111112" }).success).toBe(false);
    expect(cardRegisterSchema.safeParse({ ...valid, expMonth: 13 }).success).toBe(false);
    expect(cardRegisterSchema.safeParse({ ...valid, expMonth: 1.5 }).success).toBe(false);
    expect(cardRegisterSchema.safeParse({ ...valid, holder: "A" }).success).toBe(false);
    expect(cardRegisterSchema.safeParse({ ...valid, pan: "abcd" }).success).toBe(false);
  });
});
