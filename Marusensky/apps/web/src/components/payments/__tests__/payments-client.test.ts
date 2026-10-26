import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({
  env: { PAYMENTS_URL: "http://payments.test:4000", PAYMENTS_SERVICE_TOKEN: "token-de-servicio-1234" },
}));

import {
  PaymentsError,
  addCard,
  deleteCard,
  ensureWallet,
  getWallet,
  listBets,
  listCards,
  placeBet,
  settleRace,
  toHttpError,
  topup,
} from "@/lib/payments-client";

const USER = "11111111-1111-4111-8111-111111111111";
const CARD = "22222222-2222-4222-8222-222222222222";
const RACE = "33333333-3333-4333-8333-333333333333";
const HORSE = "44444444-4444-4444-8444-444444444444";
const KEY = "55555555-5555-4555-8555-555555555555";
const PAN = "4242424242424242";
const CLOSES_AT = "2026-10-24T20:00:00.000Z";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function lastCall(): { url: string; init: RequestInit & { headers: Record<string, string> } } {
  const call = fetchMock.mock.calls.at(-1);
  if (!call) throw new Error("fetch no fue llamado");
  return { url: String(call[0]), init: call[1] as RequestInit & { headers: Record<string, string> } };
}

async function catchError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("se esperaba un error");
}

describe("cabeceras y petición", () => {
  it("envía token de servicio, JSON y timeout de 5 s", async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    fetchMock.mockResolvedValue(jsonResponse({ userId: USER, balance: 1000 }));

    const wallet = await ensureWallet(USER);

    expect(wallet).toEqual({ userId: USER, balance: 1000 });
    const { url, init } = lastCall();
    expect(url).toBe("http://payments.test:4000/v1/wallets");
    expect(init.method).toBe("POST");
    expect(init.headers["x-service-token"]).toBe("token-de-servicio-1234");
    expect(init.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(String(init.body))).toEqual({ userId: USER });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(timeoutSpy).toHaveBeenCalledWith(5000);
    expect(init.redirect).toBe("error");
  });

  it("envía la clave de idempotencia en recargas y apuestas", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ balance: 1500 }, 201));
    await topup(USER, CARD, 500, KEY);
    expect(lastCall().init.headers["idempotency-key"]).toBe(KEY);
    expect(JSON.parse(String(lastCall().init.body))).toEqual({ userId: USER, cardId: CARD, amount: 500 });

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ id: "b1", status: "open", amount: 100, oddsX100: 250, balance: 900 }, 201),
    );
    const bet = await placeBet({ userId: USER, raceId: RACE, horseId: HORSE, amount: 100, oddsX100: 250, closesAt: CLOSES_AT }, KEY);
    expect(bet.balance).toBe(900);
    expect(lastCall().url).toBe("http://payments.test:4000/v1/bets");
    expect(lastCall().init.headers["idempotency-key"]).toBe(KEY);
    expect(JSON.parse(lastCall().init.body as string)).toEqual({
      userId: USER,
      raceId: RACE,
      horseId: HORSE,
      amount: 100,
      oddsX100: 250,
      closesAt: CLOSES_AT,
    });
  });

  it("rechaza una hora de corte inválida sin llamar al servicio", async () => {
    const error = await catchError(
      placeBet({ userId: USER, raceId: RACE, horseId: HORSE, amount: 100, oddsX100: 250, closesAt: "pronto" }, KEY),
    );
    expect(error).toMatchObject({ status: 400, code: "invalid_closes_at" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rechaza claves de idempotencia con caracteres peligrosos sin llamar al servicio", async () => {
    const error = await catchError(topup(USER, CARD, 500, "clave\r\nx-evil: 1"));
    expect(error).toBeInstanceOf(PaymentsError);
    expect((error as PaymentsError).code).toBe("invalid_idempotency_key");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rechaza importes no enteros o no positivos antes de llamar", async () => {
    expect(((await catchError(topup(USER, CARD, 0, KEY))) as PaymentsError).code).toBe("invalid_amount");
    expect(((await catchError(topup(USER, CARD, 1.5, KEY))) as PaymentsError).code).toBe("invalid_amount");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("construye las consultas con userId codificado", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ cards: [] }));
    await listCards("a b&c=d");
    expect(lastCall().url).toBe("http://payments.test:4000/v1/cards?userId=a+b%26c%3Dd");
    expect(lastCall().init.method).toBe("GET");
    expect(lastCall().init.body).toBeUndefined();
  });

  it("lee cartera, tarjetas y apuestas con sus tipos", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        userId: USER,
        balance: "1200",
        entries: [{ id: 7, delta: 1000, reason: "signup_grant", ref: null, createdAt: "2026-01-01T00:00:00Z" }],
      }),
    );
    const wallet = await getWallet(USER);
    expect(wallet.balance).toBe(1200);
    expect(wallet.entries[0]).toMatchObject({ id: "7", delta: 1000, ref: null });

    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        cards: [{ id: CARD, brand: "visa", last4: "4242", expMonth: 12, expYear: 2030, holder: "Oguri", createdAt: "x" }],
      }),
    );
    expect((await listCards(USER))[0]?.last4).toBe("4242");

    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        bets: [
          {
            id: "b1",
            raceId: RACE,
            horseId: HORSE,
            amount: 100,
            oddsX100: 250,
            status: "open",
            payout: null,
            createdAt: "2026-01-01T00:00:00Z",
            settledAt: null,
          },
        ],
      }),
    );
    expect((await listBets(USER))[0]).toMatchObject({ payout: 0, settledAt: null, status: "open" });
  });
});

