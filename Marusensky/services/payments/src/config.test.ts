import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.js";

const base = () => ({
  DATABASE_URL: "postgres://payments@db/marusensky",
  SERVICE_TOKEN: randomBytes(32).toString("hex"),
  CARD_VAULT_KEY: randomBytes(32).toString("hex"),
});

describe("loadConfig", () => {
  it("acepta secretos aleatorios y aplica valores por defecto", () => {
    const config = loadConfig(base());
    expect(config.PORT).toBe(4002);
    expect(config.MIGRATIONS_MODE).toBe("auto");
    expect(config.MIGRATOR_DATABASE_URL).toBeUndefined();
    expect(config.INTEGRITY_CHECK_INTERVAL_SECONDS).toBe(300);
  });

  it("rechaza los marcadores de .env.example para el token de servicio", () => {
    for (const SERVICE_TOKEN of [
      "CAMBIAR_PAYMENTS_SERVICE_TOKEN_CAMBIAR_PAYMENTS",
      "x".repeat(47),
      "corto",
    ]) {
      expect(() => loadConfig({ ...base(), SERVICE_TOKEN })).toThrow(/SERVICE_TOKEN/);
    }
  });

  it("rechaza una clave de tarjetas de ceros o repetida, y el formato incorrecto", () => {
    for (const CARD_VAULT_KEY of ["0".repeat(64), "ab".repeat(32), "f".repeat(64), "abc", "g".repeat(64)]) {
      expect(() => loadConfig({ ...base(), CARD_VAULT_KEY })).toThrow(/CARD_VAULT_KEY/);
    }
  });

  it("los mensajes de error no incluyen los valores secretos", () => {
    const SERVICE_TOKEN = "CAMBIAR_PAYMENTS_SERVICE_TOKEN_CAMBIAR_PAYMENTS";
    try {
      loadConfig({ ...base(), SERVICE_TOKEN, CARD_VAULT_KEY: "0".repeat(64) });
      expect.unreachable();
    } catch (error) {
      const message = String((error as Error).message);
      expect(message).not.toContain(SERVICE_TOKEN);
      expect(message).not.toContain("0".repeat(64));
    }
  });

  it("MIGRATIONS_MODE acota los modos y las cadenas vacías equivalen a no definir", () => {
    expect(loadConfig({ ...base(), MIGRATIONS_MODE: "only" }).MIGRATIONS_MODE).toBe("only");
    expect(loadConfig({ ...base(), MIGRATIONS_MODE: "" }).MIGRATIONS_MODE).toBe("auto");
    expect(loadConfig({ ...base(), MIGRATOR_DATABASE_URL: "" }).MIGRATOR_DATABASE_URL).toBeUndefined();
    expect(() => loadConfig({ ...base(), MIGRATIONS_MODE: "siempre" })).toThrow();
  });

  it("INTEGRITY_CHECK_INTERVAL_SECONDS admite 0 (solo al arrancar) y rechaza negativos", () => {
    expect(loadConfig({ ...base(), INTEGRITY_CHECK_INTERVAL_SECONDS: "0" }).INTEGRITY_CHECK_INTERVAL_SECONDS).toBe(0);
    expect(loadConfig({ ...base(), INTEGRITY_CHECK_INTERVAL_SECONDS: "" }).INTEGRITY_CHECK_INTERVAL_SECONDS).toBe(300);
    expect(() => loadConfig({ ...base(), INTEGRITY_CHECK_INTERVAL_SECONDS: "-5" })).toThrow();
  });
});
