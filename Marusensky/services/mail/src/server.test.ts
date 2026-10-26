import { randomUUID } from "node:crypto";
import type { LightMyRequestResponse } from "fastify";
import { hash } from "@node-rs/argon2";
import { SERVICE_TOKEN_HEADER } from "@marusensky/shared";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { MailConfig } from "./config.js";
import type { Db } from "./db.js";
import { LOGIN_ATTEMPTS_PER_ADDRESS, LOG_REDACT, buildServer } from "./server.js";
import { SESSION_TTL_SECONDS, hashSessionToken } from "./sessions.js";
import { FakeDb } from "./test-utils/fake-db.js";

const SERVICE_TOKEN = "s".repeat(40);
const PASSWORD = "buzon-de-prueba-123";
const HOST = "mail.test";
const ORIGIN = `http://${HOST}`;
const START = new Date("2026-10-24T12:00:00.000Z");

const baseConfig: MailConfig = {
  PORT: 4001,
  DATABASE_URL: "postgres://prueba",
  SERVICE_TOKEN,
  COOKIE_SECURE: true,
  TRUST_PROXY_HOPS: 0,
  MIGRATIONS_MODE: "auto",
  WEBMAIL_ALLOWED_ORIGINS: [],
};

let passwordHash: string;
beforeAll(async () => {
  passwordHash = await hash(PASSWORD);
});

