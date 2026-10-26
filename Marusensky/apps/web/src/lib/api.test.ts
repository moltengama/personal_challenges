import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const getSessionFromRequest = vi.fn();

vi.mock("./session", () => ({ getSessionFromRequest: (req: Request) => getSessionFromRequest(req) }));
vi.mock("./env", () => ({ getEnv: () => ({ APP_ORIGIN: "https://marusensky.example", TRUST_PROXY_HOPS: 1 }) }));

const { jsonError, jsonOk, readJson, requireSameOrigin, route, withSession } = await import("./api");

const SESSION = {
  id: "S".repeat(43),
  userId: "3f2b8a6e-9c1d-4a57-8f0e-2d6b7c1a9e44",
  username: "misaki",
  email: "misaki@umamail.local",
  csrfToken: "c".repeat(43),
};

const schema = z.object({ name: z.string().min(1).max(10) });

function jsonRequest(body: string, headers: Record<string, string> = {}): Request {
  return new Request("https://marusensky.example/api/x", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
  });
}

beforeEach(() => {
  getSessionFromRequest.mockReset();
});

describe("jsonError y jsonOk", () => {
  it("responden con { error } sin detalles y sin caché", async () => {
    const response = jsonError(400, "invalid_input");
    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "invalid_input" });
  });

  it("jsonOk conserva las cabeceras extra", async () => {
    const response = jsonOk({ ok: true }, 201, { "set-cookie": "a=b; HttpOnly" });
    expect(response.status).toBe(201);
    expect(response.headers.get("set-cookie")).toBe("a=b; HttpOnly");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});

describe("readJson", () => {
  it("devuelve los datos validados", async () => {
    expect(await readJson(jsonRequest('{"name":"Oguri"}'), schema)).toEqual({ name: "Oguri" });
  });

  it("devuelve null si no cumple el esquema o no es JSON", async () => {
    expect(await readJson(jsonRequest('{"name":""}'), schema)).toBeNull();
    expect(await readJson(jsonRequest('{"name":1}'), schema)).toBeNull();
    expect(await readJson(jsonRequest("no es json"), schema)).toBeNull();
    expect(await readJson(jsonRequest(""), schema)).toBeNull();
  });

  it("exige Content-Type JSON", async () => {
    const req = new Request("https://marusensky.example/api/x", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: '{"name":"Oguri"}',
    });
    expect(await readJson(req, schema)).toBeNull();
  });

  it("rechaza cuerpos demasiado grandes", async () => {
    const big = JSON.stringify({ name: "x", padding: "a".repeat(70 * 1024) });
    expect(await readJson(jsonRequest(big), z.object({ name: z.string() }).passthrough())).toBeNull();
  });

  it("rechaza UTF-8 inválido", async () => {
    const req = new Request("https://marusensky.example/api/x", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]),
    });
    expect(await readJson(req, schema)).toBeNull();
  });
});

describe("requireSameOrigin", () => {
  it("solo acepta el Origin de la aplicación", () => {
    expect(requireSameOrigin(jsonRequest("{}", { origin: "https://marusensky.example" }))).toBeNull();
    expect(requireSameOrigin(jsonRequest("{}", { origin: "https://evil.example" }))?.status).toBe(403);
    expect(requireSameOrigin(jsonRequest("{}"))?.status).toBe(403);
  });
});

describe("withSession", () => {
  const handler = vi.fn(async (_req: Request, ctx: { session: typeof SESSION; params: unknown }) =>
    Response.json({ user: ctx.session.username, params: ctx.params }),
  );

  beforeEach(() => {
    handler.mockClear();
  });

  it("responde 401 sin sesión y no ejecuta el manejador", async () => {
    getSessionFromRequest.mockResolvedValue(null);
    const response = await withSession(handler)(new Request("https://marusensky.example/api/x"), {
      params: Promise.resolve({}),
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("deja pasar GET con sesión sin exigir CSRF y resuelve params", async () => {
    getSessionFromRequest.mockResolvedValue(SESSION);
    const response = await withSession(handler)(new Request("https://marusensky.example/api/x"), {
      params: Promise.resolve({ id: "42" }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ user: "misaki", params: { id: "42" } });
  });

  it("exige Origin y token CSRF en POST", async () => {
    getSessionFromRequest.mockResolvedValue(SESSION);
    const wrapped = withSession(handler);
    const ctx = { params: Promise.resolve({}) };

    const noOrigin = await wrapped(jsonRequest("{}", { "x-csrf-token": SESSION.csrfToken }), ctx);
    expect(noOrigin.status).toBe(403);
    expect(await noOrigin.json()).toEqual({ error: "origin_invalid" });

    const noToken = await wrapped(jsonRequest("{}", { origin: "https://marusensky.example" }), ctx);
    expect(noToken.status).toBe(403);
    expect(await noToken.json()).toEqual({ error: "csrf_invalid" });

    const badToken = await wrapped(
      jsonRequest("{}", { origin: "https://marusensky.example", "x-csrf-token": "otro" }),
      ctx,
    );
    expect(badToken.status).toBe(403);
    expect(handler).not.toHaveBeenCalled();

    const ok = await wrapped(
      jsonRequest("{}", { origin: "https://marusensky.example", "x-csrf-token": SESSION.csrfToken }),
      ctx,
    );
    expect(ok.status).toBe(200);
    expect(handler).toHaveBeenCalledOnce();
  });

  it("convierte excepciones en un 500 genérico sin detalles", async () => {
    getSessionFromRequest.mockResolvedValue(SESSION);
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failing = withSession(async () => {
      throw new Error("detalle interno secreto");
    });
    const response = await failing(new Request("https://marusensky.example/api/x"), { params: Promise.resolve({}) });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "internal_error" });
    spy.mockRestore();
  });
});

describe("route", () => {
  it("captura excepciones y devuelve 500 genérico", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failing = route(async () => {
      throw new Error("boom");
    });
    const response = await failing(new Request("https://marusensky.example/api/x"), { params: Promise.resolve({}) });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "internal_error" });
    spy.mockRestore();
  });
});
