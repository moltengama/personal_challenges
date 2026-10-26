import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { OTP_LENGTH } from "@marusensky/shared";

/** Token aleatorio opaco en base64url (por defecto 32 bytes = 43 caracteres). */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function hmacSha256Hex(key: string, data: string): string {
  return createHmac("sha256", key).update(data, "utf8").digest("hex");
}

/**
 * Comparación de cadenas en tiempo constante. Se comparan los resúmenes SHA-256 para
 * que la longitud de las entradas no se filtre ni haga lanzar a timingSafeEqual.
 */
export function safeEqual(a: string, b: string): boolean {
  const left = createHash("sha256").update(a, "utf8").digest();
  const right = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(left, right);
}

/** Código OTP numérico con ceros a la izquierda, generado con CSPRNG. */
export function generateOtp(length = OTP_LENGTH): string {
  return String(randomInt(0, 10 ** length)).padStart(length, "0");
}

/** HMAC del código ligado al identificador del desafío (el código nunca se guarda en claro). */
export function hashOtp(secret: string, challengeId: string, code: string): string {
  return hmacSha256Hex(secret, `otp:${challengeId}:${code}`);
}

export function verifyOtp(secret: string, challengeId: string, code: string, storedHash: string): boolean {
  return safeEqual(hashOtp(secret, challengeId, code), storedHash);
}

// Sin caracteres ambiguos (0/O, 1/l/I) para que la contraseña del buzón sea fácil de copiar.
const MAILBOX_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";

/** Contraseña aleatoria del buzón (20 caracteres, ~116 bits de entropía). */
export function generateMailboxPassword(length = 20): string {
  if (length < 16) throw new Error("La contraseña del buzón debe tener al menos 16 caracteres");
  let out = "";
  for (let i = 0; i < length; i++) {
    out += MAILBOX_ALPHABET[randomInt(0, MAILBOX_ALPHABET.length)];
  }
  return out;
}
