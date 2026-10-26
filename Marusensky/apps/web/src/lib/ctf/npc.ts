// Aprovisionamiento de la cuenta NPC del reto (CTF): una cuenta más, dada de alta con el mismo
// patrón que el registro normal (usuario + buzón + cartera), para que la cadena de fallos
// deliberados del reto tenga una víctima real sobre la que operar.
import type { Pool } from "pg";
import { generateMailboxPassword, randomToken } from "@/lib/crypto";
import { getEnv } from "@/lib/env";
import { provisionMailbox } from "@/lib/mail-client";
import { hashPassword } from "@/lib/password";
import { ensureWallet } from "@/lib/payments-client";

/** Usuario de la cuenta víctima del reto. Su contraseña inicial es irrelevante: se entra por el flujo de reset. */
export const CTF_VICTIM_USERNAME = "yuiko_sato";

function logError(scope: string, error: unknown): void {
  // Solo el mensaje: nunca cuerpos, cabeceras ni contraseñas.
  console.error(`[ctf:${scope}]`, error instanceof Error ? error.message : "error desconocido");
}

/**
 * Da de alta la cuenta NPC de la víctima si todavía no existe (comparación de username
 * case-insensitive, igual que el resto del código de auth). Idempotente: se puede llamar en
 * cada arranque, igual que `seedRacesIfEmpty`.
 *
 * El buzón y la cartera son tolerantes a fallos parciales: si fallan tras crear el usuario, se
 * registra el error pero no se revierte el alta ni se interrumpe el arranque de `web` (a
 * diferencia del registro normal, aquí no hay una petición HTTP a la que responder con un error).
 */
export async function ensureCtfVictimSeeded(db: Pool): Promise<void> {
  const existing = await db.query("SELECT 1 FROM web.users WHERE lower(username) = lower($1)", [
    CTF_VICTIM_USERNAME,
  ]);
  if ((existing.rowCount ?? 0) > 0) return;

  const { MAIL_DOMAIN } = getEnv();
  const email = `${CTF_VICTIM_USERNAME}@${MAIL_DOMAIN}`;
  // Nunca se usa para entrar: el reto accede a esta cuenta por el flujo de restablecimiento de contraseña.
  const passwordHash = await hashPassword(randomToken(32));

  let userId: string | undefined;
  try {
    const inserted = await db.query<{ id: string }>(
      "INSERT INTO web.users (username, email, password_hash) VALUES ($1, $2, $3) RETURNING id",
      [CTF_VICTIM_USERNAME, email, passwordHash],
    );
    userId = inserted.rows[0]?.id;
  } catch (error) {
    // Puede ser una condición de carrera con otra instancia arrancando a la vez (el username ya
    // existe) o un fallo real; en ambos casos la siguiente pasada de arranque reintenta.
    logError("seed_user", error);
    return;
  }
  if (!userId) {
    logError("seed_user", new Error("alta de la víctima del CTF sin id devuelto"));
    return;
  }

  try {
    // La contraseña del buzón no se guarda en ningún sitio: nadie necesita entrar al webmail
    // de la víctima directamente, solo recibir correo en él.
    await provisionMailbox(email, generateMailboxPassword());
  } catch (error) {
    logError("seed_mailbox", error);
  }

  try {
    await ensureWallet(userId); // Alta por defecto: 1000 carrats.
  } catch (error) {
    logError("seed_wallet", error);
  }
}
