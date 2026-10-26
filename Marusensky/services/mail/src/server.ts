import { randomBytes } from "node:crypto";
import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import { hash, verify } from "@node-rs/argon2";
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
  type FastifyServerOptions,
} from "fastify";
import { z } from "zod";
import { emailSchema, passwordSchema } from "@marusensky/shared";
import { requireServiceToken } from "./auth.js";
import type { MailConfig } from "./config.js";
import type { Db } from "./db.js";
import { renderInbox, renderLogin, renderMessage, renderNotice, type LoginNotice } from "./html.js";
import { isSameOriginRequest } from "./origin.js";
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  createSession,
  destroySession,
  findSession,
  type MailSession,
} from "./sessions.js";
import {
  createMailbox,
  deliverMessage,
  findMailboxByAddress,
  listMessages,
  readMessage,
  rotateMailboxPassword,
} from "./store.js";
import { MAIL_CSS } from "./styles.js";

/** El carácter nulo no cabe en columnas text de PostgreSQL y provocaría un error 500. */
const withoutNul = (value: string) => !value.includes("\u0000");

const provisionSchema = z.object({ address: emailSchema, password: passwordSchema });
const deliverSchema = z.object({
  to: emailSchema,
  subject: z.string().trim().min(1).max(200).refine(withoutNul),
  text: z.string().min(1).max(10_000).refine(withoutNul),
});
const loginSchema = z.object({
  address: z.string().trim().toLowerCase().min(3).max(120),
  password: z.string().min(1).max(128),
});
const messageIdSchema = z.string().uuid();

/** Intentos de login por minuto para cada pareja IP + dirección, y tope por IP contra el rociado de direcciones. */
export const LOGIN_ATTEMPTS_PER_ADDRESS = 5;
export const LOGIN_ATTEMPTS_PER_IP = 30;
const LOGIN_WINDOW_MS = 60_000;

/** Campos que nunca deben aparecer en los registros. */
export const LOG_REDACT: { paths: string[]; censor: string } = {
  paths: [
    "req.headers.authorization",
    "req.headers.cookie",
    'req.headers["x-service-token"]',
    'res.headers["set-cookie"]',
    "password",
    "*.password",
    "*.*.password",
    "password_hash",
    "*.password_hash",
    "token",
    "*.token",
  ],
  censor: "[REDACTED]",
};

export interface ServerOptions {
  logger?: FastifyServerOptions["logger"];
  /** Reloj inyectable para pruebas. */
  now?: () => Date;
}

/**
 * Confianza en proxies por número de saltos, nunca "todos": con N saltos `request.ip` es la entrada de
 * X-Forwarded-For que añadió el N-ésimo proxy de confianza (contando desde la derecha), así que una
 * IP inventada por el cliente a la izquierda no cuenta. 0 = ninguno (se ignora X-Forwarded-For).
 * (El valor numérico de Fastify no sirve: con 1 ignora la cabecera por completo.)
 */
export function trustProxyHops(hops: number): false | ((address: string, hop: number) => boolean) {
  return hops <= 0 ? false : (_address, hop) => hop < hops;
}

function addressFromBody(body: unknown): string {
  if (typeof body === "object" && body !== null && "address" in body) {
    const address = (body as { address: unknown }).address;
    if (typeof address === "string") return address.trim().toLowerCase().slice(0, 120);
  }
  return "";
}

type LoginOutcome =
  | { kind: "ok"; token: string }
  | { kind: "rate_limited"; retryAfter: number }
  | { kind: "invalid" }
  | { kind: "credentials" };

