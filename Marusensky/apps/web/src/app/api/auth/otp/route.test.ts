import { beforeEach, describe, expect, it, vi } from "vitest";

const checkRateLimits = vi.fn();
const peekRateLimit = vi.fn();
const consumeRateLimit = vi.fn();
const dbQuery = vi.fn();
const redisSet = vi.fn();
const createSession = vi.fn();
const destroySession = vi.fn();
const rotateMailboxPassword = vi.fn();

const SECRET = "k3Jd92LmQ0xZp7VnB5tR8wYc1HfG4aUe";

vi.mock("@/lib/env", () => ({
  getEnv: () => ({ APP_ORIGIN: "https://marusensky.example", TRUST_PROXY_HOPS: 1, SESSION_SECRET: SECRET }),
}));
vi.mock("@/lib/redis", () => ({ redis: { set: (...args: unknown[]) => redisSet(...args), exists: vi.fn() } }));
vi.mock("@/lib/ratelimit", async () => {
  const actual = await vi.importActual<typeof import("@/lib/ratelimit")>("@/lib/ratelimit");
  return {
    ...actual,
    checkRateLimits: (...args: unknown[]) => checkRateLimits(...args),
    peekRateLimit: (...args: unknown[]) => peekRateLimit(...args),
    consumeRateLimit: (...args: unknown[]) => consumeRateLimit(...args),
  };
});
vi.mock("@/lib/db", () => ({ db: { query: (...args: unknown[]) => dbQuery(...args) } }));
vi.mock("@/lib/mail-client", () => ({ rotateMailboxPassword: (...args: unknown[]) => rotateMailboxPassword(...args) }));
vi.mock("@/lib/session", () => ({
  getSessionFromRequest: vi.fn(),
  createSession: (...args: unknown[]) => createSession(...args),
  destroySession: (...args: unknown[]) => destroySession(...args),
}));

const { POST } = await import("./route");
const { hashOtp } = await import("@/lib/crypto");

const CHALLENGE = "5b0e6a9c-1f3d-4e8a-9c2b-7d4f1a6e3b50";
const USER_ID = "3f2b8a6e-9c1d-4a57-8f0e-2d6b7c1a9e44";
const CODE = "1234";
const ALLOWED = { allowed: true, remaining: 5, retryAfterSeconds: 0 };
const EXHAUSTED = { allowed: false, remaining: 0, retryAfterSeconds: 2400 };

function request(code = CODE) {
  return new Request("https://marusensky.example/api/auth/otp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://marusensky.example",
      "x-forwarded-for": "198.51.100.7, 203.0.113.9",
    },
    body: JSON.stringify({ challengeId: CHALLENGE, code }),
  });
}
const call = (req: Request) => POST(req, { params: Promise.resolve({}) });

beforeEach(() => {
  for (const mock of [checkRateLimits, peekRateLimit, consumeRateLimit, dbQuery, redisSet, createSession, destroySession, rotateMailboxPassword])
    mock.mockReset();
  checkRateLimits.mockResolvedValue(ALLOWED);
  peekRateLimit.mockResolvedValue(ALLOWED);
  consumeRateLimit.mockResolvedValue(ALLOWED);
  createSession.mockResolvedValue({ id: "S".repeat(43), csrfToken: "c".repeat(43) });
  rotateMailboxPassword.mockResolvedValue(true);
  dbQuery.mockImplementation(async (sql: string) => {
    // Lectura del desafío (ya no es un UPDATE atómico: el recuento de intentos se actualiza
    // aparte, solo cuando la comparación falla; ver el test del intento fallido más abajo).
    if (/SELECT user_id, code_hash, attempts, max_attempts/.test(sql))
      return { rows: [{ user_id: USER_ID, code_hash: hashOtp(SECRET, CHALLENGE, CODE), attempts: 0, max_attempts: 5 }] };
    if (/SET attempts = LEAST\(attempts \+ 1, max_attempts\)/.test(sql)) return { rows: [] };
    if (/SET consumed_at = now\(\) WHERE id = \$1/.test(sql)) return { rows: [{ user_id: USER_ID }] };
    if (/SELECT id, username, email, mailbox_recovery_pending FROM web\.users/.test(sql))
      return { rows: [{ id: USER_ID, username: "misaki", email: "m@x", mailbox_recovery_pending: false }] };
    if (/SET mailbox_recovery_pending = false/.test(sql)) return { rows: [] };
    return { rows: [] };
  });
});

