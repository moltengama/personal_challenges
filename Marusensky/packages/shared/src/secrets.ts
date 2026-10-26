import { z } from "zod";

/**
 * Marcadores de posición habituales en plantillas de configuración. Un secreto que los contiene
 * es público por definición (está en el repositorio o en la documentación).
 */
const PLACEHOLDER = /cambiar|changeme|change[-_ ]?me|placeholder|example|ejemplo|replace[-_ ]?me|not[-_ ]a[-_ ]secret/i;

/** Caracteres distintos mínimos: descarta "xxxx…", "0000…" o alfabetos triviales. */
export const MIN_SECRET_DISTINCT = 10;

/**
 * Motivo por el que un secreto no es aceptable, o `null` si lo es. El texto nunca incluye el valor.
 * Comprueba longitud, marcadores de posición, variedad de caracteres y repeticiones de un bloque.
 */
export function secretProblem(value: string, minLength = 32, minDistinct = MIN_SECRET_DISTINCT): string | null {
  if (value.length < minLength) return `necesita al menos ${minLength} caracteres`;
  if (PLACEHOLDER.test(value)) return "parece un marcador de posición o un valor de ejemplo";
  if (new Set(value).size < minDistinct) return `necesita al menos ${minDistinct} caracteres distintos`;
  if (/^(.+?)\1+$/s.test(value)) return "no puede ser un bloque repetido";
  return null;
}

export function isStrongSecret(value: string, minLength = 32, minDistinct = MIN_SECRET_DISTINCT): boolean {
  return secretProblem(value, minLength, minDistinct) === null;
}

/** Esquema Zod para secretos de configuración; el mensaje de error nunca incluye el valor. */
export function strongSecret(label: string, minLength = 32, minDistinct = MIN_SECRET_DISTINCT) {
  return z.string().superRefine((value, ctx) => {
    const problem = secretProblem(value, minLength, minDistinct);
    if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${label} ${problem}` });
  });
}

/** Clave de 32 bytes en hexadecimal (64 caracteres) que además supera la política de secretos. */
export function strongHexKey(label: string) {
  return z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, `${label} debe ser una clave de 32 bytes en hexadecimal (64 caracteres)`)
    .superRefine((value, ctx) => {
      // Una clave hexadecimal aleatoria tiene casi siempre 12 o más símbolos distintos; 8 es un suelo holgado.
      const problem = secretProblem(value, 64, 8);
      if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${label} ${problem}` });
    });
}
