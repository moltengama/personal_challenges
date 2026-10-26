import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { PaymentsConfig } from "./config.js";
import type { Db } from "./db.js";
import { buildServer, loggerOptions } from "./server.js";

const TOKEN = "Tq81vXe0Tz4oNb7cLr2yHd6KgUa9WjSf3mPzA5";
const config: PaymentsConfig = {
  PORT: 4002,
  DATABASE_URL: "postgres://unused",
  SERVICE_TOKEN: TOKEN,
  CARD_VAULT_KEY: "ab".repeat(32),
  MIGRATIONS_MODE: "auto",
  INTEGRITY_CHECK_INTERVAL_SECONDS: 0,
  LOG_LEVEL: "silent",
};

const U = "3f2b8c1e-aaaa-4bbb-8ccc-123456789abc";
const R = "11111111-2222-4333-8444-555555555555";
const H = "99999999-8888-4777-8666-555555555555";
const CLOSES_AT = "2030-01-01T00:00:00.000Z";
const auth = { "x-service-token": TOKEN };

/** Base de datos de mentira: registra si se usó y responde "sin filas". */
function fakeDb(options: { failConnect?: boolean } = {}): { db: Db; queries: string[] } {
  const queries: string[] = [];
  const client = {
    query: async (sql: string) => {
      queries.push(sql);
      return { rowCount: 0, rows: [] };
    },
    release: () => undefined,
  };
  const db = {
    query: async (sql: string) => {
      queries.push(sql);
      return { rowCount: 0, rows: [] };
    },
    connect: async () => {
      if (options.failConnect) throw new Error("conexion rota password=hunter2");
      return client;
    },
  } as unknown as Db;
  return { db, queries };
}

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

function start(db: Db = fakeDb().db): FastifyInstance {
  app = buildServer(config, db, { logger: false });
  return app;
}

describe("autenticación de servicio", () => {
  it("/health es público", async () => {
    const res = await start().inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
  });

  it("rechaza /v1 sin token o con token incorrecto, antes de parsear el cuerpo", async () => {
    const server = start();
    for (const headers of [{}, { "x-service-token": "otro" }, { "x-service-token": TOKEN + "x" }]) {
      const res = await server.inject({
        method: "POST",
        url: "/v1/cards",
        headers: { ...headers, "content-type": "application/json" },
        payload: "{ esto no es json",
      });
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({ error: "unauthorized" });
    }
  });

  it("rutas desconocidas -> 404 con JSON { error }", async () => {
    const res = await start().inject({ method: "GET", url: "/v1/nada", headers: auth });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "not_found" });
  });

  it("las respuestas no son cacheables", async () => {
    const res = await start().inject({ method: "GET", url: "/health" });
    expect(res.headers["cache-control"]).toBe("no-store");
  });
});

