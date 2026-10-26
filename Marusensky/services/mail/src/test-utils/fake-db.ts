import { randomUUID } from "node:crypto";
import type { Db, QueryResultLike } from "../db.js";
import { SQL } from "../queries.js";

export interface FakeMailbox {
  id: string;
  address: string;
  password_hash: string;
  created_at: Date;
}

export interface FakeMessage {
  id: string;
  mailbox_id: string;
  subject: string;
  body: string;
  created_at: Date;
  read_at: Date | null;
}

export interface FakeSession {
  token_hash: string;
  mailbox_id: string;
  expires_at: Date;
}

const BASE_TIME = Date.UTC(2026, 9, 24, 12, 0, 0);

/** Doble en memoria con exactamente las consultas que usa el servicio (reconocidas por identidad de cadena). */
export class FakeDb implements Db {
  readonly mailboxes: FakeMailbox[] = [];
  readonly messages: FakeMessage[] = [];
  readonly sessions: FakeSession[] = [];
  readonly statements: string[] = [];
  private tick = 0;

  async query(text: string, values: unknown[] = []): Promise<QueryResultLike> {
    this.statements.push(text);
    switch (text) {
      case SQL.insertMailbox: {
        const [address, passwordHash] = values as [string, string];
        if (this.mailboxes.some((mailbox) => mailbox.address === address)) return { rows: [], rowCount: 0 };
        const mailbox = { id: randomUUID(), address, password_hash: passwordHash, created_at: this.nextDate() };
        this.mailboxes.push(mailbox);
        return { rows: [{ id: mailbox.id }], rowCount: 1 };
      }
      case SQL.findMailboxByAddress: {
        const mailbox = this.mailboxes.find((item) => item.address === values[0]);
        return mailbox
          ? { rows: [{ id: mailbox.id, address: mailbox.address, password_hash: mailbox.password_hash }], rowCount: 1 }
          : { rows: [], rowCount: 0 };
      }
      case SQL.deliverMessage: {
        const [to, subject, body] = values as [string, string, string];
        const mailbox = this.mailboxes.find((item) => item.address === to);
        if (!mailbox) return { rows: [], rowCount: 0 };
        const message = {
          id: randomUUID(),
          mailbox_id: mailbox.id,
          subject,
          body,
          created_at: this.nextDate(),
          read_at: null,
        };
        this.messages.push(message);
        return { rows: [{ id: message.id }], rowCount: 1 };
      }
      case SQL.listMessages: {
        const [mailboxId, limit] = values as [string, number];
        const rows = this.messages
          .filter((message) => message.mailbox_id === mailboxId)
          .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
          .slice(0, limit)
          .map((message) => ({
            id: message.id,
            subject: message.subject,
            created_at: message.created_at,
            read: message.read_at !== null,
          }));
        return { rows, rowCount: rows.length };
      }
      case SQL.readMessage: {
        const [id, mailboxId] = values as [string, string];
        const message = this.messages.find((item) => item.id === id && item.mailbox_id === mailboxId);
        if (!message) return { rows: [], rowCount: 0 };
        message.read_at ??= new Date();
        return {
          rows: [{ id: message.id, subject: message.subject, body: message.body, created_at: message.created_at }],
          rowCount: 1,
        };
      }
      case SQL.insertSession: {
        const [tokenHash, mailboxId, expiresAt] = values as [string, string, Date];
        if (this.sessions.some((session) => session.token_hash === tokenHash)) throw new Error("clave duplicada");
        this.sessions.push({ token_hash: tokenHash, mailbox_id: mailboxId, expires_at: expiresAt });
        return { rows: [], rowCount: 1 };
      }
      case SQL.findSession: {
        const [tokenHash, now] = values as [string, Date];
        const session = this.sessions.find((item) => item.token_hash === tokenHash && item.expires_at > now);
        const mailbox = session && this.mailboxes.find((item) => item.id === session.mailbox_id);
        return mailbox
          ? { rows: [{ mailbox_id: mailbox.id, address: mailbox.address }], rowCount: 1 }
          : { rows: [], rowCount: 0 };
      }
      case SQL.deleteSession: {
        const before = this.sessions.length;
        const kept = this.sessions.filter((session) => session.token_hash !== values[0]);
        this.sessions.splice(0, this.sessions.length, ...kept);
        return { rows: [], rowCount: before - kept.length };
      }
      case SQL.purgeSessions: {
        const [now] = values as [Date];
        const before = this.sessions.length;
        const kept = this.sessions.filter((session) => session.expires_at > now);
        this.sessions.splice(0, this.sessions.length, ...kept);
        return { rows: [], rowCount: before - kept.length };
      }
      default:
        throw new Error(`Consulta no soportada por el doble de prueba: ${text}`);
    }
  }

  /** Inserta un buzón directamente (para preparar escenarios sin pasar por la API). */
  addMailbox(address: string, passwordHash: string): FakeMailbox {
    const mailbox = { id: randomUUID(), address, password_hash: passwordHash, created_at: this.nextDate() };
    this.mailboxes.push(mailbox);
    return mailbox;
  }

  addMessage(mailboxId: string, subject: string, body: string): FakeMessage {
    const message = {
      id: randomUUID(),
      mailbox_id: mailboxId,
      subject,
      body,
      created_at: this.nextDate(),
      read_at: null,
    };
    this.messages.push(message);
    return message;
  }

  private nextDate(): Date {
    this.tick += 1;
    return new Date(BASE_TIME + this.tick * 1000);
  }
}
