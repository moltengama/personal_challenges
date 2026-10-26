import { beforeEach, describe, expect, it, vi } from "vitest";

const getSessionFromRequest = vi.fn();
const query = vi.fn();
const placeBet = vi.fn();

vi.mock("@/lib/session", () => ({ getSessionFromRequest: (req: Request) => getSessionFromRequest(req) }));
vi.mock("@/lib/env", () => ({
  getEnv: () => ({ APP_ORIGIN: "https://marusensky.example", TRUST_PROXY_HOPS: 1 }),
  env: { PAYMENTS_URL: "http://payments.test", PAYMENTS_SERVICE_TOKEN: "x" },
}));
vi.mock("@/lib/db", () => ({ db: { query: (...args: unknown[]) => query(...args) } }));
vi.mock("@/lib/payments-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/payments-client")>("@/lib/payments-client");
  return { ...actual, placeBet: (...args: unknown[]) => placeBet(...args) };
});
vi.mock("@/components/payments/bet-history", () => ({ getBetHistory: vi.fn() }));
vi.mock("@/components/payments/http", async () => {
  const actual = await vi.importActual<typeof import("@/components/payments/http")>("@/components/payments/http");
  return { ...actual, enforceLimit: async () => null };
});

const { POST } = await import("./route");
const { PaymentsError } = await import("@/lib/payments-client");

const USER = "11111111-1111-4111-8111-111111111111";
const RACE = "33333333-3333-4333-8333-333333333333";
const HORSE = "44444444-4444-4444-8444-444444444444";
const KEY = "55555555-5555-4555-8555-555555555555";
const SESSION = {
  id: "S".repeat(43),
  userId: USER,
  username: "misaki",
  email: "misaki@umamail.local",
  csrfToken: "c".repeat(43),
};

function request(headers: Record<string, string> = { "idempotency-key": KEY }, body: unknown = { raceId: RACE, horseId: HORSE, amount: 100 }) {
  return new Request("https://marusensky.example/api/bets", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://marusensky.example",
      "x-csrf-token": SESSION.csrfToken,
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

const call = (req: Request) => POST(req, { params: Promise.resolve({}) });
const STARTS_AT = new Date("2026-10-24T20:00:00.000Z");

beforeEach(() => {
  getSessionFromRequest.mockReset().mockResolvedValue(SESSION);
  query.mockReset();
  placeBet.mockReset();
});

describe("POST /api/bets", () => {
  it("pasa a payments la cuota y la hora de salida leídas de la base de datos", async () => {
    query.mockResolvedValue({ rows: [{ closes_at: STARTS_AT, odds_x100: 250 }] });
    placeBet.mockResolvedValue({ id: "b1", status: "open", amount: 100, oddsX100: 250, balance: 900 });

    const response = await call(request());
    expect(response.status).toBe(201);
    expect(placeBet).toHaveBeenCalledWith(
      { userId: USER, raceId: RACE, horseId: HORSE, amount: 100, oddsX100: 250, closesAt: "2026-10-24T20:00:00.000Z" },
      KEY,
    );
  });

  it("no responde race_closed por su cuenta: delega el corte en payments (reintento tras timeout)", async () => {
    // La carrera ya salió y está cerrada, pero payments puede conocer la clave y repetir el 201 original.
    query.mockResolvedValue({ rows: [{ closes_at: new Date(0), odds_x100: 250 }] });
    placeBet.mockResolvedValue({ id: "b1", status: "open", amount: 100, oddsX100: 250, balance: 900 });

    const response = await call(request());
    expect(response.status).toBe(201);
    expect(placeBet).toHaveBeenCalledTimes(1);
    expect(placeBet.mock.calls[0]?.[0]).toMatchObject({ closesAt: "1970-01-01T00:00:00.000Z" });
  });

  it("la consulta fija el corte en el pasado cuando la carrera ya no está abierta y no usa la hora del navegador", async () => {
    query.mockResolvedValue({ rows: [{ closes_at: STARTS_AT, odds_x100: 250 }] });
    placeBet.mockResolvedValue({ id: "b1", status: "open", amount: 100, oddsX100: 250, balance: 900 });
    await call(request());
    const sql = String(query.mock.calls[0]?.[0]);
    expect(sql).toMatch(/CASE WHEN r\.status = 'open' THEN r\.starts_at ELSE 'epoch'::timestamptz END/);
    expect(sql).not.toMatch(/now\(\)/i);
    expect(query.mock.calls[0]?.[1]).toEqual([RACE, HORSE]);
  });

  it("traduce el 409 race_closed de payments", async () => {
    query.mockResolvedValue({ rows: [{ closes_at: STARTS_AT, odds_x100: 250 }] });
    placeBet.mockRejectedValue(new PaymentsError(409, "race_closed"));
    const response = await call(request());
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "race_closed" });
  });

  it("carrera o participante inexistente -> 404 sin llamar a payments", async () => {
    query.mockResolvedValue({ rows: [] });
    const response = await call(request());
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "race_not_found" });
    expect(placeBet).not.toHaveBeenCalled();
  });

  it("distingue clave de idempotencia ausente de mal formada", async () => {
    const missing = await call(request({}));
    expect(missing.status).toBe(400);
    expect(await missing.json()).toEqual({ error: "idempotency_key_required" });

    const malformed = await call(request({ "idempotency-key": "no-es-un-uuid" }));
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toEqual({ error: "idempotency_key_invalid" });
    expect(query).not.toHaveBeenCalled();
  });

  it("rechaza cuerpos con la cuota u otros campos del cliente", async () => {
    const response = await call(request({ "idempotency-key": KEY }, { raceId: RACE, horseId: HORSE, amount: 100, oddsX100: 9999 }));
    expect(response.status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });
});
