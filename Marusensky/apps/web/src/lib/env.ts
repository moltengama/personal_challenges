import { z } from "zod";
import { strongSecret } from "@marusensky/shared";

/** Origen normalizado (esquema + host + puerto), sin barra final ni ruta. */
const originSchema = z
  .string()
  .url()
  .refine((value) => /^https?:$/.test(new URL(value).protocol), "Debe ser http o https")
  .transform((value) => new URL(value).origin);

const urlSchema = z
  .string()
  .url()
  .refine((value) => /^https?:$/.test(new URL(value).protocol), "Debe ser http o https")
  .transform((value) => value.replace(/\/+$/, ""));

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  // Los secretos rechazan marcadores de .env.example (CAMBIAR_*), valores repetidos o de poca variedad.
  SESSION_SECRET: strongSecret("SESSION_SECRET"),
  APP_ORIGIN: originSchema,
  MAIL_URL: urlSchema,
  MAIL_PUBLIC_URL: urlSchema,
  MAIL_SERVICE_TOKEN: strongSecret("MAIL_SERVICE_TOKEN"),
  PAYMENTS_URL: urlSchema,
  PAYMENTS_SERVICE_TOKEN: strongSecret("PAYMENTS_SERVICE_TOKEN"),
  MAIL_DOMAIN: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/, "Dominio de correo inválido")
    .default("umamail.local"),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  /** Saltos de proxy de confianza delante de la app (0 = ninguno; se ignora X-Forwarded-For). */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  /** Directorio de migraciones; por defecto se busca junto al proceso. */
  MIGRATIONS_DIR: z.string().min(1).optional(),
  /**
   * Conexión del rol propietario del esquema, usada solo para migrar. El rol de ejecución
   * (DATABASE_URL) no tiene permisos DDL; sin esta variable se migra con DATABASE_URL (desarrollo).
   */
  MIGRATOR_DATABASE_URL: z.string().min(1).optional(),
  /** auto = migrar al arrancar; only = migrar y salir (tarea de un solo uso); off = no migrar. */
  MIGRATIONS_MODE: z.enum(["auto", "only", "off"]).default("auto"),
  /** Valor de la flag del reto (CTF), entregada por correo al completar la cadena. No es un
   * secreto criptográfico (no usa `strongSecret`): es un texto fijo que define el operador. */
  CTF_FLAG: z.string().min(8),
});

export type Env = z.infer<typeof envSchema>;

/**
 * Valida un origen de variables. Los mensajes de error solo contienen nombres de
 * variable y el motivo, nunca los valores (pueden ser secretos).
 */
export function parseEnv(source: Record<string, string | undefined>): Env {
  // Las variables vacías se tratan como ausentes para que apliquen los valores por defecto.
  const cleaned: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(source)) {
    cleaned[key] = value === "" ? undefined : value;
  }
  const parsed = envSchema.safeParse(cleaned);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "(raíz)"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Configuración de entorno inválida: ${detail}`);
  }
  return parsed.data;
}

let cached: Env | undefined;

/** Valida en el primer acceso (no al importar) y memoiza el resultado. */
export function getEnv(): Env {
  if (!cached) cached = parseEnv(process.env);
  return cached;
}

/** Solo para pruebas: descarta el valor memoizado. */
export function resetEnvCache(): void {
  cached = undefined;
}

export const env: Env = new Proxy({} as Env, {
  get(_target, prop) {
    if (typeof prop === "symbol") return undefined;
    return getEnv()[prop as keyof Env];
  },
  has(_target, prop) {
    return typeof prop === "string" && prop in getEnv();
  },
  ownKeys() {
    return Reflect.ownKeys(getEnv());
  },
  getOwnPropertyDescriptor(_target, prop) {
    const value = getEnv();
    if (typeof prop === "string" && prop in value) {
      return { enumerable: true, configurable: true, value: value[prop as keyof Env] };
    }
    return undefined;
  },
});
