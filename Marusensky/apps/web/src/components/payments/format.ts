// Utilidades puras de presentación y cálculo para pagos. Sin dependencias de servidor:
// se usan tanto en componentes cliente como en páginas del servidor.

export interface CardView {
  id: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
  holder: string;
}

export interface EntryOption {
  horseId: string;
  name: string;
  oddsX100: number;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export type IdempotencyHeader =
  | { ok: true; key: string }
  | { ok: false; code: "idempotency_key_required" | "idempotency_key_invalid" };

/**
 * Cabecera `Idempotency-Key` de una operación de dinero: distingue la que falta (`required`) de la
 * mal formada (`invalid`, el mismo código que usa payments) para que el mensaje sea el correcto.
 */
export function parseIdempotencyHeader(value: string | null): IdempotencyHeader {
  if (value === null || value.trim() === "") return { ok: false, code: "idempotency_key_required" };
  return isUuid(value) ? { ok: true, key: value } : { ok: false, code: "idempotency_key_invalid" };
}

/** Pago potencial de una apuesta: floor(importe * cuota / 100). Aritmética entera. */
export function potentialPayout(amount: number, oddsX100: number): number {
  if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(oddsX100)) return 0;
  if (amount <= 0 || oddsX100 <= 0) return 0;
  const product = amount * oddsX100;
  if (!Number.isSafeInteger(product)) return 0;
  return (product - (product % 100)) / 100;
}

/** Agrupa miles con punto, igual en servidor y navegador (sin depender de ICU). */
export function formatCarrats(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const rounded = Math.trunc(value);
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return rounded < 0 ? `-${digits}` : digits;
}

/** Variación del libro mayor con signo explícito: +500 / -100. */
export function formatDelta(delta: number): string {
  if (delta > 0) return `+${formatCarrats(delta)}`;
  return formatCarrats(delta);
}

/** 250 -> "x2.50" */
export function formatOdds(oddsX100: number): string {
  return `x${(oddsX100 / 100).toFixed(2)}`;
}

/** Tarjeta enmascarada: solo se muestran los últimos 4 dígitos. */
export function maskedCard(last4: string): string {
  return /^\d{4}$/.test(last4) ? `•••• ${last4}` : "•••• ••••";
}

export function formatExpiry(expMonth: number, expYear: number): string {
  return `${String(expMonth).padStart(2, "0")}/${String(expYear % 100).padStart(2, "0")}`;
}

const BRAND_LABELS: Record<string, string> = {
  visa: "Visa",
  mastercard: "Mastercard",
  amex: "American Express",
  discover: "Discover",
  jcb: "JCB",
  diners: "Diners Club",
  unionpay: "UnionPay",
};

export function brandLabel(brand: string): string {
  const key = brand.trim().toLowerCase();
  return BRAND_LABELS[key] ?? (key === "" ? "Tarjeta" : brand.slice(0, 20));
}

/** Una tarjeta es válida hasta el final de su mes de caducidad (UTC). */
export function isCardExpired(expMonth: number, expYear: number, now: Date = new Date()): boolean {
  const current = now.getUTCFullYear() * 12 + now.getUTCMonth() + 1;
  return expYear * 12 + expMonth < current;
}

/** Solo dígitos, máximo 19, agrupados de 4 en 4 para la entrada del formulario. */
export function formatPanInput(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 19);
  return digits.replace(/(\d{4})(?=\d)/g, "$1 ");
}

export function panDigits(raw: string): string {
  return raw.replace(/[\s-]/g, "");
}

/** Acepta importes enteros positivos en texto; devuelve null si no son válidos. */
export function parseAmount(raw: string): number | null {
  const text = raw.trim();
  if (!/^\d{1,9}$/.test(text)) return null;
  const value = Number(text);
  return value > 0 ? value : null;
}

/** Año de caducidad en 2 o 4 cifras. */
export function normalizeYear(raw: string): number | null {
  const text = raw.trim();
  if (/^\d{4}$/.test(text)) return Number(text);
  if (/^\d{2}$/.test(text)) return 2000 + Number(text);
  return null;
}

// ---------- Claves de idempotencia ----------

