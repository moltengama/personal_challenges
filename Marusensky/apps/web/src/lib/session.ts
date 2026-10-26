import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { SESSION_COOKIE } from "@marusensky/shared";
import { randomToken } from "./crypto";
import { redis } from "./redis";
import {
  SESSION_TTL_SECONDS,
  isValidSessionId,
  parseSessionIdFromCookieHeader,
} from "./session-cookie";

export interface Session {
  id: string;
  userId: string;
  username: string;
  email: string;
  csrfToken: string;
}

// Datos guardados en Redis (sin el id, que es la propia clave).
const storedSessionSchema = z.object({
  userId: z.string().uuid(),
  username: z.string().min(1),
  email: z.string().min(1),
  csrfToken: z.string().min(16),
  createdAt: z.string(),
});

const sessionKey = (id: string) => `sess:${id}`;
const userIndexKey = (userId: string) => `usersess:${userId}`;

export interface SessionUser {
  id: string;
  username: string;
  email: string;
}

/** Crea una sesión nueva (id y token CSRF aleatorios) y la indexa por usuario. */
export async function createSession(user: SessionUser): Promise<Session> {
  const id = randomToken(32);
  const csrfToken = randomToken(32);
  const stored = {
    userId: user.id,
    username: user.username,
    email: user.email,
    csrfToken,
    createdAt: new Date().toISOString(),
  };

  const results = await redis
    .multi()
    .set(sessionKey(id), JSON.stringify(stored), "EX", SESSION_TTL_SECONDS)
    .sadd(userIndexKey(user.id), id)
    .expire(userIndexKey(user.id), SESSION_TTL_SECONDS)
    .exec();
  if (!results || results.some(([error]) => error)) {
    throw new Error("No se pudo guardar la sesión");
  }
  return { id, userId: user.id, username: user.username, email: user.email, csrfToken };
}

export async function getSessionById(id: string | null | undefined): Promise<Session | null> {
  if (!isValidSessionId(id)) return null;
  const raw = await redis.get(sessionKey(id));
  if (!raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = storedSessionSchema.safeParse(data);
  if (!parsed.success) return null;
  const { userId, username, email, csrfToken } = parsed.data;
  return { id, userId, username, email, csrfToken };
}

/** Sesión a partir de la cabecera Cookie de una petición (manejadores de ruta). */
export async function getSessionFromRequest(req: Request): Promise<Session | null> {
  return getSessionById(parseSessionIdFromCookieHeader(req.headers.get("cookie")));
}

/** Lee la cookie de sesión del contexto de la petición actual (páginas y layouts). */
export const getSession = cache(async (): Promise<Session | null> => {
  const jar = await cookies();
  return getSessionById(jar.get(SESSION_COOKIE)?.value);
});

/** Para páginas públicas (portada, login): si Redis falla, se trata al visitante como anónimo. */
export async function getOptionalSession(): Promise<Session | null> {
  try {
    return await getSession();
  } catch {
    return null;
  }
}

/** Para páginas: redirige a /login si no hay sesión válida. */
export async function requireSession(): Promise<Session> {
  const session = await getSession();
  if (!session) redirect("/login");
  return session;
}

/** Destruye una sesión concreta y la quita del índice del usuario. */
export async function destroySession(id: string): Promise<void> {
  if (!isValidSessionId(id)) return;
  const existing = await getSessionById(id);
  const multi = redis.multi().del(sessionKey(id));
  if (existing) multi.srem(userIndexKey(existing.userId), id);
  await multi.exec();
}

// Borra de forma atómica todas las sesiones del índice del usuario y el propio índice.
const DESTROY_ALL_SCRIPT = `
local ids = redis.call('SMEMBERS', KEYS[1])
for _, id in ipairs(ids) do
  redis.call('DEL', ARGV[1] .. id)
end
redis.call('DEL', KEYS[1])
return #ids
`;

/** Invalida todas las sesiones de un usuario (cambio de contraseña, etc.). */
export async function destroyAllUserSessions(userId: string): Promise<number> {
  const count = await redis.eval(DESTROY_ALL_SCRIPT, 1, userIndexKey(userId), "sess:");
  return typeof count === "number" ? count : 0;
}