describe("POST /api/auth/otp", () => {
  it("un código correcto abre sesión y marca la IP como de confianza", async () => {
    const response = await call(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toMatch(/HttpOnly/i);
    expect(consumeRateLimit).not.toHaveBeenCalled(); // los aciertos no gastan el presupuesto de fallos
    expect(redisSet).toHaveBeenCalledWith(expect.stringMatching(/^rl:trusted:/), "1", "EX", expect.any(Number));
  });

  it("con recuperación de buzón pendiente, el acierto rota y devuelve la contraseña del buzón una sola vez", async () => {
    dbQuery.mockImplementation(async (sql: string) => {
      if (/SELECT user_id, code_hash, attempts, max_attempts/.test(sql))
        return { rows: [{ user_id: USER_ID, code_hash: hashOtp(SECRET, CHALLENGE, CODE), attempts: 0, max_attempts: 5 }] };
      if (/SET consumed_at = now\(\) WHERE id = \$1/.test(sql)) return { rows: [{ user_id: USER_ID }] };
      if (/SELECT id, username, email, mailbox_recovery_pending FROM web\.users/.test(sql))
        return { rows: [{ id: USER_ID, username: "misaki", email: "m@x", mailbox_recovery_pending: true }] };
      if (/SET mailbox_recovery_pending = false/.test(sql)) return { rows: [] };
      return { rows: [] };
    });
    const response = await call(request());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(typeof body.mailboxPassword).toBe("string");
    expect(rotateMailboxPassword).toHaveBeenCalledWith("m@x", body.mailboxPassword);
    expect(dbQuery).toHaveBeenCalledWith(expect.stringMatching(/SET mailbox_recovery_pending = false/), [USER_ID]);
  });

  it("sin recuperación de buzón pendiente, el acierto no rota ni devuelve contraseña de buzón", async () => {
    const response = await call(request());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.mailboxPassword).toBeUndefined();
    expect(rotateMailboxPassword).not.toHaveBeenCalled();
  });

  it("un código incorrecto gasta el presupuesto de fallos POR USUARIO (no por desafío)", async () => {
    const response = await call(request("0000"));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "invalid_code" });
    expect(consumeRateLimit).toHaveBeenCalledTimes(1);
    const rule = consumeRateLimit.mock.calls[0]?.[0] as { key: string; limit: number; windowSeconds: number };
    expect(rule.key).toMatch(/^rl:otp:fail:user:/);
    expect(rule.limit).toBeLessThanOrEqual(10);
    expect(createSession).not.toHaveBeenCalled();
    // El fallo también se anota en el propio desafío (LEAST evita superar max_attempts).
    expect(dbQuery).toHaveBeenCalledWith(expect.stringMatching(/SET attempts = LEAST\(attempts \+ 1, max_attempts\)/), [
      CHALLENGE,
    ]);
  });

  it("un código correcto NO incrementa el contador de intentos del desafío", async () => {
    await call(request());
    const attemptUpdateCalls = dbQuery.mock.calls.filter(([sql]) => /SET attempts = LEAST/.test(sql as string));
    expect(attemptUpdateCalls).toHaveLength(0);
  });

  it("un desafío con los intentos ya agotados responde 401 sin consultar el presupuesto por usuario", async () => {
    // Comportamiento nuevo e intencional: la lectura ya no es un UPDATE atómico que descarta la
    // fila cuando attempts >= max_attempts, así que esa comprobación se hace en JS tras el SELECT.
    dbQuery.mockImplementationOnce(async () => ({
      rows: [{ user_id: USER_ID, code_hash: hashOtp(SECRET, CHALLENGE, CODE), attempts: 5, max_attempts: 5 }],
    }));
    const response = await call(request());
    expect(response.status).toBe(401);
    expect(peekRateLimit).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
  });

  it("el presupuesto se identifica por el usuario del desafío: dos desafíos del mismo usuario comparten clave", async () => {
    await call(request("0000"));
    const first = (consumeRateLimit.mock.calls[0]?.[0] as { key: string }).key;
    consumeRateLimit.mockClear();
    await call(request("1111"));
    expect((consumeRateLimit.mock.calls[0]?.[0] as { key: string }).key).toBe(first);
  });

  it("con el presupuesto agotado responde 429 sin comparar el código, aunque sea el correcto", async () => {
    peekRateLimit.mockResolvedValue(EXHAUSTED);
    const response = await call(request(CODE));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("2400");
    expect(createSession).not.toHaveBeenCalled();
    expect(redisSet).not.toHaveBeenCalled();
  });

  it("el fallo que agota el presupuesto en una carrera responde 429", async () => {
    consumeRateLimit.mockResolvedValue(EXHAUSTED);
    const response = await call(request("0000"));
    expect(response.status).toBe(429);
    expect(createSession).not.toHaveBeenCalled();
  });

  it("un desafío inexistente, caducado o sin intentos responde 401 y no toca el presupuesto de ningún usuario", async () => {
    dbQuery.mockResolvedValue({ rows: [] });
    const response = await call(request());
    expect(response.status).toBe(401);
    expect(peekRateLimit).not.toHaveBeenCalled();
    expect(consumeRateLimit).not.toHaveBeenCalled();
  });

  it("valida el formato: códigos de otra longitud se rechazan antes de consultar nada", async () => {
    expect((await call(request("123"))).status).toBe(400);
    expect((await call(request("12345"))).status).toBe(400);
    expect(dbQuery).not.toHaveBeenCalled();
  });
});
