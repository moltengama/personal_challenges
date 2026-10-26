import { strongHexKey, strongSecret } from "@marusensky/shared";
import { z } from "zod";

/** Una cadena vacía equivale a no definir la variable (así lo entrega Compose cuando no hay valor). */
const emptyAsUndefined = (value: unknown) => (value === "" ? undefined : value);

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4002),
  DATABASE_URL: z.string().min(1),
  /** Conexión del rol propietario del esquema, solo para migrar (el rol de ejecución no tiene DDL). */
  MIGRATOR_DATABASE_URL: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),
  /** auto = migrar al arrancar; only = migrar y salir (tarea de un solo uso); off = no migrar. */
  MIGRATIONS_MODE: z.preprocess(emptyAsUndefined, z.enum(["auto", "only", "off"]).default("auto")),
  // Rechazan marcadores de .env.example (CAMBIAR_*), valores repetidos o de poca variedad.
  SERVICE_TOKEN: strongSecret("SERVICE_TOKEN"),
  /**
   * Clave HMAC-SHA256 (32 bytes en hexadecimal) de las huellas de tarjeta. El PAN no se guarda ni se
   * cifra: solo se persiste la huella. Rotar esta clave cambia todas las huellas y desactiva la
   * detección de tarjetas duplicadas (cards_user_fingerprint_unique) hasta recalcularlas.
   */
  CARD_VAULT_KEY: strongHexKey("CARD_VAULT_KEY"),
  /** Segundos entre comprobaciones de integridad del libro mayor (0 = solo al arrancar). */
  INTEGRITY_CHECK_INTERVAL_SECONDS: z.preprocess(emptyAsUndefined, z.coerce.number().int().min(0).max(86_400).default(300)),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
});

export type PaymentsConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): PaymentsConfig {
  return envSchema.parse(env);
}