describe("tarjetas", () => {
  it("addCard envía solo los campos esperados", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ id: CARD, brand: "visa", last4: "4242", expMonth: 12, expYear: 2030, holder: "Oguri", createdAt: "x" }, 201),
    );
    const input = { holder: "Oguri", pan: PAN, expMonth: 12, expYear: 2030, extra: "no" } as never;
    const card = await addCard(USER, input);

    expect(card.last4).toBe("4242");
    expect(JSON.parse(String(lastCall().init.body))).toEqual({
      userId: USER,
      holder: "Oguri",
      pan: PAN,
      expMonth: 12,
      expYear: 2030,
    });
    expect(JSON.stringify(card)).not.toContain(PAN);
  });

  it("deleteCard acepta 204 y manda el userId como consulta", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(deleteCard(USER, CARD)).resolves.toBeUndefined();
    expect(lastCall().url).toBe(`http://payments.test:4000/v1/cards/${CARD}?userId=${USER}`);
    expect(lastCall().init.method).toBe("DELETE");
  });
});

describe("liquidación", () => {
  it("settleRace resuelve a void y llama al endpoint correcto", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ settled: 3, won: 1, lost: 2, totalPaid: 500 }));
    const result = await settleRace(RACE, HORSE);
    expect(result).toBeUndefined();
    expect(lastCall().url).toBe(`http://payments.test:4000/v1/races/${RACE}/settle`);
    expect(lastCall().init.method).toBe("POST");
    expect(JSON.parse(String(lastCall().init.body))).toEqual({ winnerHorseId: HORSE });
  });
});

describe("mapeo de errores", () => {
  it("convierte errores HTTP en PaymentsError { status, code }", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "insufficient_funds" }, 402));
    const error = await catchError(
      placeBet({ userId: USER, raceId: RACE, horseId: HORSE, amount: 100, oddsX100: 250, closesAt: CLOSES_AT }, KEY),
    );
    expect(error).toBeInstanceOf(PaymentsError);
    expect(error).toMatchObject({ status: 402, code: "insufficient_funds" });
  });

  it("descarta códigos con formato inesperado y cuerpos no JSON", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "<script>alert(1)</script>" }, 422));
    expect(await catchError(getWallet(USER))).toMatchObject({ status: 422, code: "unexpected_response" });

    fetchMock.mockResolvedValueOnce(new Response("<html>boom</html>", { status: 500 }));
    expect(await catchError(getWallet(USER))).toMatchObject({ status: 500, code: "unexpected_response" });
  });

  it("mapea el timeout a 504 payments_timeout", async () => {
    fetchMock.mockRejectedValueOnce(new DOMException("tiempo agotado", "TimeoutError"));
    expect(await catchError(getWallet(USER))).toMatchObject({ status: 504, code: "payments_timeout" });
  });

  it("aborta de verdad cuando vence la señal de timeout", async () => {
    const controller = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
    fetchMock.mockImplementationOnce(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    );

    const pending = catchError(getWallet(USER));
    controller.abort(new DOMException("tiempo agotado", "TimeoutError"));
    expect(await pending).toMatchObject({ status: 504, code: "payments_timeout" });
  });

  it("mapea fallos de red a 502 payments_unavailable", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await catchError(getWallet(USER))).toMatchObject({ status: 502, code: "payments_unavailable" });
  });

  it("trata una respuesta con forma inesperada como invalid_response", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ userId: USER, balance: "mucho" }));
    expect(await catchError(ensureWallet(USER))).toMatchObject({ status: 502, code: "invalid_response" });

    fetchMock.mockResolvedValueOnce(new Response("no es json", { status: 200 }));
    expect(await catchError(ensureWallet(USER))).toMatchObject({ status: 502, code: "invalid_response" });
  });

  it("nunca incluye el PAN en los errores, aunque el servicio lo repita", async () => {
    const input = { holder: "Oguri", pan: PAN, expMonth: 12, expYear: 2030 };

    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "invalid_card", detail: `pan ${PAN}`, pan: PAN }, 422));
    const rejected = (await catchError(addCard(USER, input))) as PaymentsError;

    fetchMock.mockRejectedValueOnce(new TypeError(`fallo con cuerpo ${PAN}`));
    const network = (await catchError(addCard(USER, input))) as PaymentsError;

    fetchMock.mockRejectedValueOnce(new DOMException(`timeout ${PAN}`, "TimeoutError"));
    const timeout = (await catchError(addCard(USER, input))) as PaymentsError;

    for (const error of [rejected, network, timeout]) {
      expect(error).toBeInstanceOf(PaymentsError);
      const dump = [error.message, String(error), error.stack ?? "", JSON.stringify(error), JSON.stringify({ ...error })].join("|");
      expect(dump).not.toContain(PAN);
      expect(dump).not.toContain("4242");
    }
  });
});

describe("toHttpError", () => {
  it("deja pasar los códigos de negocio 4xx", () => {
    expect(toHttpError(new PaymentsError(402, "card_declined"))).toEqual({ status: 402, code: "card_declined" });
    expect(toHttpError(new PaymentsError(404, "not_found"))).toEqual({ status: 404, code: "not_found" });
    expect(toHttpError(new PaymentsError(409, "duplicate_card"))).toEqual({ status: 409, code: "duplicate_card" });
  });

  it("oculta fallos internos y de autenticación entre servicios", () => {
    expect(toHttpError(new PaymentsError(401, "unauthorized"))).toEqual({ status: 502, code: "payments_unavailable" });
    expect(toHttpError(new PaymentsError(500, "boom"))).toEqual({ status: 502, code: "payments_unavailable" });
    expect(toHttpError(new PaymentsError(504, "payments_timeout"))).toEqual({ status: 504, code: "payments_timeout" });
    expect(toHttpError(new Error("secreto"))).toEqual({ status: 500, code: "internal_error" });
  });
});
