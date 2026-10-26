import { describe, expect, it } from "vitest";
import { config } from "./middleware";

// Next convierte `source` (path-to-regexp) en una expresión regular anclada; con este patrón basta anclarlo.
const matcher = config.matcher[0]!;
const matches = (pathname: string) => new RegExp(`^${matcher.source}$`).test(pathname);

describe("matcher del middleware (CSP y redirección a /login)", () => {
  it("se aplica a páginas y a rutas dinámicas, también si el último segmento lleva un punto", () => {
    for (const path of ["/", "/login", "/races", "/races/derby-1", "/races/foo.bar", "/races/x.js", "/participants/a.b", "/bets.json"]) {
      expect(matches(path), path).toBe(true);
    }
  });

  it("no se aplica a la API ni a los estáticos de Next ni al favicon", () => {
    for (const path of ["/api/races", "/api/auth/login", "/_next/static/chunks/main.js", "/_next/image", "/favicon.ico"]) {
      expect(matches(path), path).toBe(false);
    }
  });

  it("no exime las rutas solo por tener extensión", () => {
    expect(matcher.source).not.toMatch(/\[a-zA-Z0-9\]\+\$/);
  });

  it("conserva las excepciones de precarga de enlaces", () => {
    expect(matcher.missing).toEqual([
      { type: "header", key: "next-router-prefetch" },
      { type: "header", key: "purpose", value: "prefetch" },
    ]);
  });
});
