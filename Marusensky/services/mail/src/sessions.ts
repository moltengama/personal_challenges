import { createHash, randomBytes } from "node:crypto";
import type { Db } from "./db.js";
import { SQL } from "./queries.js";

export const SESSION_COOKIE_NAME = "mail_sid";
export const SESSION_TTL_SECONDS = 8 * 60 * 60;

/** 32 bytes aleatorios en base64url ocupan exactamente 43 caracteres. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface MailSession {
  mailboxId: string;
  address: string;
}

export function generateSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

/** En base de datos solo se guarda el SHA-256 del token: una fuga de la tabla no permite suplantar sesiones. */
export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function isWellFormedToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN_PATTERN.test(value);
}

export async function createSession(db: Db, mailboxId: string, now: Date): Promise<string> {
  const token = generateSessionToken();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_SECONDS * 1000);
  await db.query(SQL.insertSession, [hashSessionToken(token), mailboxId, expiresAt]);
  return token;
}

export async function findSession(db: Db, token: unknown, now: Date): Promise<MailSession | null> {
  if (!isWellFormedToken(token)) return null;
  const result = await db.query(SQL.findSession, [hashSessionToken(token), now]);
  const row = result.rows[0] as { mailbox_id: string; address: string } | undefined;
  return row ? { mailboxId: row.mailbox_id, address: row.address } : null;
}

export async function destroySession(db: Db, token: unknown): Promise<void> {
  if (!isWellFormedToken(token)) return;
  await db.query(SQL.deleteSession, [hashSessionToken(token)]);
}

/** Elimina las sesiones caducadas y devuelve cuántas había. */
export async function purgeExpiredSessions(db: Db, now: Date): Promise<number> {
  const result = await db.query(SQL.purgeSessions, [now]);
  return result.rowCount ?? 0;
}
