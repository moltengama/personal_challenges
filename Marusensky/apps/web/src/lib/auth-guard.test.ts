import { beforeEach, describe, expect, it, vi } from "vitest";

const countInWindow = vi.fn();
const extendLock = vi.fn();
const lockRemainingSeconds = vi.fn();
const redisExists = vi.fn();
const redisSet = vi.fn();

vi.mock("./ratelimit", async () => {
  const actual = await vi.importActual<typeof import("./ratelimit")>("./ratelimit");
  return {
    ...actual,
    countInWindow: (...args: unknown[]) => countInWindow(...args),
    extendLock: (...args: unknown[]) => extendLock(...args),
    lockRemainingSeconds: (...args: unknown[]) => lockRemainingSeconds(...args),
  };
});
vi.mock("./redis", () => ({
  redis: { exists: (...args: unknown[]) => redisExists(...args), set: (...args: unknown[]) => redisSet(...args) },
}));
vi.mock("./env", () => ({ getEnv: () => ({ APP_ORIGIN: "https://marusensky.example", TRUST_PROXY_HOPS: 1 }) }));
vi.mock("./session", () => ({ getSessionFromRequest: vi.fn() }));

const guard = await import("./auth-guard");

beforeEach(() => {
  for (const mock of [countInWindow, extendLock, lockRemainingSeconds, redisExists, redisSet]) mock.mockReset();
});

describe("reglas", () => {
  it("el límite por (IP, usuario) es estrecho y el global por usuario de reinicio es mayor", () => {
    expect(guard.LOGIN_IP_USER_LIMIT.limit).toBeLessThanOrEqual(10);
    expect(guard.RESET_IP_USER_LIMIT.limit).toBe(3);
    expect(guard.RESET_USER_LIMIT.limit).toBeGreaterThan(guard.RESET_IP_USER_LIMIT.limit);
  });

  it("las claves separan IP y usuario y no contienen datos en claro", () => {
    const a = guard.loginIpUserRule("203.0.113.9", "misaki");
    const b = guard.loginIpUserRule("198.51.100.7", "misaki");
    expect(a.key).not.toBe(b.key);
    expect(a.key).not.toContain("misaki");
    expect(guard.loginIpUserRule("203.0.113.9", "Misaki").key).toBe(a.key);
    expect(guard.resetIpUserRule("203.0.113.9", "misaki").key).not.toBe(guard.resetUserRule("misaki").key);
  });

  it("el presupuesto de OTP es por usuario, no por desafío", () => {
    const rule = guard.otpUserFailRule("3f2b8a6e-9c1d-4a57-8f0e-2d6b7c1a9e44");
    expect(rule.limit).toBeLessThanOrEqual(10);
    expect(rule.windowSeconds).toBeGreaterThanOrEqual(3600);
  });
});

describe("tooManyRequests", () => {
  it("responde 429 rate_limited con Retry-After de al menos 1 s", async () => {
    const response = guard.tooManyRequests(0.2);
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("1");
    expect(await response.json()).toEqual({ error: "rate_limited" });
    expect(guard.tooManyRequests(61.2).headers.get("retry-after")).toBe("62");
  });
});

describe("recordLoginFailure", () => {
  it("no bloquea mientras no se supere el umbral de fallos", async () => {
    countInWindow.mockResolvedValue(guard.LOGIN_USER_FREE_FAILURES);
    await guard.recordLoginFailure("misaki");
    expect(extendLock).not.toHaveBeenCalled();
  });

  it("al superarlo aplica una espera corta y creciente, con tope", async () => {
    countInWindow.mockResolvedValue(guard.LOGIN_USER_FREE_FAILURES + 3);
    await guard.recordLoginFailure("misaki");
    expect(extendLock).toHaveBeenCalledWith(expect.any(String), 8);

    extendLock.mockClear();
    countInWindow.mockResolvedValue(guard.LOGIN_USER_FREE_FAILURES + 500);
    await guard.recordLoginFailure("misaki");
    expect(extendLock).toHaveBeenCalledWith(expect.any(String), guard.LOGIN_USER_MAX_LOCK_SECONDS);
    expect(guard.LOGIN_USER_MAX_LOCK_SECONDS).toBeLessThanOrEqual(600);
  });
});

describe("loginLockSeconds", () => {
  it("devuelve 0 sin bloqueo", async () => {
    lockRemainingSeconds.mockResolvedValue(0);
    expect(await guard.loginLockSeconds("misaki", "203.0.113.9")).toBe(0);
    expect(redisExists).not.toHaveBeenCalled();
  });

  it("un tercero espera el tiempo restante", async () => {
    lockRemainingSeconds.mockResolvedValue(120);
    redisExists.mockResolvedValue(0);
    expect(await guard.loginLockSeconds("misaki", "198.51.100.7")).toBe(120);
  });

  it("el propietario desde una IP de confianza no queda bloqueado", async () => {
    lockRemainingSeconds.mockResolvedValue(120);
    redisExists.mockResolvedValue(1);
    expect(await guard.loginLockSeconds("misaki", "203.0.113.9")).toBe(0);
  });
});

describe("clientes de confianza", () => {
  it("sin IP fiable no se asocia ni se reconoce nada", async () => {
    await guard.markTrustedClient("misaki", "unknown");
    expect(redisSet).not.toHaveBeenCalled();
    expect(await guard.isTrustedClient("misaki", "unknown")).toBe(false);
    expect(redisExists).not.toHaveBeenCalled();
  });

  it("se guarda con caducidad", async () => {
    await guard.markTrustedClient("misaki", "203.0.113.9");
    expect(redisSet).toHaveBeenCalledWith(expect.stringMatching(/^rl:trusted:/), "1", "EX", expect.any(Number));
  });
});
