import { describe, expect, it } from "vitest";
import { parseEnv } from "./env";

const VALID = {
  DATABASE_URL: "postgres://web:pw@db:5432/marusensky",
  REDIS_URL: "redis://redis:6379",
  SESSION_SECRET: "k3Jd92LmQ0xZp7VnB5tR8wYc1HfG4aUe",
  APP_ORIGIN: "https://marusensky.example/",
  MAIL_URL: "http://mail:4000/",
  MAIL_PUBLIC_URL: "https://mail.marusensky.example",
  MAIL_SERVICE_TOKEN: "Mq81vXe0Tz4oNb7cLr2yHd6KgUa9WjSf",
  PAYMENTS_URL: "http://payments:4100",
  PAYMENTS_SERVICE_TOKEN: "Pw5nDx2RbT8hKs0Zc7YjQe3MfVa6UgLo",
  CTF_FLAG: "flag{test}",
};

describe("parseEnv", () => {
  it("acepta una configuración válida y aplica valores por defecto", () => {
    const env = parseEnv(VALID);
    expect(env.MAIL_DOMAIN).toBe("umamail.local");
    expect(env.NODE_ENV).toBe("development");
    expect(env.TRUST_PROXY_HOPS).toBe(1);
  });

  it("normaliza el origen y las URL", () => {
    const env = parseEnv(VALID);
    expect(env.APP_ORIGIN).toBe("https://marusensky.example");
    expect(env.MAIL_URL).toBe("http://mail:4000");
  });

  it("exige SESSION_SECRET de al menos 32 caracteres", () => {
    expect(() => parseEnv({ ...VALID, SESSION_SECRET: "corta" })).toThrow(/SESSION_SECRET/);
  });

  it("rechaza los marcadores de .env.example y los secretos triviales", () => {
    const placeholders = {
      SESSION_SECRET: "CAMBIAR_SESSION_SECRET_CAMBIAR_SESSION_SECRET",
      MAIL_SERVICE_TOKEN: "CAMBIAR_MAIL_SERVICE_TOKEN_CAMBIAR_MAIL_SERVICE",
      PAYMENTS_SERVICE_TOKEN: "CAMBIAR_PAYMENTS_SERVICE_TOKEN_CAMBIAR_PAYMENTS",
    } as const;
    for (const [name, value] of Object.entries(placeholders)) {
      expect(() => parseEnv({ ...VALID, [name]: value })).toThrow(new RegExp(name));
      expect(() => parseEnv({ ...VALID, [name]: "x".repeat(40) })).toThrow(new RegExp(name));
    }
  });

  it("los mensajes de error de secretos no incluyen el valor", () => {
    const value = "CAMBIAR_SESSION_SECRET_CAMBIAR_SESSION_SECRET";
    try {
      parseEnv({ ...VALID, SESSION_SECRET: value });
      expect.unreachable();
    } catch (error) {
      expect(String((error as Error).message)).not.toContain(value);
    }
  });

  it("acepta MIGRATIONS_MODE y por defecto es auto", () => {
    expect(parseEnv(VALID).MIGRATIONS_MODE).toBe("auto");
    expect(parseEnv({ ...VALID, MIGRATIONS_MODE: "off" }).MIGRATIONS_MODE).toBe("off");
    expect(() => parseEnv({ ...VALID, MIGRATIONS_MODE: "siempre" })).toThrow(/MIGRATIONS_MODE/);
  });

  it("falla si falta una variable obligatoria", () => {
    const { DATABASE_URL: _omit, ...rest } = VALID;
    void _omit;
    expect(() => parseEnv(rest)).toThrow(/DATABASE_URL/);
  });

  it("no filtra valores secretos en el mensaje de error", () => {
    try {
      parseEnv({ ...VALID, SESSION_SECRET: "secreto-corto" });
      expect.unreachable();
    } catch (error) {
      expect(String((error as Error).message)).not.toContain("secreto-corto");
    }
  });

  it("trata las variables vacías como ausentes", () => {
    expect(parseEnv({ ...VALID, MAIL_DOMAIN: "" }).MAIL_DOMAIN).toBe("umamail.local");
  });

  it("rechaza orígenes que no son http(s)", () => {
    expect(() => parseEnv({ ...VALID, APP_ORIGIN: "javascript:alert(1)" })).toThrow(/APP_ORIGIN/);
    expect(() => parseEnv({ ...VALID, APP_ORIGIN: "ftp://x.example" })).toThrow(/APP_ORIGIN/);
  });
});
