import { z } from "zod";
import { strongSecret } from "@marusensky/shared";

/** Booleano de entorno estricto ("true"/"false"); una cadena vacía equivale a no definirlo. */
function booleanFlag(defaultValue: boolean) {
  return z
    .preprocess((value) => (value === "" ? undefined : value), z.enum(["true", "false"]).default(defaultValue ? "true" : "false"))
    .transform((value) => value === "true");
}

/** Lista de orígenes (esquema + host + puerto) separada por comas, normalizados. */
const originList = z
  .string()
  .default("")
  .transform((value, ctx) => {
    const origins: string[] = [];
    for (const raw of value.split(",").map((item) => item.trim()).filter(Boolean)) {
      try {
        const url = new URL(raw);
        if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("esquema no permitido");
        origins.push(url.origin);
      } catch {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Origen no válido: ${raw}` });
        return z.NEVER;
      }
    }
    return origins;
  });

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4001),
  DATABASE_URL: z.string().min(1),
  // Rechaza marcadores de .env.example (CAMBIAR_*), valores repetidos o de poca variedad.
  SERVICE_TOKEN: strongSecret("SERVICE_TOKEN"),
  /** La cookie de sesión del webmail lleva el atributo Secure salvo que se desactive explícitamente (solo desarrollo local sin TLS). */
  COOKIE_SECURE: booleanFlag(true),
  /**
   * Saltos de proxy de confianza delante del servicio (0 = ninguno; se ignora X-Forwarded-For).
   * Es un número, nunca "todos": con 1 se toma la entrada que añadió el proxy más cercano (la última),
   * de modo que una IP falsificada por el cliente a la izquierda no cuenta.
   */
  TRUST_PROXY_HOPS: z.preprocess((value) => (value === "" ? undefined : value), z.coerce.number().int().min(0).max(5).default(0)),
  /** Conexión del rol propietario del esquema, solo para migrar (el rol de ejecución no tiene DDL). */
  MIGRATOR_DATABASE_URL: z.preprocess((value) => (value === "" ? undefined : value), z.string().min(1).optional()),
  /** auto = migrar al arrancar; only = migrar y salir (tarea de un solo uso); off = no migrar. */
  MIGRATIONS_MODE: z.preprocess((value) => (value === "" ? undefined : value), z.enum(["auto", "only", "off"]).default("auto")),
  /** Orígenes adicionales aceptados en los POST del webmail cuando un proxy cambia la cabecera Host. */
  WEBMAIL_ALLOWED_ORIGINS: originList,
});

export type MailConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): MailConfig {
  return envSchema.parse(env);
}
