import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.js";

const base = { DATABASE_URL: "postgres://mail@db/marusensky", SERVICE_TOKEN: "Mq81vXe0Tz4oNb7cLr2yHd6KgUa9WjSf" };

describe("loadConfig", () => {
  it("aplica valores por defecto seguros", () => {
    const config = loadConfig(base);
    expect(config.PORT).toBe(4001);
    expect(config.COOKIE_SECURE).toBe(true);
    expect(config.TRUST_PROXY_HOPS).toBe(0);
    expect(config.MIGRATIONS_MODE).toBe("auto");
    expect(config.MIGRATOR_DATABASE_URL).toBeUndefined();
    expect(config.WEBMAIL_ALLOWED_ORIGINS).toEqual([]);
  });

  it("COOKIE_SECURE solo acepta true o false y una cadena vacía usa el valor por defecto", () => {
    expect(loadConfig({ ...base, COOKIE_SECURE: "false" }).COOKIE_SECURE).toBe(false);
    expect(loadConfig({ ...base, COOKIE_SECURE: "true" }).COOKIE_SECURE).toBe(true);
    expect(loadConfig({ ...base, COOKIE_SECURE: "" }).COOKIE_SECURE).toBe(true);
    expect(() => loadConfig({ ...base, COOKIE_SECURE: "no" })).toThrow();
  });

  it("exige un token de servicio largo y una URL de base de datos", () => {
    expect(() => loadConfig({ ...base, SERVICE_TOKEN: "corto" })).toThrow();
    expect(() => loadConfig({ SERVICE_TOKEN: base.SERVICE_TOKEN })).toThrow();
  });

  it("rechaza tokens de ejemplo, repetidos o de poca variedad", () => {
    for (const SERVICE_TOKEN of [
      "CAMBIAR_MAIL_SERVICE_TOKEN_CAMBIAR_MAIL_SERVICE",
      "x".repeat(40),
      "0123456789abcdef".repeat(3),
    ]) {
      expect(() => loadConfig({ ...base, SERVICE_TOKEN })).toThrow(/SERVICE_TOKEN/);
    }
  });

  it("TRUST_PROXY_HOPS es un número de saltos acotado (nunca confianza ilimitada)", () => {
    expect(loadConfig({ ...base, TRUST_PROXY_HOPS: "1" }).TRUST_PROXY_HOPS).toBe(1);
    expect(loadConfig({ ...base, TRUST_PROXY_HOPS: "" }).TRUST_PROXY_HOPS).toBe(0);
    expect(() => loadConfig({ ...base, TRUST_PROXY_HOPS: "true" })).toThrow();
    expect(() => loadConfig({ ...base, TRUST_PROXY_HOPS: "-1" })).toThrow();
    expect(() => loadConfig({ ...base, TRUST_PROXY_HOPS: "99" })).toThrow();
  });

  it("MIGRATIONS_MODE acota los modos y MIGRATOR_DATABASE_URL es opcional", () => {
    expect(loadConfig({ ...base, MIGRATIONS_MODE: "only" }).MIGRATIONS_MODE).toBe("only");
    expect(loadConfig({ ...base, MIGRATIONS_MODE: "" }).MIGRATIONS_MODE).toBe("auto");
    expect(() => loadConfig({ ...base, MIGRATIONS_MODE: "siempre" })).toThrow();
    expect(loadConfig({ ...base, MIGRATOR_DATABASE_URL: "postgres://owner@db/x" }).MIGRATOR_DATABASE_URL).toBe(
      "postgres://owner@db/x",
    );
  });

  it("normaliza y valida la lista de orígenes permitidos", () => {
    const config = loadConfig({
      ...base,
      WEBMAIL_ALLOWED_ORIGINS: "http://localhost:4001/, https://mail.ejemplo.test",
    });
    expect(config.WEBMAIL_ALLOWED_ORIGINS).toEqual(["http://localhost:4001", "https://mail.ejemplo.test"]);
    expect(() => loadConfig({ ...base, WEBMAIL_ALLOWED_ORIGINS: "javascript:alert(1)" })).toThrow();
    expect(() => loadConfig({ ...base, WEBMAIL_ALLOWED_ORIGINS: "no es una url" })).toThrow();
  });
});
