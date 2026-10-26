// Cliente del servicio interno `payments` (solo servidor).
// Nunca debe importarse desde componentes cliente: usa el token de servicio.
import { SERVICE_TOKEN_HEADER, type CardRegisterInput } from "@marusensky/shared";
import { z } from "zod";
import { env } from "@/lib/env";

export const PAYMENTS_TIMEOUT_MS = 5_000;

/** Error tipado del servicio de pagos. Solo contiene estado HTTP y un código seguro. */
export class PaymentsError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    // El mensaje es fijo y nunca incluye cuerpos de petición ni de respuesta.
    super(`payments_error:${status}:${code}`);
    this.name = "PaymentsError";
    this.status = status;
    this.code = code;
  }
}

// ---------- Esquemas de respuesta ----------

// Los enteros pueden llegar como número o como cadena numérica (bigint de PostgreSQL).
const intLike = z.union([
  z.number().int(),
  z
    .string()
    .regex(/^-?\d{1,15}$/)
    .transform(Number),
]);

const walletSummarySchema = z.object({ userId: z.string(), balance: intLike });

const ledgerEntrySchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  delta: intLike,
  reason: z.string(),
  ref: z.string().nullish().transform((value) => value ?? null),
  createdAt: z.string(),
});

const walletSchema = walletSummarySchema.extend({ entries: z.array(ledgerEntrySchema) });

const cardSchema = z.object({
  id: z.string(),
  brand: z.string(),
  last4: z.string().regex(/^\d{4}$/),
  expMonth: intLike,
  expYear: intLike,
  holder: z.string(),
  createdAt: z.string(),
});

const cardsSchema = z.object({ cards: z.array(cardSchema) });

const betSchema = z.object({
  id: z.string(),
  raceId: z.string(),
  horseId: z.string(),
  amount: intLike,
  oddsX100: intLike,
  status: z.enum(["open", "won", "lost"]),
  payout: intLike.nullish().transform((value) => value ?? 0),
  createdAt: z.string(),
  settledAt: z.string().nullish().transform((value) => value ?? null),
});

const betsSchema = z.object({ bets: z.array(betSchema) });

const placedBetSchema = z.object({
  id: z.string(),
  status: z.enum(["open", "won", "lost"]),
  amount: intLike,
  oddsX100: intLike,
  balance: intLike,
});

const balanceSchema = z.object({ balance: intLike });

export type WalletSummary = z.infer<typeof walletSummarySchema>;
export type LedgerEntry = z.infer<typeof ledgerEntrySchema>;
export type Wallet = z.infer<typeof walletSchema>;
export type Card = z.infer<typeof cardSchema>;
export type Bet = z.infer<typeof betSchema>;
export type PlacedBet = z.infer<typeof placedBetSchema>;

export interface PlaceBetRequest {
  userId: string;
  raceId: string;
  horseId: string;
  amount: number;
  oddsX100: number;
  /** ISO 8601: hora de salida de la carrera. Payments decide con ella el corte de apuestas. */
  closesAt: string;
}

// ---------- Núcleo HTTP ----------

const SAFE_CODE = /^[a-z][a-z0-9_]{0,63}$/;
const SAFE_IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,128}$/;

interface RequestOptions {
  method: "GET" | "POST" | "DELETE";
  path: string;
  query?: Record<string, string>;
  body?: unknown;
  idempotencyKey?: string;
}

function isTimeout(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("name" in error)) return false;
  return error.name === "TimeoutError" || error.name === "AbortError";
}

function buildUrl(path: string, query?: Record<string, string>): string {
  const base = env.PAYMENTS_URL.replace(/\/+$/, "");
  const url = new URL(`${base}${path}`);
  for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value);
  return url.toString();
}

async function readErrorCode(res: Response): Promise<string> {
  try {
    const data: unknown = await res.json();
    if (typeof data === "object" && data !== null && "error" in data) {
      const code = data.error;
      if (typeof code === "string" && SAFE_CODE.test(code)) return code;
    }
  } catch {
    // Cuerpo vacío o no JSON: se usa el código genérico.
  }
  return "unexpected_response";
}

