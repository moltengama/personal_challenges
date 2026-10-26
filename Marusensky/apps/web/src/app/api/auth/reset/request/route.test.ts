import { beforeEach, describe, expect, it, vi } from "vitest";

const checkRateLimits = vi.fn();
const redisExists = vi.fn();
const dbQuery = vi.fn();
const afterCallbacks: (() => Promise<void>)[] = [];

vi.mock("next/server", () => ({ after: (fn: () => Promise<void>) => void afterCallbacks.push(fn) }));
vi.mock("@/lib/env", () => ({ getEnv: () => ({ APP_ORIGIN: "https://marusensky.example", TRUST_PROXY_HOPS: 1 }) }));
vi.mock("@/lib/session", () => ({ getSessionFromRequest: vi.fn() }));
vi.mock("@/lib/redis", () => ({ redis: { exists: (...args: unknown[]) => redisExists(...args), set: vi.fn() } }));
vi.mock("@/lib/ratelimit", async () => {
  const actual = await vi.importActual<typeof import("@/lib/ratelimit")>("@/lib/ratelimit");
  return { ...actual, checkRateLimits: (...args: unknown[]) => checkRateLimits(...args) };
});
vi.mock("@/lib/db", () => ({
  db: { query: (...args: unknown[]) => dbQuery(...args) },
  withTransaction: async (fn: (client: { query: typeof dbQuery }) => Promise<unknown>) => fn({ query: dbQuery }),
}));
vi.mock("@/lib/mail-client", () => ({ deliverMail: vi.fn() }));

const { POST } = await import("./route");

const ALLOWED = { allowed: true, remaining: 5, retryAfterSeconds: 0 };
const BLOCKED = { allowed: false, remaining: 0, retryAfterSeconds: 900 };

function request(username = "misaki", forwardedFor = "198.51.100.7, 203.0.113.9") {
  return new Request("https://marusensky.example/api/auth/reset/request", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://marusensky.example", "x-forwarded-for": forwardedFor },
    body: JSON.stringify({ username }),
  });
}
const call = (req: Request) => POST(req, { params: Promise.resolve({}) });
const rules = () => checkRateLimits.mock.calls.flatMap(([list]) => list as { key: string; limit: number; windowSeconds: number }[]);

beforeEach(() => {
  checkRateLimits.mockReset().mockResolvedValue(ALLOWED);
  redisExists.mockReset().mockResolvedValue(0);
  dbQuery.mockReset().mockResolvedValue({ rows: [] });
  afterCallbacks.length = 0;
});

describe("POST /api/auth/reset/request", () => {
  it("responde 202 genérico y programa el envío tras responder", async () => {
    const response = await call(request());
    expect(response.status).toBe(202);
    expect(afterCallbacks).toHaveLength(1);
  });

  it("el límite estrecho de 3 por hora va por (IP, usuario) y el global por usuario es mayor", async () => {
    await call(request());
    const pair = rules().find((rule) => rule.key.startsWith("rl:reset:ipuser:"));
    const global = rules().find((rule) => rule.key.startsWith("rl:reset:user:"));
    expect(pair).toMatchObject({ limit: 3, windowSeconds: 3600 });
    expect(global?.limit).toBeGreaterThan(3);
  });

  it("otra IP tiene su propio cupo estrecho para el mismo usuario", async () => {
    await call(request("misaki", "198.51.100.7, 203.0.113.9"));
    await call(request("misaki", "198.51.100.7, 203.0.113.10"));
    const pairKeys = rules()
      .filter((rule) => rule.key.startsWith("rl:reset:ipuser:"))
      .map((rule) => rule.key);
    expect(new Set(pairKeys).size).toBe(2);
  });

  it("agotar el cupo de (IP, usuario) devuelve 429 y no programa el envío", async () => {
    checkRateLimits.mockImplementation(async (list: { key: string }[]) =>
      list[0]?.key.startsWith("rl:reset:ipuser:") ? BLOCKED : ALLOWED,
    );
    const response = await call(request());
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("900");
    expect(afterCallbacks).toHaveLength(0);
  });

  it("el tope global por usuario bloquea a terceros pero no al propietario desde una IP de confianza", async () => {
    checkRateLimits.mockImplementation(async (list: { key: string }[]) =>
      list[0]?.key.startsWith("rl:reset:user:") ? BLOCKED : ALLOWED,
    );
    expect((await call(request())).status).toBe(429);

    redisExists.mockResolvedValue(1);
    expect((await call(request())).status).toBe(202);
  });
});
