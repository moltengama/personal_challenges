import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { isStrongSecret, secretProblem, strongHexKey, strongSecret } from "./secrets.js";

describe("secretProblem", () => {
  it("acepta secretos aleatorios", () => {
    expect(secretProblem(randomBytes(32).toString("hex"))).toBeNull();
    expect(secretProblem(randomBytes(32).toString("base64url"))).toBeNull();
  });

  it("rechaza los marcadores de .env.example", () => {
    expect(secretProblem("CAMBIAR_SESSION_SECRET_CAMBIAR_SESSION_SECRET")).toMatch(/marcador/);
    expect(secretProblem("CAMBIAR_MAIL_SERVICE_TOKEN_CAMBIAR_MAIL_SERVICE")).toMatch(/marcador/);
    expect(secretProblem("build-time-placeholder-not-a-secret-000000000000")).toMatch(/marcador/);
    expect(secretProblem("this-is-an-example-value-0123456789abcdef")).toMatch(/marcador/);
  });

  it("rechaza valores cortos, de pocos símbolos o repetidos", () => {
    expect(secretProblem("corta")).toMatch(/al menos 32/);
    expect(secretProblem("x".repeat(40))).toMatch(/distintos/);
    expect(secretProblem("0".repeat(64), 64, 8)).toMatch(/distintos/);
    expect(secretProblem("0123456789abcdef".repeat(4), 32)).toMatch(/repetido/);
  });

  it("no incluye el valor en el motivo", () => {
    const value = "Zq9-secreto-corto";
    expect(secretProblem(value)).not.toContain(value);
  });

  it("isStrongSecret refleja secretProblem", () => {
    expect(isStrongSecret(randomBytes(24).toString("hex"))).toBe(true);
    expect(isStrongSecret("CAMBIAR_" + randomBytes(24).toString("hex"))).toBe(false);
  });
});

describe("esquemas Zod", () => {
  it("strongSecret nombra la variable sin revelar el valor", () => {
    const result = strongSecret("SESSION_SECRET").safeParse("CAMBIAR_SESSION_SECRET_CAMBIAR_SESSION_SECRET");
    expect(result.success).toBe(false);
    const message = result.success ? "" : result.error.issues.map((issue) => issue.message).join(" ");
    expect(message).toContain("SESSION_SECRET");
    expect(message).not.toContain("CAMBIAR_SESSION_SECRET_CAMBIAR");
  });

  it("strongHexKey exige 64 hex y variedad", () => {
    expect(strongHexKey("CARD_VAULT_KEY").safeParse(randomBytes(32).toString("hex")).success).toBe(true);
    expect(strongHexKey("CARD_VAULT_KEY").safeParse("0".repeat(64)).success).toBe(false);
    expect(strongHexKey("CARD_VAULT_KEY").safeParse("ab".repeat(32)).success).toBe(false);
    expect(strongHexKey("CARD_VAULT_KEY").safeParse("abc").success).toBe(false);
    expect(strongHexKey("CARD_VAULT_KEY").safeParse("g".repeat(64)).success).toBe(false);
  });
});
