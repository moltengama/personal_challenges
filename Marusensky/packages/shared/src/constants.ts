/** Moneda del casino. Todos los importes se manejan como enteros (sin decimales). */
export const CURRENCY = "carrats" as const;

/** 4 dígitos por requisito del producto; la seguridad descansa en el conteo atómico de intentos y en el presupuesto de fallos por usuario. */
export const OTP_LENGTH = 4;
export const OTP_TTL_SECONDS = 300;

export const MIN_BET = 10;
export const MAX_BET = 50_000;

export const SESSION_COOKIE = "marusensky_sid";
export const CSRF_HEADER = "x-csrf-token";
export const SERVICE_TOKEN_HEADER = "x-service-token";
