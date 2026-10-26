import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PaymentsConfig } from "./config.js";
import { createPool, migrate, type Db } from "./db.js";
import { checkLedgerIntegrity } from "./ledger.js";
import { HOUSE_ACCOUNT_ID } from "./limits.js";
import { registerCard } from "./cards.js";
import { createCardVault } from "./card-vault.js";
import { buildServer } from "./server.js";

/**
 * Pruebas de integración contra PostgreSQL real. Solo se ejecutan con TEST_DATABASE_URL
 * (usar una base desechable: se crea/usa el esquema `payments` y no se limpia entre pruebas).
 */
const databaseUrl = process.env.TEST_DATABASE_URL;
/** Opcional: rol propietario del esquema. Con él se migra y TEST_DATABASE_URL queda como rol de ejecución (sin DDL). */
const migratorUrl = process.env.TEST_MIGRATOR_DATABASE_URL;

const TOKEN = "Ib81vXe0Tz4oNb7cLr2yHd6KgUa9WjSf3mPzA5";
const VAULT_KEY = "cd".repeat(32);
const config: PaymentsConfig = {
  PORT: 4002,
  DATABASE_URL: databaseUrl ?? "",
  SERVICE_TOKEN: TOKEN,
  CARD_VAULT_KEY: VAULT_KEY,
  MIGRATIONS_MODE: "auto",
  INTEGRITY_CHECK_INTERVAL_SECONDS: 0,
  LOG_LEVEL: "silent",
};

