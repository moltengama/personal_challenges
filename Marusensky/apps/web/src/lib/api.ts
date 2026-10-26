import type { ZodType, ZodTypeDef } from "zod";
import { CSRF_HEADER } from "@marusensky/shared";
import { checkCsrf } from "./csrf";
import { getEnv } from "./env";
import { checkRateLimits, clientIpFromHeaders, type RateLimitRule } from "./ratelimit";
import { getSessionFromRequest, type Session } from "./session";

/** Tamaño máximo aceptado para cuerpos JSON. */
const MAX_BODY_BYTES = 64 * 1024;

const BASE_HEADERS = { "cache-control": "no-store" } as const;

/** Respuesta JSON de error: `{ error: "<codigo>" }`, sin detalles internos. */
export function jsonError(status: number, code: string, headers?: Record<string, string>): Response {
  return Response.json({ error: code }, { status, headers: { ...BASE_HEADERS, ...headers } });
}

/** Respuesta JSON correcta (sin caché). Acepta cabeceras extra, p. ej. Set-Cookie. */
export function jsonOk(data: unknown, status = 200, headers?: HeadersInit): Response {
  const merged = new Headers(BASE_HEADERS);
  if (headers) new Headers(headers).forEach((value, key) => merged.append(key, value));
  return Response.json(data, { status, headers: merged });
}

async function readBodyLimited(req: Request, maxBytes: number): Promise<string | null> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!req.body) return "";

  const reader = req.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let received = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > maxBytes) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } catch {
    return null;
  }
  return text;
}

/**
 * Lee y valida un cuerpo JSON con Zod. Devuelve null si el tipo de contenido no es
 * JSON, el cuerpo es demasiado grande, no es JSON válido o no cumple el esquema.
 */
export async function readJson<T>(req: Request, schema: ZodType<T, ZodTypeDef, unknown>): Promise<T | null> {
  const contentType = req.headers.get("content-type") ?? "";
  if (!/^application\/json(\s*;|$)/i.test(contentType)) return null;
  const text = await readBodyLimited(req, MAX_BODY_BYTES);
  if (text === null || text.length === 0) return null;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = schema.safeParse(data);
  return parsed.success ? parsed.data : null;
}

function logError(scope: string, error: unknown): void {
  // Solo el mensaje: nunca cuerpos de petición, cabeceras ni secretos.
  console.error(`[${scope}]`, error instanceof Error ? error.message : "error desconocido");
}

/**
 * Envuelve un manejador público: captura excepciones y responde con un 500 genérico.
 * Los ids de ruta (`params`) se resuelven y se pasan como segundo argumento.
 */
export function route<P = Record<string, string | string[]>>(
  handler: (req: Request, ctx: { params: P }) => Promise<Response>,
): (req: Request, ctx: { params: Promise<P> }) => Promise<Response> {
  return async (req, ctx) => {
    try {
      const params = (ctx?.params ? await ctx.params : {}) as P;
      return await handler(req, { params });
    } catch (error) {
      logError("api", error);
      return jsonError(500, "internal_error");
    }
  };
}

/**
 * Exige sesión válida. En métodos que modifican estado exige además Origin === APP_ORIGIN
 * y la cabecera x-csrf-token igual al token CSRF de la sesión.
 */
export function withSession(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handler: (req: Request, ctx: { session: Session; params: any }) => Promise<Response>,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): (req: Request, ctx: { params: Promise<any> }) => Promise<Response> {
  return async (req, ctx) => {
    try {
      const session = await getSessionFromRequest(req);
      if (!session) return jsonError(401, "unauthorized");

      const failure = checkCsrf(req, session.csrfToken, getEnv().APP_ORIGIN, CSRF_HEADER);
      if (failure) return jsonError(403, failure);

      const params = ctx?.params ? await ctx.params : {};
      return await handler(req, { session, params });
    } catch (error) {
      logError("api", error);
      return jsonError(500, "internal_error");
    }
  };
}

/** Rutas sin sesión que modifican estado (login, registro...): Origin debe ser el de la app. */
export function requireSameOrigin(req: Request): Response | null {
  const origin = req.headers.get("origin");
  return origin !== null && origin === getEnv().APP_ORIGIN ? null : jsonError(403, "origin_invalid");
}

export function getClientIp(req: Request): string {
  return clientIpFromHeaders(req.headers, getEnv().TRUST_PROXY_HOPS);
}

/** Aplica reglas de límite de ritmo; devuelve un 429 listo para responder o null si se permite. */
export async function enforceRateLimit(rules: RateLimitRule[]): Promise<Response | null> {
  const result = await checkRateLimits(rules);
  if (result.allowed) return null;
  return jsonError(429, "rate_limited", { "retry-after": String(result.retryAfterSeconds) });
}
