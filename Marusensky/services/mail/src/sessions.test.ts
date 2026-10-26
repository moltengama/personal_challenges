import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  SESSION_TTL_SECONDS,
  createSession,
  destroySession,
  findSession,
  generateSessionToken,
  hashSessionToken,
  isWellFormedToken,
  purgeExpiredSessions,
} from "./sessions.js";
import { FakeDb } from "./test-utils/fake-db.js";

const NOW = new Date("2026-10-24T12:00:00.000Z");

describe("tokens de sesión", () => {
  it("son aleatorios, de 32 bytes y con formato válido", () => {
    const a = generateSessionToken();
    const b = generateSessionToken();
    expect(a).not.toBe(b);
    expect(Buffer.from(a, "base64url")).toHaveLength(32);
    expect(isWellFormedToken(a)).toBe(true);
  });

  it("rechaza valores mal formados", () => {
    for (const value of [undefined, 42, "", "corto", "a".repeat(44), `${"a".repeat(42)}!`, `${"a".repeat(42)}\n`]) {
      expect(isWellFormedToken(value)).toBe(false);
    }
  });

  it("se almacenan como SHA-256 hexadecimal", () => {
    expect(hashSessionToken("abc")).toBe(createHash("sha256").update("abc").digest("hex"));
  });
});

describe("ciclo de vida de la sesión", () => {
  function setup() {
    const db = new FakeDb();
    const mailbox = db.addMailbox("uma@marusensky.test", "hash");
    return { db, mailbox };
  }

  it("guarda solo el hash del token, con caducidad a 8 horas", async () => {
    const { db, mailbox } = setup();
    const token = await createSession(db, mailbox.id, NOW);
    expect(db.sessions).toHaveLength(1);
    expect(db.sessions[0]?.token_hash).toBe(hashSessionToken(token));
    expect(JSON.stringify(db.sessions)).not.toContain(token);
    expect(db.sessions[0]?.expires_at.getTime()).toBe(NOW.getTime() + SESSION_TTL_SECONDS * 1000);
    expect(SESSION_TTL_SECONDS).toBe(8 * 3600);
  });

  it("encuentra la sesión vigente y deja de encontrarla al caducar", async () => {
    const { db, mailbox } = setup();
    const token = await createSession(db, mailbox.id, NOW);
    expect(await findSession(db, token, NOW)).toEqual({ mailboxId: mailbox.id, address: "uma@marusensky.test" });
    const justBefore = new Date(NOW.getTime() + SESSION_TTL_SECONDS * 1000 - 1);
    expect(await findSession(db, token, justBefore)).not.toBeNull();
    const expired = new Date(NOW.getTime() + SESSION_TTL_SECONDS * 1000);
    expect(await findSession(db, token, expired)).toBeNull();
  });

  it("no consulta la base de datos con tokens mal formados", async () => {
    const { db } = setup();
    expect(await findSession(db, "no-valido", NOW)).toBeNull();
    expect(await findSession(db, undefined, NOW)).toBeNull();
    expect(db.statements).toHaveLength(0);
  });

  it("destroySession invalida el token", async () => {
    const { db, mailbox } = setup();
    const token = await createSession(db, mailbox.id, NOW);
    await destroySession(db, token);
    expect(await findSession(db, token, NOW)).toBeNull();
    expect(db.sessions).toHaveLength(0);
  });

  it("purgeExpiredSessions elimina solo las caducadas", async () => {
    const { db, mailbox } = setup();
    await createSession(db, mailbox.id, new Date(NOW.getTime() - 10 * 3600 * 1000));
    await createSession(db, mailbox.id, new Date(NOW.getTime() - 9 * 3600 * 1000));
    const vivo = await createSession(db, mailbox.id, NOW);
    expect(await purgeExpiredSessions(db, NOW)).toBe(2);
    expect(db.sessions).toHaveLength(1);
    expect(await findSession(db, vivo, NOW)).not.toBeNull();
  });
});