export function buildServer(config: MailConfig, db: Db, options: ServerOptions = {}): FastifyInstance {
  const now = options.now ?? (() => new Date());
  const app = Fastify({
    logger: options.logger ?? { level: "info", redact: LOG_REDACT },
    bodyLimit: 64 * 1024,
    trustProxy: trustProxyHops(config.TRUST_PROXY_HOPS),
  });

  void app.register(cookie);
  void app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        "default-src": ["'none'"],
        "style-src": ["'self'"],
        "form-action": ["'self'"],
        "frame-ancestors": ["'none'"],
        "base-uri": ["'none'"],
      },
    },
    frameguard: { action: "deny" },
    // "same-origin" mantiene la cabecera Origin en los POST de formulario (con no-referrer algunos navegadores la omiten).
    referrerPolicy: { policy: "same-origin" },
  });
  void app.register(rateLimit, { global: false });

  let limitByIp!: ReturnType<FastifyInstance["createRateLimit"]>;
  let limitByAddress!: ReturnType<FastifyInstance["createRateLimit"]>;
  app.after((error) => {
    if (error) throw error;
    limitByIp = app.createRateLimit({
      max: LOGIN_ATTEMPTS_PER_IP,
      timeWindow: LOGIN_WINDOW_MS,
      keyGenerator: (request) => `ip:${request.ip}`,
    });
    limitByAddress = app.createRateLimit({
      max: LOGIN_ATTEMPTS_PER_ADDRESS,
      timeWindow: LOGIN_WINDOW_MS,
      keyGenerator: (request) => `addr:${request.ip}|${addressFromBody(request.body)}`,
    });
  });

  // Formularios HTML (application/x-www-form-urlencoded) con límite propio y sin dependencias adicionales.
  app.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "string", bodyLimit: 8 * 1024 },
    (_request, body, done) => {
      try {
        done(null, Object.fromEntries(new URLSearchParams(body as string)));
      } catch (error) {
        done(error as Error, undefined);
      }
    },
  );

  app.addHook("onRequest", async (_request, reply) => {
    reply.header("cache-control", "no-store");
    reply.header("permissions-policy", "camera=(), microphone=(), geolocation=(), payment=()");
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    const status =
      typeof error.statusCode === "number" && error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 500;
    if (status >= 500) request.log.error({ err: error }, "error no controlado");
    const code =
      status === 500
        ? "internal_error"
        : status === 413
          ? "payload_too_large"
          : status === 415
            ? "unsupported_media_type"
            : status === 429
              ? "rate_limited"
              : "invalid_request";
    return reply.code(status).send({ error: code });
  });

  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith("/api/") || request.url.startsWith("/internal/")) {
      return reply.code(404).send({ error: "not_found" });
    }
    return sendHtml(reply, 404, renderNotice("No encontrado", "La página que buscas no existe."));
  });

  // --- utilidades de petición ---

  const cookieOptions = {
    path: "/",
    httpOnly: true,
    sameSite: "strict",
    secure: config.COOKIE_SECURE,
  } as const;

  function sendHtml(reply: FastifyReply, status: number, body: string): FastifyReply {
    return reply.code(status).type("text/html; charset=utf-8").send(body);
  }

  function currentSession(request: FastifyRequest): Promise<MailSession | null> {
    return findSession(db, request.cookies[SESSION_COOKIE_NAME], now());
  }

  function startSessionCookie(reply: FastifyReply, token: string): void {
    reply.setCookie(SESSION_COOKIE_NAME, token, { ...cookieOptions, maxAge: SESSION_TTL_SECONDS });
  }

  async function endSession(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    await destroySession(db, request.cookies[SESSION_COOKIE_NAME]);
    reply.clearCookie(SESSION_COOKIE_NAME, cookieOptions);
  }

  const sameOriginOnly = (format: "json" | "html") =>
    async function guard(request: FastifyRequest, reply: FastifyReply) {
      if (isSameOriginRequest(request.headers, config.WEBMAIL_ALLOWED_ORIGINS)) return;
      if (format === "html") {
        return sendHtml(reply, 403, renderNotice("Solicitud rechazada", "El origen de la petición no está permitido."));
      }
      return reply.code(403).send({ error: "forbidden_origin" });
    };

  // Hash de relleno: se verifica contra él cuando el buzón no existe para igualar tiempos de respuesta.
  let dummyHash: Promise<string> | undefined;
  function getDummyHash(): Promise<string> {
    dummyHash ??= hash(randomBytes(24).toString("base64url")).catch((error: unknown) => {
      dummyHash = undefined;
      throw error;
    });
    return dummyHash;
  }
  app.addHook("onReady", async () => {
    await getDummyHash().catch(() => undefined);
  });

  async function verifyCredentials(address: string, password: string): Promise<string | null> {
    const mailbox = await findMailboxByAddress(db, address);
    let valid = false;
    try {
      valid = await verify(mailbox ? mailbox.password_hash : await getDummyHash(), password);
    } catch {
      valid = false;
    }
    return mailbox && valid ? mailbox.id : null;
  }

  async function attemptLogin(request: FastifyRequest): Promise<LoginOutcome> {
    const byIp = await limitByIp(request);
    if (!byIp.isAllowed && byIp.isExceeded) return { kind: "rate_limited", retryAfter: byIp.ttlInSeconds };

    const input = loginSchema.safeParse(request.body);
    if (!input.success) return { kind: "invalid" };

    const byAddress = await limitByAddress(request);
    if (!byAddress.isAllowed && byAddress.isExceeded) return { kind: "rate_limited", retryAfter: byAddress.ttlInSeconds };

    const mailboxId = await verifyCredentials(input.data.address, input.data.password);
    if (mailboxId === null) return { kind: "credentials" };

    // Cada login emite un token nuevo y descarta el anterior de esta cookie (sin fijación de sesión).
    await destroySession(db, request.cookies[SESSION_COOKIE_NAME]);
    return { kind: "ok", token: await createSession(db, mailboxId, now()) };
  }

  const NOTICE_BY_OUTCOME: Record<"credentials" | "invalid" | "rate_limited", LoginNotice> = {
    credentials: "credentials",
    invalid: "invalid",
    rate_limited: "rate_limited",
  };

  // --- salud y estáticos ---

  app.get("/health", async () => ({ status: "ok", service: "mail" }));

  app.get("/static/mail.css", async (_request, reply) => {
    return reply
      .header("cache-control", "public, max-age=3600")
      .type("text/css; charset=utf-8")
      .send(MAIL_CSS);
  });

  app.get("/favicon.ico", async (_request, reply) => reply.code(204).send());

  // --- API interna (token de servicio) ---

  const internal = requireServiceToken(config.SERVICE_TOKEN);

  // Alta de buzón: la invoca `web` al registrar un jugador.
  app.post("/internal/mailboxes", { preHandler: internal }, async (request, reply) => {
    const input = provisionSchema.safeParse(request.body);
    if (!input.success) return reply.code(400).send({ error: "invalid_input" });

    const passwordHash = await hash(input.data.password);
    const id = await createMailbox(db, input.data.address, passwordHash);
    if (id === null) return reply.code(409).send({ error: "mailbox_exists" });
    return reply.code(201).send({ id });
  });

  // Cambia la contraseña de un buzón ya existente (recuperación de cuenta desde `web`: quien
  // restablece la contraseña de su cuenta recupera también el acceso a su propio buzón).
  app.post("/internal/mailboxes/password", { preHandler: internal }, async (request, reply) => {
    const input = provisionSchema.safeParse(request.body);
    if (!input.success) return reply.code(400).send({ error: "invalid_input" });

    const passwordHash = await hash(input.data.password);
    const id = await rotateMailboxPassword(db, input.data.address, passwordHash);
    if (id === null) return reply.code(404).send({ error: "unknown_mailbox" });
    return reply.code(200).send({ id });
  });

  // Entrega de un mensaje a un buzón existente (OTP, notificaciones de premios, etc.).
  app.post("/internal/deliver", { preHandler: internal }, async (request, reply) => {
    const input = deliverSchema.safeParse(request.body);
    if (!input.success) return reply.code(400).send({ error: "invalid_input" });

    const id = await deliverMessage(db, input.data.to, input.data.subject, input.data.text);
    if (id === null) return reply.code(404).send({ error: "unknown_mailbox" });
    return reply.code(202).send({ id });
  });

  // --- API del webmail (cookie mail_sid) ---

  app.post("/api/session", { onRequest: sameOriginOnly("json") }, async (request, reply) => {
    const outcome = await attemptLogin(request);
    switch (outcome.kind) {
      case "ok":
        startSessionCookie(reply, outcome.token);
        return reply.code(204).send();
      case "rate_limited":
        return reply.header("retry-after", String(outcome.retryAfter)).code(429).send({ error: "rate_limited" });
      case "invalid":
        return reply.code(400).send({ error: "invalid_input" });
      case "credentials":
        return reply.code(401).send({ error: "invalid_credentials" });
    }
  });

  app.post("/api/logout", { onRequest: sameOriginOnly("json") }, async (request, reply) => {
    await endSession(request, reply);
    return reply.code(204).send();
  });

  app.get("/api/messages", async (request, reply) => {
    const session = await currentSession(request);
    if (!session) return reply.code(401).send({ error: "unauthorized" });
    return { messages: await listMessages(db, session.mailboxId) };
  });

  app.get("/api/messages/:id", async (request, reply) => {
    const session = await currentSession(request);
    if (!session) return reply.code(401).send({ error: "unauthorized" });

    const id = messageIdSchema.safeParse((request.params as { id?: unknown }).id);
    if (!id.success) return reply.code(404).send({ error: "not_found" });

    // La propiedad se comprueba en la propia consulta: un mensaje ajeno es indistinguible de uno inexistente.
    const message = await readMessage(db, session.mailboxId, id.data);
    if (!message) return reply.code(404).send({ error: "not_found" });
    return message;
  });

  // --- webmail HTML renderizado en servidor ---

  app.get("/", async (request, reply) => {
    const session = await currentSession(request);
    if (!session) return sendHtml(reply, 200, renderLogin());
    return sendHtml(reply, 200, renderInbox(session.address, await listMessages(db, session.mailboxId)));
  });

  app.get("/login", async (_request, reply) => reply.redirect("/", 303));

  app.post("/login", { onRequest: sameOriginOnly("html") }, async (request, reply) => {
    const outcome = await attemptLogin(request);
    if (outcome.kind === "ok") {
      startSessionCookie(reply, outcome.token);
      return reply.redirect("/", 303);
    }
    if (outcome.kind === "rate_limited") reply.header("retry-after", String(outcome.retryAfter));
    const status = outcome.kind === "rate_limited" ? 429 : outcome.kind === "invalid" ? 400 : 401;
    return sendHtml(reply, status, renderLogin(NOTICE_BY_OUTCOME[outcome.kind]));
  });

  app.post("/logout", { onRequest: sameOriginOnly("html") }, async (request, reply) => {
    await endSession(request, reply);
    return reply.redirect("/", 303);
  });

  app.get("/messages/:id", async (request, reply) => {
    const session = await currentSession(request);
    if (!session) return reply.redirect("/", 303);

    const notFound = () =>
      sendHtml(reply, 404, renderNotice("Mensaje no encontrado", "Ese mensaje no existe en tu buzón.", session.address));

    const id = messageIdSchema.safeParse((request.params as { id?: unknown }).id);
    if (!id.success) return notFound();
    const message = await readMessage(db, session.mailboxId, id.data);
    if (!message) return notFound();
    return sendHtml(reply, 200, renderMessage(session.address, message));
  });

  return app;
}
