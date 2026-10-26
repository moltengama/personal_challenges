import { hash, verify } from "@node-rs/argon2";
import { randomToken } from "./crypto";

// Argon2id con los parámetros mínimos recomendados por OWASP (19 MiB, 2 pasadas, 1 hilo).
// El algoritmo por defecto de @node-rs/argon2 es Argon2id.
const ARGON_OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON_OPTIONS);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    // Hash corrupto o parámetros no válidos: se trata como contraseña incorrecta.
    return false;
  }
}

let dummyHash: Promise<string> | undefined;

/**
 * Verifica contra un hash falso cuando el usuario no existe, para que el tiempo de
 * respuesta no delate la existencia de la cuenta. Siempre devuelve false.
 */
export async function verifyAgainstDummy(password: string): Promise<false> {
  dummyHash ??= hashPassword(randomToken(16));
  await verifyPassword(await dummyHash, password);
  return false;
}
