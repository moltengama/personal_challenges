import helmet from "@fastify/helmet";
import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import { requireServiceToken } from "./auth.js";
import { createCardVault } from "./card-vault.js";
import type { PaymentsConfig } from "./config.js";
import type { Db } from "./db.js";
import { AppError, isOverdraft, pgErrorInfo } from "./errors.js";
import { registerRoutes } from "./routes.js";

/**
 * Campos que nunca deben aparecer en los logs. pino solo admite comodines de un nivel por `*`,
 * por eso se listan la raíz y hasta dos niveles de anidación (p. ej. `req.body.pan`).
 */
const SENSITIVE_FIELDS = ["pan", "holder", "password", "token", "cvv", "cardNumber"] as const;

export const LOG_REDACT_PATHS: readonly string[] = [
  ...SENSITIVE_FIELDS.flatMap((field) => [field, `*.${field}`, `*.*.${field}`]),
  'req.headers["x-service-token"]',
  "req.headers.authorization",
  "req.headers.cookie",
  'headers["x-service-token"]',
  "headers.authorization",
  "headers.cookie",
];

type LoggerOption = FastifyServerOptions["logger"];

export function loggerOptions(level: PaymentsConfig["LOG_LEVEL"], stream?: { write(chunk: string): void }): LoggerOption {
  return {
    level,
    redact: { paths: [...LOG_REDACT_PATHS], censor: "[REDACTED]" },
    ...(stream ? { stream } : {}),
  };
}

export interface BuildServerOptions {
  logger?: LoggerOption;
}

/** Traduce errores 4xx del propio framework (JSON mal formado, cuerpo enorme...) a códigos fijos. */
function frameworkErrorCode(status: number, fastifyCode: string): string {
  if (status === 413) return "payload_too_large";
  if (status === 415) return "unsupported_media_type";
  if (fastifyCode === "FST_ERR_CTP_INVALID_JSON_BODY") return "invalid_json";
  return "invalid_request";
}

export function buildServer(config: PaymentsConfig, db: Db, options: BuildServerOptions = {}): FastifyInstance {
  const app = Fastify({
    logger: options.logger ?? loggerOptions(config.LOG_LEVEL),
    bodyLimit: 32 * 1024,
    trustProxy: false,
  });
  const vault = createCardVault(config.CARD_VAULT_KEY);

  void app.register(helmet);

  // JSON estricto (rechaza __proto__/constructor) pero tolerando cuerpo vacío en peticiones sin datos (p. ej. DELETE).
  const defaultJsonParser = app.getDefaultJsonParser("error", "error");
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser("application/json", { parseAs: "string" }, (request, body, done) => {
    const text = typeof body === "string" ? body : body.toString("utf8");
    if (text === "") {
      done(null, undefined);
      return;
    }
    defaultJsonParser(request, text, done);
  });

  app.addHook("onSend", async (_request, reply) => {
    void reply.header("cache-control", "no-store");
  });

  app.setNotFoundHandler((_request, reply) => {
    void reply.code(404).send({ error: "not_found" });
  });

  // Respuestas de error: siempre { error: "<codigo>" }, sin trazas ni detalles internos.
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      void reply.code(error.status).send({ error: error.code });
      return;
    }
    if (isOverdraft(error)) {
      void reply.code(402).send({ error: "insufficient_funds" });
      return;
    }
    const { statusCode, code, name, message } = error as {
      statusCode?: unknown;
      code?: unknown;
      name?: unknown;
      message?: unknown;
    };
    if (typeof statusCode === "number" && statusCode >= 400 && statusCode < 500) {
      void reply.code(statusCode).send({ error: frameworkErrorCode(statusCode, String(code)) });
      return;
    }
    // Solo se registra lo imprescindible: el mensaje de un error de PostgreSQL podría incluir valores.
    const pg = pgErrorInfo(error);
    request.log.error(
      pg ? { pgCode: pg.code, constraint: pg.constraint } : { errorName: String(name), errorMessage: String(message) },
      "error interno",
    );
    void reply.code(500).send({ error: "internal_error" });
  });

  app.get("/health", async () => ({ status: "ok", service: "payments" }));

  // Todo lo que cuelga de /v1 es interno: solo `web` puede llamarlo, con el token de servicio.
  // Se comprueba en onRequest, antes de leer y parsear el cuerpo.
  void app.register(
    async (v1) => {
      v1.addHook("onRequest", requireServiceToken(config.SERVICE_TOKEN));
      registerRoutes(v1, { db, vault });
    },
    { prefix: "/v1" },
  );

  return app;
}
