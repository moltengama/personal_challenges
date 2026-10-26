import type { Db } from "./db.js";
import { SQL } from "./queries.js";

export const MAX_LISTED_MESSAGES = 200;

export interface MailboxRow {
  id: string;
  address: string;
  password_hash: string;
}

export interface MessageSummary {
  id: string;
  subject: string;
  createdAt: string;
  read: boolean;
}

export interface MessageDetail {
  id: string;
  subject: string;
  body: string;
  createdAt: string;
}

/** Las direcciones se comparan siempre en minúsculas. */
export function normalizeAddress(address: string): string {
  return address.trim().toLowerCase();
}

function toIso(value: Date | string): string {
  return new Date(value).toISOString();
}

/** Devuelve el id del buzón creado o null si la dirección ya existía. */
export async function createMailbox(db: Db, address: string, passwordHash: string): Promise<string | null> {
  const result = await db.query(SQL.insertMailbox, [normalizeAddress(address), passwordHash]);
  return result.rowCount === 0 ? null : (result.rows[0].id as string);
}

/** Cambia la contraseña de un buzón existente. Devuelve su id o null si la dirección no existe. */
export async function rotateMailboxPassword(db: Db, address: string, passwordHash: string): Promise<string | null> {
  const result = await db.query(SQL.rotateMailboxPassword, [normalizeAddress(address), passwordHash]);
  return result.rowCount === 0 ? null : (result.rows[0].id as string);
}

export async function findMailboxByAddress(db: Db, address: string): Promise<MailboxRow | null> {
  const result = await db.query(SQL.findMailboxByAddress, [normalizeAddress(address)]);
  return (result.rows[0] as MailboxRow | undefined) ?? null;
}

/** Devuelve el id del mensaje o null si el buzón no existe. */
export async function deliverMessage(db: Db, to: string, subject: string, body: string): Promise<string | null> {
  const result = await db.query(SQL.deliverMessage, [normalizeAddress(to), subject, body]);
  return result.rowCount === 0 ? null : (result.rows[0].id as string);
}

export async function listMessages(db: Db, mailboxId: string): Promise<MessageSummary[]> {
  const result = await db.query(SQL.listMessages, [mailboxId, MAX_LISTED_MESSAGES]);
  return result.rows.map((row: { id: string; subject: string; created_at: Date | string; read: boolean }) => ({
    id: row.id,
    subject: row.subject,
    createdAt: toIso(row.created_at),
    read: row.read,
  }));
}

/** Lee un mensaje del buzón indicado y lo marca como leído; null si no existe o es de otro buzón. */
export async function readMessage(db: Db, mailboxId: string, messageId: string): Promise<MessageDetail | null> {
  const result = await db.query(SQL.readMessage, [messageId, mailboxId]);
  const row = result.rows[0] as { id: string; subject: string; body: string; created_at: Date | string } | undefined;
  return row ? { id: row.id, subject: row.subject, body: row.body, createdAt: toIso(row.created_at) } : null;
}
