import { createHmac, randomBytes } from "node:crypto";
import { DECLINED_LAST4 } from "./limits.js";

export type CardBrand = "visa" | "mastercard" | "amex" | "jcb" | "other";

/** Marca a partir del IIN y la longitud del PAN (ya normalizado, solo dígitos). */
export function detectBrand(pan: string): CardBrand {
  const len = pan.length;
  const p2 = Number(pan.slice(0, 2));
  const p4 = Number(pan.slice(0, 4));
  if (pan.startsWith("4") && (len === 13 || len === 16 || len === 19)) return "visa";
  if (len === 16 && ((p2 >= 51 && p2 <= 55) || (p4 >= 2221 && p4 <= 2720))) return "mastercard";
  if (len === 15 && (p2 === 34 || p2 === 37)) return "amex";
  if (len >= 16 && len <= 19 && p4 >= 3528 && p4 <= 3589) return "jcb";
  return "other";
}

export function lastFour(pan: string): string {
  return pan.slice(-4);
}

/** Una tarjeta es válida hasta el último día del mes de caducidad (UTC). */
export function isExpired(expMonth: number, expYear: number, now: Date = new Date()): boolean {
  const current = now.getUTCFullYear() * 12 + now.getUTCMonth(); // getUTCMonth: 0-11
  const expiry = expYear * 12 + (expMonth - 1);
  return expiry < current;
}

export interface CardVault {
  /** HMAC-SHA256(CARD_VAULT_KEY, pan) en hexadecimal: sirve para detectar duplicados sin guardar el PAN. */
  fingerprint(pan: string): string;
  /** Token opaco que representa la tarjeta ante el "procesador" simulado. */
  newToken(): string;
}

export function createCardVault(keyHex: string): CardVault {
  if (!/^[0-9a-f]{64}$/i.test(keyHex)) throw new Error("CARD_VAULT_KEY inválida");
  const key = Buffer.from(keyHex, "hex");
  return {
    fingerprint: (pan) => createHmac("sha256", key).update(pan).digest("hex"),
    newToken: () => `tok_${randomBytes(24).toString("base64url")}`,
  };
}

export interface StoredCard {
  token: string;
  last4: string;
  expMonth: number;
  expYear: number;
}

export type AuthorizationResult = { approved: true } | { approved: false; reason: "declined" | "expired" };

/**
 * Autorización simulada del procesador: opera solo con lo que guarda el token (nunca con el PAN).
 * Rechaza las tarjetas caducadas y las terminadas en 0002.
 */
export function authorizeCard(card: StoredCard, now: Date = new Date()): AuthorizationResult {
  if (isExpired(card.expMonth, card.expYear, now)) return { approved: false, reason: "expired" };
  if (card.last4 === DECLINED_LAST4) return { approved: false, reason: "declined" };
  return { approved: true };
}