type App = ReturnType<typeof buildServer>;
const apps: App[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

function setup(overrides: Partial<MailConfig> = {}, now: () => Date = () => START) {
  const db = new FakeDb();
  const app = buildServer({ ...baseConfig, ...overrides }, db, { logger: false, now });
  apps.push(app);
  const uma = db.addMailbox("uma@marusensky.test", passwordHash);
  const rival = db.addMailbox("rival@marusensky.test", passwordHash);
  return { app, db, uma, rival };
}

const sameOrigin = { host: HOST, origin: ORIGIN };

function login(app: App, address = "uma@marusensky.test", password = PASSWORD, headers: Record<string, string> = sameOrigin) {
  return app.inject({ method: "POST", url: "/api/session", headers, payload: { address, password } });
}

function sessionToken(response: LightMyRequestResponse): string {
  const token = response.cookies.find((cookie) => cookie.name === "mail_sid")?.value;
  if (!token) throw new Error("la respuesta no estableció la cookie mail_sid");
  return token;
}

async function loginToken(app: App, address = "uma@marusensky.test"): Promise<string> {
  const response = await login(app, address);
  expect(response.statusCode).toBe(204);
  return sessionToken(response);
}

const asUser = (token: string) => ({ host: HOST, cookie: `mail_sid=${token}` });
const service = { [SERVICE_TOKEN_HEADER]: SERVICE_TOKEN };

describe("API interna", () => {
  it("exige el token de servicio en ambas rutas", async () => {
    const { app } = setup();
    for (const url of ["/internal/mailboxes", "/internal/deliver"]) {
      const sinToken = await app.inject({ method: "POST", url, payload: {} });
      expect(sinToken.statusCode).toBe(401);
      const incorrecto = await app.inject({ method: "POST", url, headers: { [SERVICE_TOKEN_HEADER]: "x".repeat(40) }, payload: {} });
      expect(incorrecto.statusCode).toBe(401);
    }
  });

  it("crea buzones con hash argon2, direcciones en minúsculas y detecta duplicados", async () => {
    const { app, db } = setup();
    const created = await app.inject({
      method: "POST",
      url: "/internal/mailboxes",
      headers: service,
      payload: { address: "Nuevo@Marusensky.Test", password: "otra-clave-larga-1" },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toEqual({ id: expect.any(String) });
    const stored = db.mailboxes.find((mailbox) => mailbox.id === created.json().id);
    expect(stored?.address).toBe("nuevo@marusensky.test");
    expect(stored?.password_hash).toMatch(/^\$argon2id\$/);
    expect(stored?.password_hash).not.toContain("otra-clave-larga-1");

    const duplicate = await app.inject({
      method: "POST",
      url: "/internal/mailboxes",
      headers: service,
      payload: { address: "NUEVO@marusensky.test", password: "otra-clave-larga-1" },
    });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json()).toEqual({ error: "mailbox_exists" });
  });

  it("valida la entrada de /internal/mailboxes", async () => {
    const { app } = setup();
    const invalids = [
      {},
      { address: "no-es-correo", password: "otra-clave-larga-1" },
      { address: "a@marusensky.test", password: "corta" },
      { address: "a@marusensky.test", password: "x".repeat(129) },
      { address: `${"a".repeat(120)}@marusensky.test`, password: "otra-clave-larga-1" },
      { address: 42, password: "otra-clave-larga-1" },
    ];
    for (const payload of invalids) {
      const response = await app.inject({ method: "POST", url: "/internal/mailboxes", headers: service, payload });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: "invalid_input" });
    }
  });

  it("entrega mensajes incluso si la dirección viene con mayúsculas", async () => {
    const { app, db, uma } = setup();
    const response = await app.inject({
      method: "POST",
      url: "/internal/deliver",
      headers: service,
      payload: { to: "  UMA@Marusensky.TEST ", subject: "Tu código", text: "Código: 1234" },
    });
    expect(response.statusCode).toBe(202);
    expect(db.messages).toHaveLength(1);
    expect(db.messages[0]).toMatchObject({ mailbox_id: uma.id, subject: "Tu código", body: "Código: 1234" });
    expect(response.json()).toEqual({ id: db.messages[0]?.id });
  });

  it("responde 404 si el buzón no existe", async () => {
    const { app, db } = setup();
    const response = await app.inject({
      method: "POST",
      url: "/internal/deliver",
      headers: service,
      payload: { to: "nadie@marusensky.test", subject: "Hola", text: "Hola" },
    });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: "unknown_mailbox" });
    expect(db.messages).toHaveLength(0);
  });

  it("aplica límites de longitud y rechaza el carácter nulo", async () => {
    const { app, db } = setup();
    const valid = { to: "uma@marusensky.test", subject: "Asunto", text: "Texto" };
    const invalids = [
      { ...valid, subject: "" },
      { ...valid, subject: "   " },
      { ...valid, subject: "a".repeat(201) },
      { ...valid, text: "" },
      { ...valid, text: "a".repeat(10_001) },
      { ...valid, text: "hola\u0000mundo" },
      { ...valid, subject: "asun\u0000to" },
      { ...valid, to: "a".repeat(121) },
      { subject: "Asunto", text: "Texto" },
    ];
    for (const payload of invalids) {
      const response = await app.inject({ method: "POST", url: "/internal/deliver", headers: service, payload });
      expect(response.statusCode).toBe(400);
    }
    const limit = await app.inject({
      method: "POST",
      url: "/internal/deliver",
      headers: service,
      payload: { ...valid, subject: "a".repeat(200), text: "b".repeat(10_000) },
    });
    expect(limit.statusCode).toBe(202);
    expect(db.messages).toHaveLength(1);
  });

  it("rechaza cuerpos enormes", async () => {
    const { app } = setup();
    const response = await app.inject({
      method: "POST",
      url: "/internal/deliver",
      headers: service,
      payload: { to: "uma@marusensky.test", subject: "x", text: "a".repeat(200_000) },
    });
    expect(response.statusCode).toBe(413);
    expect(response.json()).toEqual({ error: "payload_too_large" });
  });

  it("no filtra detalles internos cuando la base de datos falla", async () => {
    const failing: Db = {
      async query() {
        throw new Error("password authentication failed for user mail host=10.0.0.5");
      },
    };
    const app = buildServer(baseConfig, failing, { logger: false });
    apps.push(app);
    const response = await app.inject({
      method: "POST",
      url: "/internal/deliver",
      headers: service,
      payload: { to: "uma@marusensky.test", subject: "x", text: "y" },
    });
    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({ error: "internal_error" });
    expect(response.body).not.toContain("10.0.0.5");
  });
});

