import { beforeEach, describe, expect, it, vi } from "vitest";

const checkRateLimits = vi.fn();
const peekRateLimit = vi.fn();
const countInWindow = vi.fn();
const extendLock = vi.fn();
const lockRemainingSeconds = vi.fn();
const redisExists = vi.fn();
const dbQuery = vi.fn();
const deliverMail = vi.fn();
const verifyPassword = vi.fn();
const verifyAgainstDummy = vi.fn();

vi.mock("@/lib/env", () => ({
  getEnv: () => ({
    APP_ORIGIN: "https://marusensky.example",
    TRUST_PROXY_HOPS: 1,
    SESSION_SECRET: "k3Jd92LmQ0xZp7VnB5tR8wYc1HfG4aUe",
  }),
}));
vi.mock("@/lib/session", () => ({ getSessionFromRequest: vi.fn() }));
vi.mock("@/lib/redis", () => ({ redis: { exists: (...args: unknown[]) => redisExists(...args), set: vi.fn() } }));
vi.mock("@/lib/ratelimit", async () => {
  const actual = await vi.importActual<typeof import("@/lib/ratelimit")>("@/lib/ratelimit");
  return {
    ...actual,
    checkRateLimits: (...args: unknown[]) => checkRateLimits(...args),
    peekRateLimit: (...args: unknown[]) => peekRateLimit(...args),
    countInWindow: (...args: unknown[]) => countInWindow(...args),
    extendLock: (...args: unknown[]) => extendLock(...args),
    lockRemainingSeconds: (...args: unknown[]) => lockRemainingSeconds(...args),
  };
});
vi.mock("@/lib/db", () => ({
  db: { query: (...args: unknown[]) => dbQuery(...args) },
  withTransaction: async (fn: (client: { query: typeof dbQuery }) => Promise<unknown>) => fn({ query: dbQuery }),
}));
vi.mock("@/lib/mail-client", () => ({ deliverMail: (...args: unknown[]) => deliverMail(...args) }));
vi.mock("@/lib/password", () => ({
  verifyPassword: (...args: unknown[]) => verifyPassword(...args),
  verifyAgainstDummy: (...args: unknown[]) => verifyAgainstDummy(...args),
}));

const { POST } = await import("./route");

const USER = { id: "3f2b8a6e-9c1d-4a57-8f0e-2d6b7c1a9e44", username: "misaki", email: "misaki@mail.localhost", password_hash: "h" };
const ALLOWED = { allowed: true, remaining: 5, retryAfterSeconds: 0 };
const EXHAUSTED = { allowed: false, remaining: 0, retryAfterSeconds: 1800 };

function request(body: unknown = { username: "misaki", password: "contraseña-correcta" }) {
  return new Request("https://marusensky.example/api/auth/login", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://marusensky.example",
      "x-forwarded-for": "198.51.100.7, 203.0.113.9",
    },
    body: JSON.stringify(body),
  });
}
const call = (req: Request) => POST(req, { params: Promise.resolve({}) });
const limitedKeys = () => checkRateLimits.mock.calls.flatMap(([rules]) => (rules as { key: string }[]).map((rule) => rule.key));

beforeEach(() => {
  for (const mock of [checkRateLimits, peekRateLimit, countInWindow, extendLock, lockRemainingSeconds, redisExists, dbQuery, deliverMail, verifyPassword, verifyAgainstDummy]) {
    mock.mockReset();
  }
  checkRateLimits.mockResolvedValue(ALLOWED);
  peekRateLimit.mockResolvedValue(ALLOWED);
  lockRemainingSeconds.mockResolvedValue(0);
  redisExists.mockResolvedValue(0);
  countInWindow.mockResolvedValue(1);
  dbQuery.mockImplementation(async (sql: string) => (/FROM web\.users/.test(sql) ? { rows: [USER] } : { rows: [] }));
  verifyPassword.mockResolvedValue(true);
  verifyAgainstDummy.mockResolvedValue(false);
  deliverMail.mockResolvedValue(true);
});

describe("POST /api/auth/login", () => {
  it("con credenciales válidas emite un desafío y envía el código por correo", async () => {
    const response = await call(request());
    expect(response.status).toBe(200);
    const body = (await response.json()) as { challengeId: string };
    expect(body.challengeId).toMatch(/^[0-9a-f-]{36}$/);
    const mail = deliverMail.mock.calls[0]?.[0] as { text: string };
    expect(mail.text).toMatch(/código de acceso es: \d{4}\n/);
  });

  it("aplica el límite por IP y el estrecho por (IP, usuario), no uno global solo por usuario", async () => {
    await call(request());
    const keys = limitedKeys();
    expect(keys.some((key) => key.startsWith("rl:login:ip:"))).toBe(true);
    expect(keys.some((key) => key.startsWith("rl:login:ipuser:"))).toBe(true);
    expect(keys.some((key) => key.startsWith("rl:login:user:"))).toBe(false);
  });

  it("un fallo de contraseña se registra por usuario y responde 401 genérico", async () => {
    verifyPassword.mockResolvedValue(false);
    const response = await call(request());
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "invalid_credentials" });
    expect(countInWindow).toHaveBeenCalledTimes(1);
    expect(deliverMail).not.toHaveBeenCalled();
  });

  it("un usuario inexistente cuenta igual que uno existente (no se revela la cuenta)", async () => {
    dbQuery.mockResolvedValue({ rows: [] });
    const response = await call(request({ username: "fantasma", password: "x" }));
    expect(response.status).toBe(401);
    expect(verifyAgainstDummy).toHaveBeenCalled();
    expect(countInWindow).toHaveBeenCalledTimes(1);
  });

  it("los intentos acertados no suman al contador por usuario (no se puede agotar desde fuera)", async () => {
    await call(request());
    expect(countInWindow).not.toHaveBeenCalled();
  });

  it("con la espera por usuario activa responde 429 con Retry-After sin tocar la base ni verificar la contraseña", async () => {
    lockRemainingSeconds.mockResolvedValue(120);
    const response = await call(request());
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("120");
    expect(verifyPassword).not.toHaveBeenCalled();
    expect(dbQuery).not.toHaveBeenCalled();
  });

  it("el propietario desde una IP de confianza no queda bloqueado por la espera por usuario", async () => {
    lockRemainingSeconds.mockResolvedValue(120);
    redisExists.mockResolvedValue(1);
    expect((await call(request())).status).toBe(200);
  });

  it("si el presupuesto de fallos de OTP del usuario está agotado, no emite otro desafío", async () => {
    peekRateLimit.mockResolvedValue(EXHAUSTED);
    const response = await call(request());
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("1800");
    expect(deliverMail).not.toHaveBeenCalled();
    expect(dbQuery.mock.calls.some(([sql]) => /INSERT INTO web\.otp_challenges/.test(String(sql)))).toBe(false);
    const rule = peekRateLimit.mock.calls[0]?.[0] as { key: string };
    expect(rule.key).toMatch(/^rl:otp:fail:user:/);
  });

  it("el estado del presupuesto de OTP solo se consulta tras validar la contraseña", async () => {
    verifyPassword.mockResolvedValue(false);
    peekRateLimit.mockResolvedValue(EXHAUSTED);
    const response = await call(request());
    expect(response.status).toBe(401);
    expect(peekRateLimit).not.toHaveBeenCalled();
  });

  it("rechaza orígenes distintos del de la aplicación", async () => {
    const req = new Request("https://marusensky.example/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ username: "misaki", password: "x" }),
    });
    expect((await call(req)).status).toBe(403);
  });
});
