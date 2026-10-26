import { randomBytes, randomInt } from "node:crypto";

/** Generador en [0, 1) respaldado por el CSPRNG del sistema (no usa Math.random). */
export function cryptoRand(): number {
  return randomInt(0, 2 ** 31) / 2 ** 31;
}

/** Semilla secreta de una carrera: 192 bits aleatorios. Solo vive en el servidor. */
export function newRaceSeed(): string {
  return randomBytes(24).toString("hex");
}