describe("POST /api/session", () => {
  it("abre sesión y emite una cookie HttpOnly, SameSite=Strict, Secure y de 8 horas", async () => {
    const { app, db } = setup();
    const response = await login(app);
    expect(response.statusCode).toBe(204);
    expect(response.body).toBe("");

    const setCookie = String(response.headers["set-cookie"]);
    expect(setCookie).toMatch(/^mail_sid=[A-Za-z0-9_-]{43};/);
    expect(setCookie).toMatch(/HttpOnly/);
    expect(setCookie).toMatch(/SameSite=Strict/);
    expect(setCookie).toMatch(/Path=\//);
    expect(setCookie).toMatch(/Secure/);
    expect(setCookie).toMatch(new RegExp(`Max-Age=${SESSION_TTL_SECONDS}`));
    expect(SESSION_TTL_SECONDS).toBe(28_800);

    const token = sessionToken(response);
    expect(db.sessions).toHaveLength(1);
    expect(db.sessions[0]?.token_hash).toBe(hashSessionToken(token));
    expect(JSON.stringify(db.sessions)).not.toContain(token);
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("omite Secure solo si COOKIE_SECURE=false", async () => {
    const { app } = setup({ COOKIE_SECURE: false });
    const response = await login(app);
    expect(response.statusCode).toBe(204);
    const setCookie = String(response.headers["set-cookie"]);
    expect(setCookie).not.toMatch(/Secure/);
    expect(setCookie).toMatch(/HttpOnly/);
    expect(setCookie).toMatch(/SameSite=Strict/);
  });

  it("acepta la dirección con mayúsculas y espacios", async () => {
    const { app } = setup();
    const response = await login(app, "  UMA@Marusensky.Test ");
    expect(response.statusCode).toBe(204);
  });

  it("responde igual para contraseña errónea y para buzón desconocido", async () => {
    const { app, db } = setup();
    const wrong = await login(app, "uma@marusensky.test", "contraseña-equivocada");
    const unknown = await login(app, "fantasma@marusensky.test", PASSWORD);
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json()).toEqual({ error: "invalid_credentials" });
    expect(unknown.body).toBe(wrong.body);
    expect(wrong.headers["set-cookie"]).toBeUndefined();
    expect(unknown.headers["set-cookie"]).toBeUndefined();
    expect(db.sessions).toHaveLength(0);
  });

  it("valida el cuerpo", async () => {
    const { app } = setup();
    for (const payload of [{}, { address: "a@b.test" }, { address: 1, password: "x" }, { address: "a@b.test", password: "x".repeat(129) }]) {
      const response = await app.inject({ method: "POST", url: "/api/session", headers: sameOrigin, payload });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: "invalid_input" });
    }
  });

  it("rechaza tipos de contenido no admitidos", async () => {
    const { app } = setup();
    const response = await app.inject({
      method: "POST",
      url: "/api/session",
      headers: { ...sameOrigin, "content-type": "application/xml" },
      payload: JSON.stringify({ address: "uma@marusensky.test", password: PASSWORD }),
    });
    expect(response.statusCode).toBe(415);
  });

  it("limita los intentos por IP y dirección (429 con Retry-After) sin afectar a otras direcciones", async () => {
    const { app } = setup();
    for (let attempt = 0; attempt < LOGIN_ATTEMPTS_PER_ADDRESS; attempt++) {
      expect((await login(app, "uma@marusensky.test", "contraseña-equivocada")).statusCode).toBe(401);
    }
    // Incluso con la contraseña correcta, el intento siguiente queda bloqueado.
    const blocked = await login(app);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toEqual({ error: "rate_limited" });
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    expect(blocked.headers["set-cookie"]).toBeUndefined();

    // La clave incluye la dirección normalizada: cambiar mayúsculas no la evita.
    expect((await login(app, "UMA@marusensky.test")).statusCode).toBe(429);
    // Otra dirección desde la misma IP sigue pudiendo entrar.
    expect((await login(app, "rival@marusensky.test")).statusCode).toBe(204);
  });

  describe("IP del cliente tras el proxy", () => {
    const attemptFrom = (app: App, forwardedFor: string) =>
      app.inject({
        method: "POST",
        url: "/api/session",
        headers: { ...sameOrigin, "x-forwarded-for": forwardedFor },
        payload: { address: "uma@marusensky.test", password: "contraseña-equivocada" },
      });

    it("con 1 salto de confianza una IP falsificada a la izquierda no da un cupo nuevo", async () => {
      const { app } = setup({ TRUST_PROXY_HOPS: 1 });
      for (let attempt = 0; attempt < LOGIN_ATTEMPTS_PER_ADDRESS; attempt++) {
        // El proxy añade siempre la IP real (198.51.100.7) a la derecha; el cliente inventa la izquierda.
        expect((await attemptFrom(app, `203.0.113.${attempt + 10}, 198.51.100.7`)).statusCode).toBe(401);
      }
      expect((await attemptFrom(app, "203.0.113.99, 198.51.100.7")).statusCode).toBe(429);
      // Otro cliente real (otra IP añadida por el proxy) tiene su propio cupo.
      expect((await attemptFrom(app, "203.0.113.99, 198.51.100.8")).statusCode).toBe(401);
    });

    it("sin proxy de confianza se ignora X-Forwarded-For", async () => {
      const { app } = setup({ TRUST_PROXY_HOPS: 0 });
      for (let attempt = 0; attempt < LOGIN_ATTEMPTS_PER_ADDRESS; attempt++) {
        expect((await attemptFrom(app, `203.0.113.${attempt + 10}`)).statusCode).toBe(401);
      }
      expect((await attemptFrom(app, "203.0.113.200")).statusCode).toBe(429);
    });
  });

  it("rechaza orígenes cruzados (CSRF de login) y acepta clientes sin Origin", async () => {
    const { app, db } = setup();
    const evil = await login(app, "uma@marusensky.test", PASSWORD, { host: HOST, origin: "https://evil.test" });
    expect(evil.statusCode).toBe(403);
    expect(evil.json()).toEqual({ error: "forbidden_origin" });
    const cross = await login(app, "uma@marusensky.test", PASSWORD, { host: HOST, "sec-fetch-site": "cross-site" });
    expect(cross.statusCode).toBe(403);
    expect(db.sessions).toHaveLength(0);

    const cli = await login(app, "uma@marusensky.test", PASSWORD, { host: HOST });
    expect(cli.statusCode).toBe(204);
  });

  it("emite un token nuevo en cada login y descarta el de la cookie anterior", async () => {
    const { app, db } = setup();
    const first = await loginToken(app);
    const second = await login(app, "uma@marusensky.test", PASSWORD, { ...sameOrigin, cookie: `mail_sid=${first}` });
    expect(second.statusCode).toBe(204);
    const token = sessionToken(second);
    expect(token).not.toBe(first);
    expect(db.sessions).toHaveLength(1);
    const old = await app.inject({ method: "GET", url: "/api/messages", headers: asUser(first) });
    expect(old.statusCode).toBe(401);
  });
});