async function send(options: RequestOptions): Promise<Response> {
  const headers: Record<string, string> = {
    [SERVICE_TOKEN_HEADER]: env.PAYMENTS_SERVICE_TOKEN,
    accept: "application/json",
  };
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.idempotencyKey !== undefined) {
    if (!SAFE_IDEMPOTENCY_KEY.test(options.idempotencyKey)) {
      throw new PaymentsError(400, "invalid_idempotency_key");
    }
    headers["idempotency-key"] = options.idempotencyKey;
  }

  let res: Response;
  try {
    res = await fetch(buildUrl(options.path, options.query), {
      method: options.method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(PAYMENTS_TIMEOUT_MS),
      cache: "no-store",
      redirect: "error",
    });
  } catch (error) {
    // No se reenvía el error original: podría arrastrar fragmentos de la petición.
    throw isTimeout(error)
      ? new PaymentsError(504, "payments_timeout")
      : new PaymentsError(502, "payments_unavailable");
  }

  if (!res.ok) throw new PaymentsError(res.status, await readErrorCode(res));
  return res;
}

async function request<T>(options: RequestOptions, schema: z.ZodType<T, z.ZodTypeDef, unknown>): Promise<T> {
  const res = await send(options);
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new PaymentsError(502, "invalid_response");
  }
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new PaymentsError(502, "invalid_response");
  return parsed.data;
}

function assertPositiveInt(value: number): void {
  if (!Number.isSafeInteger(value) || value <= 0) throw new PaymentsError(400, "invalid_amount");
}

const seg = encodeURIComponent;

// ---------- API pública ----------

export function ensureWallet(userId: string): Promise<WalletSummary> {
  return request({ method: "POST", path: "/v1/wallets", body: { userId } }, walletSummarySchema);
}

export function getWallet(userId: string): Promise<Wallet> {
  return request({ method: "GET", path: `/v1/wallets/${seg(userId)}` }, walletSchema);
}

export async function listCards(userId: string): Promise<Card[]> {
  const data = await request({ method: "GET", path: "/v1/cards", query: { userId } }, cardsSchema);
  return data.cards;
}

export function addCard(userId: string, input: CardRegisterInput): Promise<Card> {
  // Se copian los campos uno a uno: nada más sale hacia el servicio.
  const body = {
    userId,
    holder: input.holder,
    pan: input.pan,
    expMonth: input.expMonth,
    expYear: input.expYear,
  };
  return request({ method: "POST", path: "/v1/cards", body }, cardSchema);
}

export async function deleteCard(userId: string, cardId: string): Promise<void> {
  await send({ method: "DELETE", path: `/v1/cards/${seg(cardId)}`, query: { userId } });
}

export async function topup(
  userId: string,
  cardId: string,
  amount: number,
  idempotencyKey: string,
): Promise<{ balance: number }> {
  assertPositiveInt(amount);
  return request(
    { method: "POST", path: "/v1/topups", body: { userId, cardId, amount }, idempotencyKey },
    balanceSchema,
  );
}

export async function placeBet(input: PlaceBetRequest, idempotencyKey: string): Promise<PlacedBet> {
  assertPositiveInt(input.amount);
  assertPositiveInt(input.oddsX100);
  if (!Number.isFinite(Date.parse(input.closesAt))) throw new PaymentsError(400, "invalid_closes_at");
  const body = {
    userId: input.userId,
    raceId: input.raceId,
    horseId: input.horseId,
    amount: input.amount,
    oddsX100: input.oddsX100,
    closesAt: input.closesAt,
  };
  return request({ method: "POST", path: "/v1/bets", body, idempotencyKey }, placedBetSchema);
}

export async function listBets(userId: string): Promise<Bet[]> {
  const data = await request({ method: "GET", path: "/v1/bets", query: { userId } }, betsSchema);
  return data.bets;
}

/** Liquida las apuestas de una carrera (idempotente en el servicio de pagos). */
export async function settleRace(raceId: string, winnerHorseId: string): Promise<void> {
  await send({
    method: "POST",
    path: `/v1/races/${seg(raceId)}/settle`,
    body: { winnerHorseId },
  });
}

// ---------- Traducción a respuestas HTTP hacia el navegador ----------

/** Códigos de negocio del servicio que sí se pueden mostrar al jugador. */
const PASSTHROUGH_STATUS = new Set([400, 402, 404, 409, 422, 429]);

export function toHttpError(error: unknown): { status: number; code: string } {
  if (error instanceof PaymentsError) {
    if (PASSTHROUGH_STATUS.has(error.status)) return { status: error.status, code: error.code };
    // 401/403 indican un problema de configuración nuestro; 5xx, un fallo del servicio.
    if (error.status === 504) return { status: 504, code: "payments_timeout" };
    return { status: 502, code: "payments_unavailable" };
  }
  return { status: 500, code: "internal_error" };
}