export function newIdempotencyKey(): string {
  const c = globalThis.crypto;
  if (typeof c?.randomUUID === "function") return c.randomUUID();
  // randomUUID solo existe en contextos seguros; getRandomValues funciona siempre.
  const bytes = c.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export interface Attempt {
  fingerprint: string;
  key: string;
}

/**
 * Reutiliza la clave si se reintenta exactamente la misma operación (el resultado del
 * intento anterior es incierto); genera una nueva si cambian los datos.
 */
export function nextAttempt(
  previous: Attempt | null,
  fingerprint: string,
  makeKey: () => string = newIdempotencyKey,
): Attempt {
  if (previous && previous.fingerprint === fingerprint) return previous;
  return { fingerprint, key: makeKey() };
}

/** Solo se conserva la clave si el resultado es incierto (sin respuesta o error 5xx). */
export function keepKeyAfter(status: number | null): boolean {
  return status === null || status >= 500;
}

// ---------- Textos ----------

const ERROR_MESSAGES: Record<string, string> = {
  invalid_request: "Los datos enviados no son válidos.",
  idempotency_key_required: "No se pudo identificar la operación. Recarga la página.",
  idempotency_key_invalid: "No se pudo identificar la operación. Recarga la página.",
  idempotency_conflict: "Esa operación ya se envió con otros datos. Recarga la página e inténtalo de nuevo.",
  insufficient_funds: "No tienes saldo suficiente para esta apuesta.",
  card_declined: "La tarjeta fue rechazada. Prueba con otra.",
  card_duplicate: "Esa tarjeta ya está registrada.",
  duplicate_card: "Esa tarjeta ya está registrada.",
  invalid_card: "Los datos de la tarjeta no son válidos.",
  card_expired: "La tarjeta está caducada.",
  card_not_found: "No se encontró la tarjeta.",
  card_limit_reached: "Has alcanzado el número máximo de tarjetas registradas. Elimina alguna para añadir otra.",
  balance_limit_exceeded: "La recarga superaría el saldo máximo permitido en la cartera.",
  wallet_not_found: "No se encontró tu cartera. Cierra sesión y vuelve a entrar.",
  not_found: "No se encontró el recurso solicitado.",
  race_not_found: "La carrera o el participante no existe.",
  race_closed: "Las apuestas de esta carrera ya están cerradas.",
  race_settled: "Esta carrera ya se ha liquidado y no admite más apuestas.",
  rate_limited: "Demasiados intentos. Espera un momento e inténtalo de nuevo.",
  payments_timeout: "El servicio de pagos tardó demasiado. Inténtalo de nuevo.",
  payments_unavailable: "El servicio de pagos no está disponible ahora mismo.",
  unauthorized: "Tu sesión ha caducado. Vuelve a iniciar sesión.",
  csrf_invalid: "La sesión de seguridad no es válida. Recarga la página.",
  origin_invalid: "No se pudo verificar el origen de la petición. Recarga la página e inténtalo otra vez.",
};

export const GENERIC_ERROR = "Ha ocurrido un error. Inténtalo de nuevo.";

export function errorMessage(code: unknown): string {
  return typeof code === "string" ? (ERROR_MESSAGES[code] ?? GENERIC_ERROR) : GENERIC_ERROR;
}

const LEDGER_LABELS: Record<string, string> = {
  signup_grant: "Bono de bienvenida",
  topup: "Recarga con tarjeta",
  bet: "Apuesta",
  bet_stake: "Apuesta",
  bet_placed: "Apuesta",
  payout: "Premio de apuesta",
  bet_payout: "Premio de apuesta",
  bet_win: "Premio de apuesta",
  refund: "Reembolso",
};

export function ledgerReasonLabel(reason: string): string {
  const known = LEDGER_LABELS[reason];
  if (known) return known;
  if (!/^[a-z0-9_]{1,40}$/.test(reason)) return "Movimiento";
  const text = reason.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export type BetStatus = "open" | "won" | "lost";

export function betStatusLabel(status: BetStatus): string {
  if (status === "won") return "Ganada";
  if (status === "lost") return "Perdida";
  return "Abierta";
}

const dateFormat = new Intl.DateTimeFormat("es-ES", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "UTC",
});

export function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return `${dateFormat.format(date)} UTC`;
}
