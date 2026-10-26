// Entrega de la recompensa del reto (CTF): cuando el saldo de la cuenta víctima supera el
// umbral, se envía la flag por correo una única vez, incluso con varias instancias de `web`
// liquidando carreras a la vez.
import type { Pool } from "pg";
import { CTF_VICTIM_USERNAME } from "@/lib/ctf/npc";
import { getEnv } from "@/lib/env";
import { deliverMail } from "@/lib/mail-client";
import { getWallet } from "@/lib/payments-client";

/** Saldo (en carrats) que desencadena la entrega de la flag. */
export const CTF_FLAG_THRESHOLD = 100_000;

// Id fijo de la marca de entrega: solo puede existir una fila con este id (ver migración 003).
const DELIVERY_ID = "victim_overdraft";

function logError(scope: string, error: unknown): void {
  console.error(`[ctf:${scope}]`, error instanceof Error ? error.message : "error desconocido");
}

/**
 * Comprueba si la cuenta víctima ya alcanzó el umbral de la flag y, si es la primera vez, la
 * entrega por correo. Pensada para llamarse justo después de liquidar una carrera (igual que
 * `advanceRaces` llama a `settleRace`): nunca lanza, los errores solo se registran.
 */
export async function deliverCtfFlagIfWon(db: Pool): Promise<void> {
  // Consulta barata primero: evita tocar payments en el caso común (flag ya entregada).
  const already = await db.query("SELECT 1 FROM web.ctf_flag_deliveries WHERE id = $1", [DELIVERY_ID]);
  if ((already.rowCount ?? 0) > 0) return;

  const user = await db.query<{ id: string; email: string }>(
    "SELECT id, email FROM web.users WHERE lower(username) = lower($1)",
    [CTF_VICTIM_USERNAME],
  );
  const victim = user.rows[0];
  if (!victim) return; // Todavía no se ha sembrado la cuenta NPC.

  let balance: number;
  try {
    balance = (await getWallet(victim.id)).balance;
  } catch (error) {
    logError("check_balance", error);
    return;
  }
  if (balance < CTF_FLAG_THRESHOLD) return;

  const inserted = await db.query<{ id: string }>(
    "INSERT INTO web.ctf_flag_deliveries (id) VALUES ($1) ON CONFLICT (id) DO NOTHING RETURNING id",
    [DELIVERY_ID],
  );
  if ((inserted.rowCount ?? 0) === 0) return; // Otra instancia ya ganó la carrera por entregarla.

  try {
    await deliverMail({
      to: victim.email,
      subject: "Marusensky — recompensa por fidelidad",
      text:
        "Gracias por tu fidelidad a Marusensky. Como agradecimiento por tu saldo acumulado, " +
        "te hacemos entrega de tu recompensa:\n\n" +
        `${getEnv().CTF_FLAG}\n`,
    });
  } catch (error) {
    logError("deliver", error);
  }
}