describe("sesiones, logout y caducidad", () => {
  it("POST /api/logout invalida la sesión y borra la cookie", async () => {
    const { app, db } = setup();
    const token = await loginToken(app);
    const response = await app.inject({ method: "POST", url: "/api/logout", headers: { ...asUser(token), origin: ORIGIN } });
    expect(response.statusCode).toBe(204);
    expect(String(response.headers["set-cookie"])).toMatch(/mail_sid=;.*(Max-Age=0|Expires=Thu, 01 Jan 1970)/);
    expect(db.sessions).toHaveLength(0);
    const after = await app.inject({ method: "GET", url: "/api/messages", headers: asUser(token) });
    expect(after.statusCode).toBe(401);
  });

  it("el logout también exige origen válido y es idempotente sin sesión", async () => {
    const { app } = setup();
    const evil = await app.inject({ method: "POST", url: "/api/logout", headers: { host: HOST, origin: "https://evil.test" } });
    expect(evil.statusCode).toBe(403);
    const anonymous = await app.inject({ method: "POST", url: "/api/logout", headers: sameOrigin });
    expect(anonymous.statusCode).toBe(204);
  });

  it("la sesión caduca a las 8 horas", async () => {
    let current = START;
    const { app } = setup({}, () => current);
    const token = await loginToken(app);
    current = new Date(START.getTime() + SESSION_TTL_SECONDS * 1000 - 1000);
    expect((await app.inject({ method: "GET", url: "/api/messages", headers: asUser(token) })).statusCode).toBe(200);
    current = new Date(START.getTime() + SESSION_TTL_SECONDS * 1000 + 1000);
    expect((await app.inject({ method: "GET", url: "/api/messages", headers: asUser(token) })).statusCode).toBe(401);
  });

  it("ignora cookies mal formadas o desconocidas", async () => {
    const { app, db } = setup();
    for (const value of ["", "basura", "a".repeat(43), "x".repeat(500)]) {
      const response = await app.inject({ method: "GET", url: "/api/messages", headers: { host: HOST, cookie: `mail_sid=${value}` } });
      expect(response.statusCode).toBe(401);
    }
    expect(db.sessions).toHaveLength(0);
  });
});

