import { MAX_BET, MIN_BET } from "@marusensky/shared";
import { z } from "zod";
import { AppError } from "./errors.js";
import { MAX_ODDS_X100, MAX_TOPUP, MIN_ODDS_X100, MIN_TOPUP } from "./limits.js";

/** UUID en minúsculas; descarta cualquier otro formato (llaves, sin guiones, etc.). */
export const uuidSchema = z
  .string()
  .regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/)
  .transform((value) => value.toLowerCase());

/** Entero seguro dentro de un rango (rechaza decimales, NaN, Infinity y valores no exactos). */
function intInRange(min: number, max: number) {
  return z
    .number()
    .refine((value) => Number.isSafeInteger(value), "debe ser un entero seguro")
    .pipe(z.number().min(min).max(max));
}

export const walletCreateBody = z.object({ userId: uuidSchema });

export const userIdParams = z.object({ userId: uuidSchema });

export const userIdQuery = z.object({ userId: uuidSchema });

export const cardIdParams = z.object({ id: uuidSchema });

export const topupBody = z.object({
  userId: uuidSchema,
  cardId: uuidSchema,
  amount: intInRange(MIN_TOPUP, MAX_TOPUP),
});

/** Instante ISO 8601 con zona (p. ej. 2026-10-24T20:00:00.000Z), normalizado a UTC. */
const isoInstant = z
  .string()
  .datetime({ offset: true })
  .transform((value) => new Date(value).toISOString());

export const betBody = z.object({
  userId: uuidSchema,
  raceId: uuidSchema,
  horseId: uuidSchema,
  amount: intInRange(MIN_BET, MAX_BET),
  oddsX100: intInRange(MIN_ODDS_X100, MAX_ODDS_X100),
  /** Hora de salida de la carrera (la lee web de su base): payments es quien decide el corte de apuestas. */
  closesAt: isoInstant,
});

export const settleParams = z.object({ raceId: uuidSchema });

export const settleBody = z.object({ winnerHorseId: uuidSchema });

/** Valida y devuelve el dato; ante cualquier fallo solo se expone un código fijo (sin detalles ni valores). */
export function parseOrThrow<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, data: unknown, status = 400, code = "invalid_request"): T {
  const result = schema.safeParse(data);
  if (!result.success) throw new AppError(status, code);
  return result.data;
}