describe("validación de entrada (no llega a la base de datos)", () => {
  const post = (url: string, payload: unknown, headers: Record<string, string> = {}) =>
    start().inject({ method: "POST", url, headers: { ...auth, ...headers }, payload: payload as object });

  it("apuesta con importe fuera de rango -> 400 invalid_request", async () => {
    const res = await post(
      "/v1/bets",
      { userId: U, raceId: R, horseId: H, amount: 5, oddsX100: 250, closesAt: CLOSES_AT },
      { "idempotency-key": "clave-de-prueba-1" },
    );
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "invalid_request" });
  });

  it("apuesta sin cabecera idempotency-key -> 400", async () => {
    const res = await post("/v1/bets", { userId: U, raceId: R, horseId: H, amount: 100, oddsX100: 250, closesAt: CLOSES_AT });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "idempotency_key_required" });
  });

  it("recarga con importe decimal o clave inválida -> 400", async () => {
    const decimal = await post(
      "/v1/topups",
      { userId: U, cardId: R, amount: 10.5 },
      { "idempotency-key": "clave-de-prueba-2" },
    );
    expect(decimal.statusCode).toBe(400);
    const badKey = await post("/v1/topups", { userId: U, cardId: R, amount: 100 }, { "idempotency-key": "corta" });
    expect(badKey.json()).toEqual({ error: "idempotency_key_invalid" });
  });

  it("parámetros que no son UUID -> 400", async () => {
    const server = start();
    const wallet = await server.inject({ method: "GET", url: "/v1/wallets/no-uuid", headers: auth });
    expect(wallet.statusCode).toBe(400);
    const cards = await server.inject({ method: "GET", url: "/v1/cards?userId=1%27%20OR%201%3D1", headers: auth });
    expect(cards.statusCode).toBe(400);
    const dupQuery = await server.inject({ method: "GET", url: `/v1/bets?userId=${U}&userId=${U}`, headers: auth });
    expect(dupQuery.statusCode).toBe(400);
    const settle = await server.inject({
      method: "POST",
      url: `/v1/races/${R}/settle`,
      headers: auth,
      payload: { winnerHorseId: "x" },
    });
    expect(settle.statusCode).toBe(400);
  });

  it("tarjeta inválida -> 422 invalid_card, sin devolver el PAN ni detalles", async () => {
    const pan = "4111111111111112"; // Luhn inválido
    const res = await post("/v1/cards", { userId: U, holder: "Special Week", pan, expMonth: 12, expYear: 2030 });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({ error: "invalid_card" });
    expect(res.body).not.toContain(pan);
  });

  it("JSON mal formado, tipo de contenido incorrecto y cuerpo enorme", async () => {
    const server = start();
    const malformed = await server.inject({
      method: "POST",
      url: "/v1/wallets",
      headers: { ...auth, "content-type": "application/json" },
      payload: "{ roto",
    });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json()).toEqual({ error: "invalid_json" });

    const text = await server.inject({
      method: "POST",
      url: "/v1/wallets",
      headers: { ...auth, "content-type": "application/xml" },
      payload: "<a/>",
    });
    expect(text.statusCode).toBe(415);
    expect(text.json()).toEqual({ error: "unsupported_media_type" });

    const huge = await server.inject({
      method: "POST",
      url: "/v1/wallets",
      headers: { ...auth, "content-type": "application/json" },
      payload: JSON.stringify({ userId: U, relleno: "x".repeat(40 * 1024) }),
    });
    expect(huge.statusCode).toBe(413);
    expect(huge.json()).toEqual({ error: "payload_too_large" });
  });

  it("rechaza __proto__ en el JSON", async () => {
    const res = await start().inject({
      method: "POST",
      url: "/v1/wallets",
      headers: { ...auth, "content-type": "application/json" },
      payload: `{"userId":"${U}","__proto__":{"admin":true}}`,
    });
    expect(res.statusCode).toBe(400);
  });
});

describe("DELETE con content-type JSON y cuerpo vacío", () => {
  it("se procesa (404 por tarjeta inexistente) en lugar de fallar al parsear", async () => {
    const { db } = fakeDb();
    const res = await start(db).inject({
      method: "DELETE",
      url: `/v1/cards/${R}?userId=${U}`,
      headers: { ...auth, "content-type": "application/json" },
    });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "card_not_found" });
  });
});

describe("errores internos", () => {
  it("un fallo de base de datos responde 500 genérico sin filtrar detalles", async () => {
    const { db } = fakeDb({ failConnect: true });
    const res = await start(db).inject({
      method: "POST",
      url: "/v1/wallets",
      headers: auth,
      payload: { userId: U },
    });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: "internal_error" });
    expect(res.body).not.toContain("hunter2");
  });
});

describe("redacción de logs", () => {
  function capture() {
    const lines: string[] = [];
    const stream = { write: (chunk: string) => void lines.push(chunk) };
    return { lines, stream };
  }

  it("oculta pan, holder, password y token en cualquier nivel razonable", async () => {
    const { lines, stream } = capture();
    app = buildServer(config, fakeDb().db, { logger: loggerOptions("info", stream) });
    await app.ready();
    app.log.info(
      {
        pan: "4111111111111111",
        holder: "SPECIAL WEEK",
        password: "hunter2hunter2",
        token: "tok_secreto",
        body: { pan: "5555555555554444", holder: "TAIKI SHUTTLE" },
        req: { body: { card: { pan: "378282246310005" } } },
        ok: "visible",
      },
      "prueba",
    );
    const output = lines.join("");
    for (const secret of [
      "4111111111111111",
      "SPECIAL WEEK",
      "hunter2hunter2",
      "tok_secreto",
      "5555555555554444",
      "TAIKI SHUTTLE",
      "378282246310005",
    ]) {
      expect(output).not.toContain(secret);
    }
    expect(output).toContain("[REDACTED]");
    expect(output).toContain("visible");
  });

  it("una petición con PAN no deja el PAN en los logs de petición ni de error", async () => {
    const { lines, stream } = capture();
    app = buildServer(config, fakeDb({ failConnect: true }).db, { logger: loggerOptions("info", stream) });
    const pan = "4242424242424242";
    await app.inject({
      method: "POST",
      url: "/v1/cards",
      headers: auth,
      payload: { userId: U, holder: "Gold Ship", pan, expMonth: 12, expYear: 2030 },
    });
    const output = lines.join("");
    expect(output.length).toBeGreaterThan(0);
    expect(output).not.toContain(pan);
    expect(output).not.toContain("Gold Ship");
    expect(output).not.toContain(TOKEN);
  });
});