describe("API de mensajes", () => {
  it("exige sesión", async () => {
    const { app } = setup();
    const list = await app.inject({ method: "GET", url: "/api/messages" });
    expect(list.statusCode).toBe(401);
    expect(list.json()).toEqual({ error: "unauthorized" });
    const detail = await app.inject({ method: "GET", url: `/api/messages/${randomUUID()}` });
    expect(detail.statusCode).toBe(401);
  });

  it("lista solo los mensajes del buzón de la sesión, del más reciente al más antiguo", async () => {
    const { app, db, uma, rival } = setup();
    const first = db.addMessage(uma.id, "Primero", "uno");
    const second = db.addMessage(uma.id, "Segundo", "dos");
    db.addMessage(rival.id, "Ajeno", "secreto");
    const token = await loginToken(app);

    const response = await app.inject({ method: "GET", url: "/api/messages", headers: asUser(token) });
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.json()).toEqual({
      messages: [
        { id: second.id, subject: "Segundo", createdAt: second.created_at.toISOString(), read: false },
        { id: first.id, subject: "Primero", createdAt: first.created_at.toISOString(), read: false },
      ],
    });
    expect(response.body).not.toContain("Ajeno");
  });

  it("devuelve el mensaje y lo marca como leído", async () => {
    const { app, db, uma } = setup();
    const message = db.addMessage(uma.id, "Tu código", "Código: 1234");
    const token = await loginToken(app);

    const response = await app.inject({ method: "GET", url: `/api/messages/${message.id}`, headers: asUser(token) });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      id: message.id,
      subject: "Tu código",
      body: "Código: 1234",
      createdAt: message.created_at.toISOString(),
    });
    expect(message.read_at).not.toBeNull();

    const list = await app.inject({ method: "GET", url: "/api/messages", headers: asUser(token) });
    expect(list.json().messages[0].read).toBe(true);
  });

  it("responde 404 ante mensajes ajenos, inexistentes o con id inválido, sin marcar el ajeno", async () => {
    const { app, db, rival } = setup();
    const foreign = db.addMessage(rival.id, "Privado", "solo para el rival");
    const token = await loginToken(app);

    for (const id of [foreign.id, randomUUID(), "no-es-un-uuid", "1' OR '1'='1", "../../etc/passwd"]) {
      const response = await app.inject({ method: "GET", url: `/api/messages/${encodeURIComponent(id)}`, headers: asUser(token) });
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ error: "not_found" });
      expect(response.body).not.toContain("solo para el rival");
    }
    expect(foreign.read_at).toBeNull();
  });
});

