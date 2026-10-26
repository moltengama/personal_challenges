// Validación compartida entre formularios cliente y rutas API.
import {
  MAX_BET,
  MIN_BET,
  cardRegisterSchema,
  luhnValid,
  placeBetSchema,
  type CardRegisterInput,
  type PlaceBetInput,
} from "@marusensky/shared";
import { z } from "zod";
import { isCardExpired, normalizeYear, panDigits, parseAmount } from "./format";

export const TOPUP_MIN = 100;
export const TOPUP_MAX = 100_000;

export const topupSchema = z
  .object({
    cardId: z.string().uuid(),
    amount: z.number().int().min(TOPUP_MIN).max(TOPUP_MAX),
  })
  .strict();

/** Cuerpo permitido en POST /api/bets: la cuota nunca viene del cliente. */
export const betBodySchema = placeBetSchema.strict();

export type Validation<T> = { ok: true; data: T } | { ok: false; message: string };

function fail(message: string): { ok: false; message: string } {
  return { ok: false, message };
}

export function validateBet(input: { raceId: string; horseId: string; amountText: string }): Validation<PlaceBetInput> {
  const amount = parseAmount(input.amountText);
  if (amount === null) return fail("Introduce un importe entero de carrats.");
  if (amount < MIN_BET) return fail(`La apuesta mínima es de ${MIN_BET} carrats.`);
  if (amount > MAX_BET) return fail(`La apuesta máxima es de ${MAX_BET} carrats.`);
  const parsed = placeBetSchema.safeParse({ raceId: input.raceId, horseId: input.horseId, amount });
  if (!parsed.success) return fail("Elige un participante válido.");
  return { ok: true, data: parsed.data };
}

export function validateTopup(input: { cardId: string; amountText: string }): Validation<{ cardId: string; amount: number }> {
  const amount = parseAmount(input.amountText);
  if (amount === null) return fail("Introduce un importe entero de carrats.");
  if (amount < TOPUP_MIN) return fail(`La recarga mínima es de ${TOPUP_MIN} carrats.`);
  if (amount > TOPUP_MAX) return fail(`La recarga máxima es de ${TOPUP_MAX} carrats.`);
  const parsed = topupSchema.safeParse({ cardId: input.cardId, amount });
  if (!parsed.success) return fail("Elige una tarjeta válida.");
  return { ok: true, data: parsed.data };
}

export interface CardFields {
  holder: string;
  number: string;
  month: string;
  year: string;
}

export function validateCard(fields: CardFields, now: Date = new Date()): Validation<CardRegisterInput> {
  const holder = fields.holder.trim();
  if (holder.length < 2) return fail("Indica el nombre que aparece en la tarjeta.");
  if (holder.length > 60) return fail("El nombre es demasiado largo.");

  const pan = panDigits(fields.number);
  if (!/^\d{13,19}$/.test(pan)) return fail("El número de tarjeta debe tener entre 13 y 19 dígitos.");
  if (!luhnValid(pan)) return fail("El número de tarjeta no es válido.");

  if (!/^\d{1,2}$/.test(fields.month.trim())) return fail("Indica el mes de caducidad (1-12).");
  const expMonth = Number(fields.month.trim());
  if (expMonth < 1 || expMonth > 12) return fail("Indica el mes de caducidad (1-12).");

  const expYear = normalizeYear(fields.year);
  if (expYear === null) return fail("Indica el año de caducidad (por ejemplo, 2028).");
  if (isCardExpired(expMonth, expYear, now)) return fail("La tarjeta está caducada.");

  const parsed = cardRegisterSchema.safeParse({ holder, pan, expMonth, expYear });
  if (!parsed.success) return fail("Revisa los datos de la tarjeta.");
  return { ok: true, data: parsed.data };
}
