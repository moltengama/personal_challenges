import { OTP_LENGTH } from "@marusensky/shared";
import { describe, expect, it } from "vitest";
import {
  generateMailboxPassword,
  generateOtp,
  hashOtp,
  hmacSha256Hex,
  randomToken,
  safeEqual,
  sha256Hex,
  verifyOtp,
} from "./crypto";

const SECRET = "s".repeat(40);
const CHALLENGE = "3f2b8a6e-9c1d-4a57-8f0e-2d6b7c1a9e44";

describe("randomToken", () => {
  it("genera 43 caracteres base64url para 32 bytes", () => {
    const token = randomToken(32);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("no repite valores", () => {
    const seen = new Set(Array.from({ length: 200 }, () => randomToken()));
    expect(seen.size).toBe(200);
  });
});

describe("sha256Hex y hmacSha256Hex", () => {
  it("coincide con el vector conocido de SHA-256", () => {
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("coincide con el caso 2 de RFC 4231", () => {
    expect(hmacSha256Hex("Jefe", "what do ya want for nothing?")).toBe(
      "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
    );
  });
});

describe("safeEqual", () => {
  it("compara igualdad y desigualdad", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
  });

  it("no lanza con longitudes distintas ni vacías", () => {
    expect(safeEqual("abc", "abcd")).toBe(false);
    expect(safeEqual("", "")).toBe(true);
    expect(safeEqual("", "a")).toBe(false);
  });
});

describe("generateOtp", () => {
  it("tiene OTP_LENGTH (4) dígitos, con ceros a la izquierda", () => {
    expect(OTP_LENGTH).toBe(4);
    for (let i = 0; i < 2000; i++) {
      expect(generateOtp()).toMatch(new RegExp(`^\\d{${OTP_LENGTH}}$`));
    }
    expect(generateOtp(6)).toMatch(/^\d{6}$/);
  });

  it("cubre el rango completo con valores distintos", () => {
    const values = new Set(Array.from({ length: 500 }, () => generateOtp()));
    expect(values.size).toBeGreaterThan(300);
  });
});

describe("hashOtp y verifyOtp", () => {
  it("es determinista", () => {
    expect(hashOtp(SECRET, CHALLENGE, "0420")).toBe(hashOtp(SECRET, CHALLENGE, "0420"));
    expect(hashOtp(SECRET, CHALLENGE, "0420")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("depende del código, del desafío y del secreto", () => {
    const base = hashOtp(SECRET, CHALLENGE, "1234");
    expect(hashOtp(SECRET, CHALLENGE, "1235")).not.toBe(base);
    expect(hashOtp(SECRET, "00000000-0000-4000-8000-000000000000", "1234")).not.toBe(base);
    expect(hashOtp("t".repeat(40), CHALLENGE, "1234")).not.toBe(base);
  });

  it("no contiene el código en claro", () => {
    expect(hashOtp(SECRET, CHALLENGE, "1234")).not.toContain("1234");
  });

  it("acepta el código correcto y rechaza el resto", () => {
    const stored = hashOtp(SECRET, CHALLENGE, "7391");
    expect(verifyOtp(SECRET, CHALLENGE, "7391", stored)).toBe(true);
    expect(verifyOtp(SECRET, CHALLENGE, "7392", stored)).toBe(false);
    expect(verifyOtp(SECRET, "00000000-0000-4000-8000-000000000000", "7391", stored)).toBe(false);
    expect(verifyOtp("t".repeat(40), CHALLENGE, "7391", stored)).toBe(false);
  });

  it("rechaza un hash almacenado corrupto o vacío", () => {
    expect(verifyOtp(SECRET, CHALLENGE, "7391", "")).toBe(false);
    expect(verifyOtp(SECRET, CHALLENGE, "7391", "no-es-un-hash")).toBe(false);
  });
});

describe("generateMailboxPassword", () => {
  it("tiene al menos 16 caracteres y solo usa el alfabeto sin ambigüedades", () => {
    const password = generateMailboxPassword();
    expect(password.length).toBeGreaterThanOrEqual(16);
    expect(password).toMatch(/^[A-HJ-NP-Za-km-z2-9]+$/);
  });

  it("rechaza longitudes inseguras", () => {
    expect(() => generateMailboxPassword(8)).toThrow();
  });

  it("no repite contraseñas", () => {
    const seen = new Set(Array.from({ length: 100 }, () => generateMailboxPassword()));
    expect(seen.size).toBe(100);
  });
});