describe("webmail HTML", () => {
  const ACTIVE = [/<script/i, /<style/i, /<[a-z][^>]*\sstyle\s*=/i, /<[a-z][^>]*\son[a-z]+\s*=/i, /<iframe/i];

  // Los valores de atributo escapados no pueden cerrar la etiqueta: se vacían para no dar falsos positivos.
  const stripAttributeValues = (html: string) => html.replace(/"[^"]*"/g, '""');

  function expectStrictCsp(response: LightMyRequestResponse): void {
    const csp = String(response.headers["content-security-policy"]);
    for (const directive of [
      "default-src 'none'",
      "style-src 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      "base-uri 'none'",
    ]) {
      expect(csp).toContain(directive);
    }
    expect(csp).not.toContain("unsafe-inline");
    expect(csp).not.toContain("script-src");
  }

  it("muestra el formulario de acceso con CSP estricta y sin contenido activo", async () => {
    const { app } = setup();
    const response = await app.inject({ method: "GET", url: "/", headers: { host: HOST } });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toMatch(/^text\/html/);
    expect(response.body).toContain('action="/login"');
    expect(response.body).toContain('href="/static/mail.css"');
    expectStrictCsp(response);
    expect(response.headers["referrer-policy"]).toBe("same-origin");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["cache-control"]).toBe("no-store");
    for (const pattern of ACTIVE) expect(stripAttributeValues(response.body)).not.toMatch(pattern);
  });

  it("sirve la hoja de estilos como text/css", async () => {
    const { app } = setup();
    const response = await app.inject({ method: "GET", url: "/static/mail.css" });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toMatch(/^text\/css/);
    expect(response.body).toContain("prefers-color-scheme: dark");
    expect(response.body).toContain("@media (max-width");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("la bandeja escapa los asuntos y solo enlaza lo seguro", async () => {
    const { app, db, uma } = setup();
    db.addMessage(uma.id, '<script>alert("asunto")</script>', "texto");
    const token = await loginToken(app);

    const response = await app.inject({ method: "GET", url: "/", headers: asUser(token) });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("uma@marusensky.test");
    expect(response.body).toContain("&lt;script&gt;alert(&quot;asunto&quot;)&lt;/script&gt;");
    expect(response.body).toContain('action="/logout"');
    expectStrictCsp(response);
    for (const pattern of ACTIVE) expect(stripAttributeValues(response.body)).not.toMatch(pattern);
  });

  it("la vista de lectura escapa el cuerpo, enlaza http(s) y marca como leído", async () => {
    const { app, db, uma } = setup();
    const message = db.addMessage(
      uma.id,
      "Restablece tu clave",
      [
        "<img src=x onerror=alert(1)>",
        "javascript:alert(1)",
        "data:text/html,<script>alert(2)</script>",
        "Entra en https://marusensky.test/reset?token=abc&x=1.",
      ].join("\n"),
    );
    const token = await loginToken(app);

    const response = await app.inject({ method: "GET", url: `/messages/${message.id}`, headers: asUser(token) });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(response.body).toContain(
      '<a href="https://marusensky.test/reset?token=abc&amp;x=1" rel="noopener noreferrer" target="_blank">https://marusensky.test/reset?token=abc&amp;x=1</a>.',
    );
    expect(response.body.match(/<a href="/g)).toHaveLength(1); // solo el enlace https del cuerpo
    expect(response.body).not.toMatch(/href="(javascript|data):/i);
    expectStrictCsp(response);
    for (const pattern of ACTIVE) expect(stripAttributeValues(response.body)).not.toMatch(pattern);
    expect(message.read_at).not.toBeNull();
  });

  it("no muestra mensajes ajenos y redirige a quien no ha iniciado sesión", async () => {
    const { app, db, rival } = setup();
    const foreign = db.addMessage(rival.id, "Privado", "contenido ajeno");
    const token = await loginToken(app);

    const response = await app.inject({ method: "GET", url: `/messages/${foreign.id}`, headers: asUser(token) });
    expect(response.statusCode).toBe(404);
    expect(response.body).not.toContain("contenido ajeno");
    expect(foreign.read_at).toBeNull();

    const invalid = await app.inject({ method: "GET", url: "/messages/no-es-un-uuid", headers: asUser(token) });
    expect(invalid.statusCode).toBe(404);

    const anonymous = await app.inject({ method: "GET", url: `/messages/${foreign.id}`, headers: { host: HOST } });
    expect(anonymous.statusCode).toBe(303);
    expect(anonymous.headers.location).toBe("/");
  });

  it("el formulario de acceso inicia sesión y redirige a la bandeja", async () => {
    const { app } = setup();
    const response = await app.inject({
      method: "POST",
      url: "/login",
      headers: { ...sameOrigin, "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams({ address: "uma@marusensky.test", password: PASSWORD }).toString(),
    });
    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toBe("/");
    const token = sessionToken(response);
    const inbox = await app.inject({ method: "GET", url: "/", headers: asUser(token) });
    expect(inbox.body).toContain("Bandeja de entrada");
  });

  it("el formulario muestra un error genérico con credenciales incorrectas", async () => {
    const { app } = setup();
    const response = await app.inject({
      method: "POST",
      url: "/login",
      headers: { ...sameOrigin, "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams({ address: "uma@marusensky.test", password: "equivocada-equivocada" }).toString(),
    });
    expect(response.statusCode).toBe(401);
    expect(response.body).toContain("La dirección o la contraseña no son correctas.");
    expect(response.body).not.toContain("equivocada-equivocada");
    expect(response.headers["set-cookie"]).toBeUndefined();
    expectStrictCsp(response);
  });

  it("el formulario de acceso aplica el mismo límite de intentos", async () => {
    const { app } = setup();
    const attempt = () =>
      app.inject({
        method: "POST",
        url: "/login",
        headers: { ...sameOrigin, "content-type": "application/x-www-form-urlencoded" },
        payload: new URLSearchParams({ address: "uma@marusensky.test", password: "equivocada-equivocada" }).toString(),
      });
    for (let i = 0; i < LOGIN_ATTEMPTS_PER_ADDRESS; i++) expect((await attempt()).statusCode).toBe(401);
    const blocked = await attempt();
    expect(blocked.statusCode).toBe(429);
    expect(blocked.body).toContain("Demasiados intentos");
  });

  it("rechaza POST de formulario desde otro origen", async () => {
    const { app, db } = setup();
    const response = await app.inject({
      method: "POST",
      url: "/login",
      headers: { host: HOST, origin: "https://evil.test", "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams({ address: "uma@marusensky.test", password: PASSWORD }).toString(),
    });
    expect(response.statusCode).toBe(403);
    expect(db.sessions).toHaveLength(0);

    const token = await loginToken(app);
    const logout = await app.inject({
      method: "POST",
      url: "/logout",
      headers: { host: HOST, cookie: `mail_sid=${token}`, origin: "https://evil.test" },
    });
    expect(logout.statusCode).toBe(403);
    expect(db.sessions).toHaveLength(1);
  });

  it("el cierre de sesión por formulario destruye la sesión", async () => {
    const { app, db } = setup();
    const token = await loginToken(app);
    const response = await app.inject({ method: "POST", url: "/logout", headers: { ...asUser(token), origin: ORIGIN } });
    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toBe("/");
    expect(db.sessions).toHaveLength(0);
    const inbox = await app.inject({ method: "GET", url: "/", headers: asUser(token) });
    expect(inbox.body).toContain('action="/login"');
  });

  it("devuelve 404 HTML para rutas web desconocidas y 404 JSON para rutas de API", async () => {
    const { app } = setup();
    const page = await app.inject({ method: "GET", url: "/no-existe" });
    expect(page.statusCode).toBe(404);
    expect(page.headers["content-type"]).toMatch(/^text\/html/);
    const api = await app.inject({ method: "GET", url: "/api/no-existe" });
    expect(api.statusCode).toBe(404);
    expect(api.json()).toEqual({ error: "not_found" });
  });

  it("GET /login redirige a la portada", async () => {
    const { app } = setup();
    const response = await app.inject({ method: "GET", url: "/login" });
    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toBe("/");
  });
});

describe("registros", () => {
  it("censura contraseñas, cookies y tokens de servicio", async () => {
    const lines: string[] = [];
    const db = new FakeDb();
    db.addMailbox("uma@marusensky.test", passwordHash);
    const app = buildServer(baseConfig, db, {
      logger: { level: "info", redact: LOG_REDACT, stream: { write: (line: string) => void lines.push(line) } },
    });
    apps.push(app);
    await app.ready();

    app.log.info(
      {
        req: { headers: { cookie: "mail_sid=SECRETO-1", authorization: "Bearer SECRETO-2", "x-service-token": "SECRETO-3" } },
        res: { headers: { "set-cookie": "mail_sid=SECRETO-4" } },
        body: { address: "uma@marusensky.test", password: "SECRETO-5" },
        password: "SECRETO-6",
      },
      "prueba de censura",
    );
    await app.inject({
      method: "POST",
      url: "/api/session",
      headers: { ...sameOrigin, cookie: "mail_sid=SECRETO-7", [SERVICE_TOKEN_HEADER]: "SECRETO-8" },
      payload: { address: "uma@marusensky.test", password: "SECRETO-9" },
    });

    const output = lines.join("");
    expect(output).toContain("prueba de censura");
    expect(output).toContain("[REDACTED]");
    expect(output).not.toMatch(/SECRETO-\d/);
  });
});
