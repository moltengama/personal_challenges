import { z } from "zod";
import { MAX_BET, MIN_BET, OTP_LENGTH } from "./constants.js";

export const usernameSchema = z
  .string()
  .trim()
  .min(3)
  .max(24)
  .regex(/^[a-zA-Z0-9_]+$/, "Solo letras, números y guion bajo");

export const passwordSchema = z.string().min(12).max(128);

export const emailSchema = z.string().trim().toLowerCase().email().max(120);

export const otpSchema = z
  .string()
  .regex(new RegExp(`^\\d{${OTP_LENGTH}}$`), `El código tiene ${OTP_LENGTH} dígitos`);

// El correo del jugador se asigna al registrarse: <username>@<MAIL_DOMAIN>.
export const registerSchema = z.object({
  username: usernameSchema,
  password: passwordSchema,
});

export const loginSchema = z.object({
  username: usernameSchema,
  password: z.string().min(1).max(128),
});

export const otpVerifySchema = z.object({
  challengeId: z.string().uuid(),
  code: otpSchema,
});

/** Luhn para números de tarjeta (solo se aceptan PAN de prueba). */
export function luhnValid(pan: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = pan.length - 1; i >= 0; i--) {
    let digit = Number(pan[i]);
    if (Number.isNaN(digit)) return false;
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

export const cardRegisterSchema = z.object({
  holder: z.string().trim().min(2).max(60),
  pan: z
    .string()
    .transform((value) => value.replace(/[\s-]/g, ""))
    .pipe(z.string().regex(/^\d{13,19}$/).refine(luhnValid, "Número de tarjeta inválido")),
  expMonth: z.number().int().min(1).max(12),
  expYear: z.number().int().min(2026).max(2046),
});

export const placeBetSchema = z.object({
  raceId: z.string().uuid(),
  horseId: z.string().uuid(),
  amount: z.number().int().min(MIN_BET).max(MAX_BET),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type OtpVerifyInput = z.infer<typeof otpVerifySchema>;
export type CardRegisterInput = z.infer<typeof cardRegisterSchema>;
export type PlaceBetInput = z.infer<typeof placeBetSchema>;
