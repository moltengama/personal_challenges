import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { SERVICE_TOKEN_HEADER } from "@marusensky/shared";
import { requireServiceToken } from "./auth.js";

const TOKEN = "t".repeat(40);

function appWithGuard() {
  const app = Fastify();
  app.get("/secreto", { preHandler: requireServiceToken(TOKEN) }, async () => ({ ok: true }));
  return app;
}

describe("requireServiceToken", () => {
  it("rechaza peticiones sin cabecera", async () => {
    const app = appWithGuard();
    const response = await app.inject({ method: "GET", url: "/secreto" });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: "unauthorized" });
  });

  it("rechaza un token incorrecto, de otra longitud o vacío", async () => {
    const app = appWithGuard();
    for (const value of ["x".repeat(40), "x", "", `${TOKEN}extra`]) {
      const response = await app.inject({ method: "GET", url: "/secreto", headers: { [SERVICE_TOKEN_HEADER]: value } });
      expect(response.statusCode).toBe(401);
    }
  });

  it("rechaza la cabecera repetida", async () => {
    const app = appWithGuard();
    const response = await app.inject({
      method: "GET",
      url: "/secreto",
      headers: { [SERVICE_TOKEN_HEADER]: [TOKEN, TOKEN] as unknown as string },
    });
    expect(response.statusCode).toBe(401);
  });

  it("acepta el token correcto", async () => {
    const app = appWithGuard();
    const response = await app.inject({ method: "GET", url: "/secreto", headers: { [SERVICE_TOKEN_HEADER]: TOKEN } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
  });
});
