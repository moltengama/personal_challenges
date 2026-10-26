import { createHmac } from "node:crypto";
import { luhnValid } from "@marusensky/shared";
import { describe, expect, it } from "vitest";
import { authorizeCard, createCardVault, detectBrand, isExpired, lastFour } from "./card-vault.js";

const KEY = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

describe("detectBrand", () => {
  it.each([
    ["4111111111111111", "visa"],
    ["4222222222222", "visa"],
    ["5555555555554444", "mastercard"],
    ["5105105105105100", "mastercard"],
    ["2223003122003222", "mastercard"],
    ["378282246310005", "amex"],
    ["340000000000009", "amex"],
    ["3530111333300000", "jcb"],
    ["6011111111111117", "other"],
    ["30569309025904", "other"],
  ])("%s -> %s", (pan, brand) => {
    expect(luhnValid(pan)).toBe(true);
    expect(detectBrand(pan)).toBe(brand);
  });

  it("exige longitud coherente con la marca", () => {
    expect(detectBrand("41111111111")).toBe("other"); // visa demasiado corta
    expect(detectBrand("5555555555554")).toBe("other"); // mastercard de 13
  });
});

describe("lastFour", () => {
  it("devuelve los últimos 4 dígitos", () => {
    expect(lastFour("4111111111111111")).toBe("1111");
    expect(lastFour("4000000000000002")).toBe("0002");
  });
});

describe("isExpired", () => {
  const now = new Date("2026-10-24T12:00:00Z");

  it("la tarjeta vale hasta el final del mes de caducidad", () => {
    expect(isExpired(9, 2026, now)).toBe(true);
    expect(isExpired(10, 2026, now)).toBe(false);
    expect(isExpired(11, 2026, now)).toBe(false);
    expect(isExpired(1, 2027, now)).toBe(false);
    expect(isExpired(12, 2025, now)).toBe(true);
  });

  it("cambia de mes exactamente a medianoche UTC", () => {
    expect(isExpired(10, 2026, new Date("2026-10-31T23:59:59Z"))).toBe(false);
    expect(isExpired(10, 2026, new Date("2026-11-01T00:00:00Z"))).toBe(true);
  });
});

describe("createCardVault", () => {
  const vault = createCardVault(KEY);

  it("la huella es HMAC-SHA256(clave, pan) en hexadecimal y no contiene el PAN", () => {
    const pan = "4111111111111111";
    const expected = createHmac("sha256", Buffer.from(KEY, "hex")).update(pan).digest("hex");
    expect(vault.fingerprint(pan)).toBe(expected);
    expect(vault.fingerprint(pan)).toMatch(/^[0-9a-f]{64}$/);
    expect(vault.fingerprint(pan)).not.toContain(pan);
  });

  it("la huella es determinista, distinta por PAN y dependiente de la clave", () => {
    expect(vault.fingerprint("4111111111111111")).toBe(vault.fingerprint("4111111111111111"));
    expect(vault.fingerprint("4111111111111111")).not.toBe(vault.fingerprint("5555555555554444"));
    const other = createCardVault("ff".repeat(32));
    expect(other.fingerprint("4111111111111111")).not.toBe(vault.fingerprint("4111111111111111"));
  });

  it("genera tokens opacos, aleatorios y con el formato tok_ + 24 bytes base64url", () => {
    const tokens = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const token = vault.newToken();
      expect(token).toMatch(/^tok_[A-Za-z0-9_-]{32}$/);
      tokens.add(token);
    }
    expect(tokens.size).toBe(500);
  });

  it("rechaza claves mal formadas", () => {
    expect(() => createCardVault("corta")).toThrow();
    expect(() => createCardVault("zz".repeat(32))).toThrow();
  });
});

describe("authorizeCard (autorización simulada)", () => {
  const now = new Date("2026-10-24T12:00:00Z");
  const card = { token: "tok_x", last4: "1111", expMonth: 12, expYear: 2030 };

  it("aprueba una tarjeta normal", () => {
    expect(authorizeCard(card, now)).toEqual({ approved: true });
  });

  it("rechaza las terminadas en 0002", () => {
    expect(authorizeCard({ ...card, last4: "0002" }, now)).toEqual({ approved: false, reason: "declined" });
    expect(luhnValid("4000000000000002")).toBe(true);
  });

  it("rechaza las caducadas", () => {
    expect(authorizeCard({ ...card, expMonth: 1, expYear: 2026 }, now)).toEqual({ approved: false, reason: "expired" });
  });
});