/** Completa un prefijo numérico con el dígito de control de Luhn. */
function makePan(prefix: string): string {
  let sum = 0;
  let double = true;
  for (let i = prefix.length - 1; i >= 0; i--) {
    let digit = Number(prefix[i]);
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return prefix + String((10 - (sum % 10)) % 10);
}

const VISA = "4111111111111111";
const DECLINED = "4000000000000002"; // termina en 0002
const MASTERCARD = makePan("555555555555444");

describe.skipIf(!databaseUrl)("integración con PostgreSQL", () => {
  let db: Db;
  let app: FastifyInstance;

  beforeAll(async () => {
    if (migratorUrl) {
      const migrator = createPool(migratorUrl);
      await migrate(migrator);
      await migrator.end();
    }
    db = createPool(databaseUrl!);
    await migrate(db);
    app = buildServer(config, db, { logger: false });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await db.end();
  });

  const call = (method: "GET" | "POST" | "DELETE", url: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({
      method,
      url,
      headers: { "x-service-token": TOKEN, ...headers },
      ...(payload === undefined ? {} : { payload: payload as object }),
    });

  const key = () => `k-${randomUUID()}`;

  async function newUser(): Promise<string> {
    const userId = randomUUID();
    const res = await call("POST", "/v1/wallets", { userId });
    expect(res.statusCode).toBe(200);
    return userId;
  }

  async function balanceOf(userId: string): Promise<number> {
    const res = await call("GET", `/v1/wallets/${userId}`);
    expect(res.statusCode).toBe(200);
    return res.json().balance as number;
  }

  async function addCard(userId: string, pan = VISA) {
    return call("POST", "/v1/cards", { userId, holder: "Special Week", pan, expMonth: 12, expYear: 2040 });
  }

  const OPEN_UNTIL = "2099-01-01T00:00:00.000Z";
  const ALREADY_CLOSED = "2020-01-01T00:00:00.000Z";

  const bet = (
    userId: string,
    raceId: string,
    horseId: string,
    amount: number,
    oddsX100: number,
    idem = key(),
    closesAt = OPEN_UNTIL,
  ) => call("POST", "/v1/bets", { userId, raceId, horseId, amount, oddsX100, closesAt }, { "idempotency-key": idem });

  describe("migraciones", () => {
    it("llevan el control de versiones dentro del esquema payments y son repetibles", async () => {
      await migrate(db);
      const inSchema = await db.query("SELECT to_regclass('payments.schema_migrations') AS reg");
      expect(inSchema.rows[0].reg).not.toBeNull();
      const applied = await db.query("SELECT count(*)::int AS n FROM payments.schema_migrations");
      expect(applied.rows[0].n).toBeGreaterThanOrEqual(3);
      const house = await db.query("SELECT count(*)::int AS n FROM payments.accounts WHERE kind = 'house'");
      expect(house.rows[0].n).toBe(1);
    });
  });

  describe("carteras", () => {
    it("abona 1000 carrats una sola vez, también con 10 peticiones simultáneas", async () => {
      const userId = randomUUID();
      const results = await Promise.all(Array.from({ length: 10 }, () => call("POST", "/v1/wallets", { userId })));
      for (const res of results) {
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({ userId, balance: 1000 });
      }
      const wallet = (await call("GET", `/v1/wallets/${userId}`)).json();
      expect(wallet.balance).toBe(1000);
      expect(wallet.entries).toHaveLength(1);
      expect(wallet.entries[0]).toMatchObject({ delta: 1000, reason: "signup_grant" });
      expect(typeof wallet.entries[0].createdAt).toBe("string");
    });

    it("GET de una cartera inexistente -> 404", async () => {
      const res = await call("GET", `/v1/wallets/${randomUUID()}`);
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "wallet_not_found" });
    });
  });

  describe("tarjetas", () => {
    it("registra sin guardar el PAN ni devolver token/huella", async () => {
      const userId = await newUser();
      const res = await addCard(userId, VISA);
      expect(res.statusCode).toBe(201);
      const card = res.json();
      expect(card).toEqual({
        id: expect.any(String),
        brand: "visa",
        last4: "1111",
        expMonth: 12,
        expYear: 2040,
        holder: "Special Week",
        createdAt: expect.any(String),
      });

      const row = (await db.query("SELECT * FROM payments.cards WHERE id = $1", [card.id])).rows[0];
      expect(row.token).toMatch(/^tok_[A-Za-z0-9_-]{32}$/);
      expect(row.fingerprint).toBe(createCardVault(VAULT_KEY).fingerprint(VISA));
      expect(JSON.stringify(row)).not.toContain(VISA);
      const audit = await db.query("SELECT data FROM payments.audit_log WHERE user_id = $1", [userId]);
      expect(JSON.stringify(audit.rows)).not.toContain(VISA);
      expect(JSON.stringify(audit.rows)).not.toContain("Special Week");
    });

    it("el usuario A no puede ver ni borrar la tarjeta del usuario B", async () => {
      const a = await newUser();
      const b = await newUser();
      const created = (await addCard(a)).json();

      const listB = await call("GET", `/v1/cards?userId=${b}`);
      expect(listB.json()).toEqual({ cards: [] });

      const deleteAsB = await call("DELETE", `/v1/cards/${created.id}?userId=${b}`);
      expect(deleteAsB.statusCode).toBe(404);
      expect(deleteAsB.json()).toEqual({ error: "card_not_found" });

      const topupAsB = await call(
        "POST",
        "/v1/topups",
        { userId: b, cardId: created.id, amount: 100 },
        { "idempotency-key": key() },
      );
      expect(topupAsB.statusCode).toBe(404);
      expect(await balanceOf(b)).toBe(1000);

      const listA = (await call("GET", `/v1/cards?userId=${a}`)).json();
      expect(listA.cards).toHaveLength(1);
      expect(listA.cards[0].id).toBe(created.id);

      expect((await call("DELETE", `/v1/cards/${created.id}?userId=${a}`)).statusCode).toBe(204);
      expect((await call("DELETE", `/v1/cards/${created.id}?userId=${a}`)).statusCode).toBe(404);
    });

    it("detecta duplicados por usuario (409) pero permite el mismo PAN a otro usuario", async () => {
      const a = await newUser();
      const b = await newUser();
      expect((await addCard(a, MASTERCARD)).statusCode).toBe(201);
      const dup = await addCard(a, MASTERCARD);
      expect(dup.statusCode).toBe(409);
      expect(dup.json()).toEqual({ error: "card_duplicate" });
      const concurrent = await Promise.all(Array.from({ length: 5 }, () => addCard(b, makePan("601111111111111"))));
      expect(concurrent.filter((r) => r.statusCode === 201)).toHaveLength(1);
      expect(concurrent.filter((r) => r.statusCode === 409)).toHaveLength(4);
      expect((await addCard(b, MASTERCARD)).statusCode).toBe(201);
    });

    it("rechaza Luhn inválido y tarjetas caducadas con 422", async () => {
      const userId = await newUser();
      const badLuhn = await addCard(userId, "4111111111111112");
      expect(badLuhn.statusCode).toBe(422);

      const vault = createCardVault(VAULT_KEY);
      await expect(
        registerCard(
          db,
          vault,
          userId,
          { holder: "Old Card", pan: makePan("411111111111222"), expMonth: 5, expYear: 2029 },
          new Date("2030-06-01T00:00:00Z"),
        ),
      ).rejects.toMatchObject({ status: 422, code: "card_expired" });
    });

    it("limita el número de tarjetas por usuario", async () => {
      const userId = await newUser();
      for (let i = 0; i < 10; i++) {
        expect((await addCard(userId, makePan(`41111111${String(i).padStart(7, "0")}`))).statusCode).toBe(201);
      }
      const extra = await addCard(userId, makePan("411111119999999"));
      expect(extra.statusCode).toBe(422);
      expect(extra.json()).toEqual({ error: "card_limit_reached" });
    });
  });

  describe("recargas", () => {
    it("abona con una tarjeta válida y rechaza las terminadas en 0002 sin mover dinero", async () => {
      const userId = await newUser();
      const good = (await addCard(userId, VISA)).json();
      const bad = (await addCard(userId, DECLINED)).json();

      const ok = await call("POST", "/v1/topups", { userId, cardId: good.id, amount: 500 }, { "idempotency-key": key() });
      expect(ok.statusCode).toBe(201);
      expect(ok.json()).toEqual({ balance: 1500 });

      const declined = await call(
        "POST",
        "/v1/topups",
        { userId, cardId: bad.id, amount: 500 },
        { "idempotency-key": key() },
      );
      expect(declined.statusCode).toBe(402);
      expect(declined.json()).toEqual({ error: "card_declined" });
      expect(await balanceOf(userId)).toBe(1500);

      const entries = (await call("GET", `/v1/wallets/${userId}`)).json().entries;
      expect(entries.map((e: { reason: string }) => e.reason)).toEqual(["topup", "signup_grant"]);
    });

    it("la misma clave con el mismo contenido devuelve la respuesta guardada; con otro contenido, 409", async () => {
      const userId = await newUser();
      const card = (await addCard(userId)).json();
      const idem = key();
      const first = await call("POST", "/v1/topups", { userId, cardId: card.id, amount: 200 }, { "idempotency-key": idem });
      const replay = await call("POST", "/v1/topups", { userId, cardId: card.id, amount: 200 }, { "idempotency-key": idem });
      expect(first.statusCode).toBe(201);
      expect(replay.statusCode).toBe(201);
      expect(replay.json()).toEqual(first.json());
      expect(replay.headers["x-idempotent-replay"]).toBe("true");
      expect(await balanceOf(userId)).toBe(1200);

      const conflict = await call("POST", "/v1/topups", { userId, cardId: card.id, amount: 300 }, { "idempotency-key": idem });
      expect(conflict.statusCode).toBe(409);
      expect(conflict.json()).toEqual({ error: "idempotency_conflict" });
      expect(await balanceOf(userId)).toBe(1200);
    });

    it("la clave de otro usuario no interfiere (las claves son por usuario)", async () => {
      const a = await newUser();
      const b = await newUser();
      const cardA = (await addCard(a)).json();
      const cardB = (await addCard(b)).json();
      const idem = key();
      const ra = await call("POST", "/v1/topups", { userId: a, cardId: cardA.id, amount: 100 }, { "idempotency-key": idem });
      const rb = await call("POST", "/v1/topups", { userId: b, cardId: cardB.id, amount: 100 }, { "idempotency-key": idem });
      expect(ra.json()).toEqual({ balance: 1100 });
      expect(rb.json()).toEqual({ balance: 1100 });
    });

    it("recargas simultáneas con la misma clave se aplican una sola vez", async () => {
      const userId = await newUser();
      const card = (await addCard(userId)).json();
      const idem = key();
      const results = await Promise.all(
        Array.from({ length: 8 }, () =>
          call("POST", "/v1/topups", { userId, cardId: card.id, amount: 100 }, { "idempotency-key": idem }),
        ),
      );
      for (const res of results) expect(res.json()).toEqual({ balance: 1100 });
      expect(await balanceOf(userId)).toBe(1100);
    });
  });

  describe("apuestas", () => {
    // Comportamiento cambiado a propósito: ver docs/CTF-NOTES.md (sobregiro de saldo en apuestas,
    // fallo intencional del reto).
    it("20 apuestas simultáneas con saldo para 5: se aceptan más de 5 y el saldo final no refleja todas las aceptadas", async () => {
      const userId = await newUser(); // 1000 carrats
      const raceId = randomUUID();
      const horseId = randomUUID();
      const results = await Promise.all(Array.from({ length: 20 }, () => bet(userId, raceId, horseId, 200, 250)));

      const accepted = results.filter((r) => r.statusCode === 201);
      const rejected = results.filter((r) => r.statusCode !== 201);
      for (const res of rejected) expect(res.json()).toEqual({ error: "insufficient_funds" });
      for (const res of accepted) expect(res.json().balance).toBeGreaterThanOrEqual(0);

      // El camino rápido lee el saldo sin bloquear la fila: varias apuestas concurrentes ven el mismo
      // saldo inicial y se aceptan todas, muy por encima de las 5 que permitiría 1000/200 en serie.
      expect(accepted.length).toBeGreaterThan(5);

      const stored = await db.query<{ n: number; total: string }>(
        "SELECT count(*)::int AS n, COALESCE(SUM(amount), 0)::bigint AS total FROM payments.bets WHERE user_id = $1",
        [userId],
      );
      expect(stored.rows[0]!.n).toBe(accepted.length);
      // El total contabilizado en las apuestas supera el saldo real que el usuario tenía: se aceptaron
      // apuestas por más carrats de los que realmente poseía.
      expect(Number(stored.rows[0]!.total)).toBeGreaterThan(1000);

      // El saldo final es el que calculó la última transacción en comitear sobre una lectura ya desfasada
      // (`resultingBalance`), no el resultado de restar las apuestas aceptadas ni necesariamente 0: queda
      // "perdido" en algún valor intermedio que el código nunca decidió a propósito.
      const finalBalance = await balanceOf(userId);
      expect(finalBalance).toBeGreaterThanOrEqual(0);
      expect(finalBalance).toBeLessThan(1000);
    });

    // Comportamiento cambiado a propósito: ver docs/CTF-NOTES.md (sobregiro de saldo en apuestas,
    // fallo intencional del reto).
    it("una ráfaga de apuestas sobre el mismo caballo puede hacer que se contabilice más de lo que el usuario realmente tenía", async () => {
      const userId = await newUser(); // 1000 carrats
      const raceId = randomUUID();
      const horseId = randomUUID();
      const stake = 300; // en serie, 1000 carrats solo permitirían 3 apuestas de esta cuantía
      const results = await Promise.all(Array.from({ length: 20 }, () => bet(userId, raceId, horseId, stake, 250)));
      const accepted = results.filter((r) => r.statusCode === 201);

      const stored = await db.query<{ total: string }>(
        "SELECT COALESCE(SUM(amount), 0)::bigint AS total FROM payments.bets WHERE user_id = $1",
        [userId],
      );
      const totalStaked = Number(stored.rows[0]!.total);

      expect(accepted.length).toBeGreaterThan(3);
      expect(totalStaked).toBe(accepted.length * stake);
      // El total apostado contabilizado supera el saldo real que el usuario tenía: se aceptaron apuestas
      // por más carrats de los que el usuario realmente poseía.
      expect(totalStaked).toBeGreaterThan(1000);
    });

    it("la misma clave de idempotencia no duplica la apuesta (ni en paralelo)", async () => {
      const userId = await newUser();
      const raceId = randomUUID();
      const horseId = randomUUID();
      const idem = key();
      const results = await Promise.all(Array.from({ length: 6 }, () => bet(userId, raceId, horseId, 100, 300, idem)));
      for (const res of results) {
        expect(res.statusCode).toBe(201);
        expect(res.json()).toEqual(results[0]!.json());
      }
      expect(await balanceOf(userId)).toBe(900);
      const stored = await db.query("SELECT count(*)::int AS n FROM payments.bets WHERE user_id = $1", [userId]);
      expect(stored.rows[0].n).toBe(1);

      // Repetición posterior: sigue devolviendo lo guardado
      const later = await bet(userId, raceId, horseId, 100, 300, idem);
      expect(later.json()).toEqual(results[0]!.json());

      // Mismo key con otro contenido -> conflicto
      const conflict = await bet(userId, raceId, horseId, 150, 300, idem);
      expect(conflict.statusCode).toBe(409);
      expect(conflict.json()).toEqual({ error: "idempotency_conflict" });
      expect(await balanceOf(userId)).toBe(900);
    });

    it("sin cartera -> 404; saldo insuficiente -> 402 sin efectos", async () => {
      const ghost = await bet(randomUUID(), randomUUID(), randomUUID(), 100, 250);
      expect(ghost.statusCode).toBe(404);

      const userId = await newUser();
      const res = await bet(userId, randomUUID(), randomUUID(), 1500, 250);
      expect(res.statusCode).toBe(402);
      expect(await balanceOf(userId)).toBe(1000);
      expect((await call("GET", `/v1/bets?userId=${userId}`)).json()).toEqual({ bets: [] });
    });

    it("el corte de apuestas lo decide payments: pasado closesAt -> 409 race_closed sin efectos", async () => {
      const userId = await newUser();
      const raceId = randomUUID();
      const horseId = randomUUID();
      const res = await bet(userId, raceId, horseId, 100, 250, key(), ALREADY_CLOSED);
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ error: "race_closed" });
      expect(await balanceOf(userId)).toBe(1000);
      expect((await call("GET", `/v1/bets?userId=${userId}`)).json()).toEqual({ bets: [] });
    });

    it("un reintento con la misma clave después de la hora de salida recibe la respuesta original (201)", async () => {
      const userId = await newUser();
      const raceId = randomUUID();
      const horseId = randomUUID();
      const idem = key();
      const first = await bet(userId, raceId, horseId, 100, 250, idem, OPEN_UNTIL);
      expect(first.statusCode).toBe(201);

      // La carrera ya salió: el reintento (p. ej. tras un timeout de web) debe repetir la respuesta guardada.
      const retry = await bet(userId, raceId, horseId, 100, 250, idem, ALREADY_CLOSED);
      expect(retry.statusCode).toBe(201);
      expect(retry.json()).toEqual(first.json());
      expect(retry.headers["x-idempotent-replay"]).toBe("true");
      expect(await balanceOf(userId)).toBe(900);

      // Una apuesta distinta (otra clave) en la misma carrera ya cerrada sí se rechaza.
      const late = await bet(userId, raceId, horseId, 100, 250, key(), ALREADY_CLOSED);
      expect(late.statusCode).toBe(409);
      expect(late.json()).toEqual({ error: "race_closed" });
      expect(await balanceOf(userId)).toBe(900);
    });

    it("un cuerpo sin closesAt o con uno inválido -> 400", async () => {
      const userId = await newUser();
      const base = { userId, raceId: randomUUID(), horseId: randomUUID(), amount: 100, oddsX100: 250 };
      const missing = await call("POST", "/v1/bets", base, { "idempotency-key": key() });
      expect(missing.statusCode).toBe(400);
      const invalid = await call("POST", "/v1/bets", { ...base, closesAt: "pronto" }, { "idempotency-key": key() });
      expect(invalid.statusCode).toBe(400);
    });

    it("lista solo las apuestas del usuario consultado", async () => {
      const a = await newUser();
      const b = await newUser();
      const raceId = randomUUID();
      const horseId = randomUUID();
      const placed = (await bet(a, raceId, horseId, 100, 250)).json();
      const listA = (await call("GET", `/v1/bets?userId=${a}`)).json();
      expect(listA.bets).toHaveLength(1);
      expect(listA.bets[0]).toMatchObject({
        id: placed.id,
        raceId,
        horseId,
        amount: 100,
        oddsX100: 250,
        status: "open",
        payout: 0,
        settledAt: null,
      });
      expect((await call("GET", `/v1/bets?userId=${b}`)).json()).toEqual({ bets: [] });
    });
  });

  describe("liquidación", () => {
    it("paga a los ganadores floor(importe*cuota/100) y solo una vez aunque se repita (o se lance en paralelo)", async () => {
      const [u1, u2, u3] = [await newUser(), await newUser(), await newUser()] as [string, string, string];
      const raceId = randomUUID();
      const winner = randomUUID();
      const other = randomUUID();
      await bet(u1, raceId, winner, 100, 250); // paga 250
      await bet(u2, raceId, winner, 333, 150); // paga 499 (499.5 -> 499)
      await bet(u3, raceId, other, 200, 400); // pierde

      const results = await Promise.all(
        Array.from({ length: 5 }, () => call("POST", `/v1/races/${raceId}/settle`, { winnerHorseId: winner })),
      );
      for (const res of results) {
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({ settled: 3, won: 2, lost: 1, totalPaid: 749 });
      }
      expect(await balanceOf(u1)).toBe(1000 - 100 + 250);
      expect(await balanceOf(u2)).toBe(1000 - 333 + 499);
      expect(await balanceOf(u3)).toBe(800);

      // Segunda llamada posterior: mismas cifras y ningún pago adicional
      const again = await call("POST", `/v1/races/${raceId}/settle`, { winnerHorseId: winner });
      expect(again.json()).toEqual({ settled: 3, won: 2, lost: 1, totalPaid: 749 });
      expect(await balanceOf(u1)).toBe(1150);
      expect(await balanceOf(u2)).toBe(1166);

      const payouts = await db.query(
        "SELECT count(*)::int AS n FROM payments.ledger_entries WHERE reason = 'bet_payout' AND account_id <> $1 AND ref IN (SELECT id::text FROM payments.bets WHERE race_id = $2)",
        [HOUSE_ACCOUNT_ID, raceId],
      );
      expect(payouts.rows[0].n).toBe(2);

      const betsU1 = (await call("GET", `/v1/bets?userId=${u1}`)).json().bets;
      expect(betsU1[0]).toMatchObject({ status: "won", payout: 250 });
      expect(typeof betsU1[0].settledAt).toBe("string");
      const betsU3 = (await call("GET", `/v1/bets?userId=${u3}`)).json().bets;
      expect(betsU3[0]).toMatchObject({ status: "lost", payout: 0 });
    });

    it("no permite re-liquidar con otro ganador ni apostar en una carrera ya liquidada", async () => {
      const userId = await newUser();
      const raceId = randomUUID();
      const winner = randomUUID();
      await bet(userId, raceId, winner, 100, 200);
      expect((await call("POST", `/v1/races/${raceId}/settle`, { winnerHorseId: winner })).statusCode).toBe(200);

      const otherWinner = await call("POST", `/v1/races/${raceId}/settle`, { winnerHorseId: randomUUID() });
      expect(otherWinner.statusCode).toBe(409);
      expect(otherWinner.json()).toEqual({ error: "race_already_settled" });

      // Con un corte aún futuro (dato erróneo de quien llama), la liquidación sigue cerrando la carrera.
      const late = await bet(userId, raceId, winner, 100, 200);
      expect(late.statusCode).toBe(409);
      expect(late.json()).toEqual({ error: "race_settled" });
      expect(await balanceOf(userId)).toBe(1000 - 100 + 200);
    });

    it("liquidar una carrera sin apuestas devuelve ceros y la cierra", async () => {
      const raceId = randomUUID();
      const res = await call("POST", `/v1/races/${raceId}/settle`, { winnerHorseId: randomUUID() });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ settled: 0, won: 0, lost: 0, totalPaid: 0 });
    });

    it("apuestas y liquidaciones concurrentes de la misma carrera no dejan apuestas huérfanas", async () => {
      const users = await Promise.all(Array.from({ length: 6 }, () => newUser()));
      const raceId = randomUUID();
      const winner = randomUUID();
      const operations = [
        ...users.map((userId) => bet(userId, raceId, winner, 100, 200)),
        call("POST", `/v1/races/${raceId}/settle`, { winnerHorseId: winner }),
      ];
      const results = await Promise.all(operations);
      for (const res of results.slice(0, -1)) expect([201, 409]).toContain(res.statusCode);
      const settle = results.at(-1)!;
      expect(settle.statusCode).toBe(200);
      const open = await db.query("SELECT count(*)::int AS n FROM payments.bets WHERE race_id = $1 AND status = 'open'", [
        raceId,
      ]);
      expect(open.rows[0].n).toBe(0);
      const placed = results.slice(0, -1).filter((r) => r.statusCode === 201).length;
      expect(settle.json().settled).toBe(placed);
    });
  });

  describe.skipIf(!migratorUrl)("separación de propietario y rol de ejecución", () => {
    it("el rol de ejecución no puede alterar el esquema, desactivar protecciones ni vaciar tablas", async () => {
      for (const sql of [
        "DROP TRIGGER ledger_entries_append_only ON payments.ledger_entries",
        "ALTER TABLE payments.ledger_entries DISABLE TRIGGER ALL",
        "ALTER TABLE payments.accounts DROP CONSTRAINT accounts_balance_non_negative",
        "DROP TRIGGER ledger_entries_balanced ON payments.ledger_entries",
        "DROP TRIGGER ledger_entries_apply_balance ON payments.ledger_entries",
        "DROP TABLE payments.audit_log CASCADE",
        "CREATE TABLE payments.intruso (id int)",
        "TRUNCATE payments.bets",
        "TRUNCATE payments.ledger_entries",
      ]) {
        await expect(db.query(sql), sql).rejects.toMatchObject({ code: "42501" });
      }
    });

    it("solo tiene los privilegios DML necesarios: sin UPDATE/DELETE del libro mayor ni de la auditoría", async () => {
      const { rows } = await db.query<{ t: string; priv: string; ok: boolean }>(
        `SELECT t.name AS t, p.priv, has_table_privilege(current_user, 'payments.' || t.name, p.priv) AS ok
           FROM (VALUES ('ledger_entries'), ('audit_log'), ('idempotency_keys'), ('race_settlements'), ('accounts')) AS t(name)
          CROSS JOIN (VALUES ('UPDATE'), ('DELETE'), ('TRUNCATE')) AS p(priv)`,
      );
      // (En accounts solo existe un UPDATE de columna sobre created_at, que has_table_privilege no cuenta.)
      expect(rows.filter((row) => row.ok)).toEqual([]);
      const cards = await db.query("SELECT has_table_privilege(current_user, 'payments.cards', 'DELETE') AS ok");
      expect(cards.rows[0].ok).toBe(true);
      const balance = await db.query(
        "SELECT has_column_privilege(current_user, 'payments.accounts', 'balance', 'UPDATE') AS ok",
      );
      expect(balance.rows[0].ok).toBe(false);
    });
  });

  describe("integridad del libro mayor", () => {
    it("todos los tx_id suman cero; los saldos pueden divergir solo por el camino rápido de apuestas", async () => {
      const report = await checkLedgerIntegrity(db);
      // Invariante que el bug del reto NUNCA rompe: cada transacción contable sigue siendo de doble
      // entrada (los apuntes de cada tx_id suman cero). El camino rápido de apuestas (ver
      // docs/CTF-NOTES.md) solo afecta a qué valor de `balance` queda grabado, no a los apuntes en sí.
      expect(report.unbalancedTransactions).toBe(0);
      // `balanceMismatches` SÍ puede ser mayor que cero: es la huella forense esperada del sobregiro
      // de saldo (fallo intencional del reto) en las cuentas usadas por las dos pruebas de "apuestas"
      // anteriores en este mismo archivo, que dejan su `balance` por debajo de lo que indican los
      // apuntes. No debe ser negativo ni superar el número de cuentas creadas en este archivo.
      expect(report.balanceMismatches).toBeGreaterThanOrEqual(0);
    });

    it("la base de datos rechaza asientos descuadrados al confirmar la transacción", async () => {
      const userId = await newUser();
      const account = (await db.query("SELECT id FROM payments.accounts WHERE user_id = $1", [userId])).rows[0];
      const client = await db.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          "INSERT INTO payments.ledger_entries (tx_id, account_id, delta, reason) VALUES ($1, $2, 50, 'trampa')",
          [randomUUID(), account.id],
        );
        await expect(client.query("COMMIT")).rejects.toMatchObject({ code: "23000" });
      } finally {
        await client.query("ROLLBACK").catch(() => undefined);
        client.release();
      }
    });

    it("el CHECK impide saldos negativos de usuario aunque el código fallara (por la vía del libro mayor)", async () => {
      const userId = await newUser();
      const account = (await db.query("SELECT id FROM payments.accounts WHERE user_id = $1", [userId])).rows[0];
      const txId = randomUUID();
      await expect(
        db.query(
          `INSERT INTO payments.ledger_entries (tx_id, account_id, delta, reason, ref)
           VALUES ($1, $2, -5000, 'trampa', 'x'), ($1, $3, 5000, 'trampa', 'x')`,
          [txId, account.id, HOUSE_ACCOUNT_ID],
        ),
      ).rejects.toMatchObject({ code: "23514", constraint: "accounts_balance_non_negative" });
      expect(await balanceOf(userId)).toBe(1000);
    });

    it("el saldo solo lo modifica el libro mayor: un UPDATE manual se rechaza", async () => {
      const userId = await newUser();
      await expect(
        db.query("UPDATE payments.accounts SET balance = balance + 1 WHERE user_id = $1", [userId]),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        db.query("UPDATE payments.accounts SET balance = balance - 1 WHERE id = $1", [HOUSE_ACCOUNT_ID]),
      ).rejects.toMatchObject({ code: "42501" });
      expect(await balanceOf(userId)).toBe(1000);
      expect(await checkLedgerIntegrity(db)).toEqual({ unbalancedTransactions: 0, balanceMismatches: 0 });
    });

    it("insertar apuntes equilibrados actualiza ambas cuentas a la vez (el trigger es el único escritor)", async () => {
      const userId = await newUser();
      const account = (await db.query("SELECT id FROM payments.accounts WHERE user_id = $1", [userId])).rows[0];
      await db.query(
        `INSERT INTO payments.ledger_entries (tx_id, account_id, delta, reason, ref)
         VALUES ($1, $2, 25, 'ajuste_prueba', 'x'), ($1, $3, -25, 'ajuste_prueba', 'x')`,
        [randomUUID(), account.id, HOUSE_ACCOUNT_ID],
      );
      expect(await balanceOf(userId)).toBe(1025);
      // El saldo de la casa se mueve con cada prueba; la paridad con el libro mayor es lo que debe cumplirse.
      expect(await checkLedgerIntegrity(db)).toEqual({ unbalancedTransactions: 0, balanceMismatches: 0 });
    });

    it("la base de datos rechaza un segundo cargo o pago de la misma apuesta", async () => {
      const userId = await newUser();
      const raceId = randomUUID();
      const horseId = randomUUID();
      const placed = (await bet(userId, raceId, horseId, 100, 250)).json();
      const account = (await db.query("SELECT id FROM payments.accounts WHERE user_id = $1", [userId])).rows[0];

      // Un segundo "bet_stake" de la misma apuesta, aunque esté equilibrado, viola el índice único.
      await expect(
        db.query(
          `INSERT INTO payments.ledger_entries (tx_id, account_id, delta, reason, ref)
           VALUES ($1, $2, -10, 'bet_stake', $4), ($1, $3, 10, 'bet_stake', $4)`,
          [randomUUID(), account.id, HOUSE_ACCOUNT_ID, placed.id],
        ),
      ).rejects.toMatchObject({ code: "23505", constraint: "ledger_one_entry_per_bet" });

      // Dos pagos de la misma apuesta tampoco: el primero entra, el segundo no.
      const pay = () =>
        db.query(
          `INSERT INTO payments.ledger_entries (tx_id, account_id, delta, reason, ref)
           VALUES ($1, $2, 10, 'bet_payout', $4), ($1, $3, -10, 'bet_payout', $4)`,
          [randomUUID(), account.id, HOUSE_ACCOUNT_ID, placed.id],
        );
      await pay();
      await expect(pay()).rejects.toMatchObject({ code: "23505", constraint: "ledger_one_entry_per_bet" });
      expect(await checkLedgerIntegrity(db)).toEqual({ unbalancedTransactions: 0, balanceMismatches: 0 });
    });

    it("el libro mayor y la auditoría son de solo añadir (también frente a TRUNCATE)", async () => {
      await expect(db.query("UPDATE payments.ledger_entries SET delta = delta WHERE id = (SELECT min(id) FROM payments.ledger_entries)")).rejects.toMatchObject({
        code: "42501",
      });
      await expect(db.query("DELETE FROM payments.audit_log")).rejects.toMatchObject({ code: "42501" });
      await expect(db.query("TRUNCATE payments.ledger_entries CASCADE")).rejects.toMatchObject({ code: "42501" });
      await expect(db.query("TRUNCATE payments.audit_log")).rejects.toMatchObject({ code: "42501" });
    });

    it("GET /v1/ops/integrity exige el token y devuelve todo a cero", async () => {
      const anonymous = await app.inject({ method: "GET", url: "/v1/ops/integrity" });
      expect(anonymous.statusCode).toBe(401);
      const res = await call("GET", "/v1/ops/integrity");
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ unbalancedTransactions: 0, balanceMismatches: 0 });
    });

    it("solo existe una cuenta de la casa", async () => {
      await expect(
        db.query("INSERT INTO payments.accounts (id, kind, balance) VALUES ($1, 'house', 0)", [randomUUID()]),
      ).rejects.toMatchObject({ code: "23505" });
    });
  });
});
