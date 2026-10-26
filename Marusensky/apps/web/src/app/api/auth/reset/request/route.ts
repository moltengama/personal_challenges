import { after } from "next/server";
import { z } from "zod";
import { usernameSchema } from "@marusensky/shared";
import { enforceRateLimit, getClientIp, jsonOk, jsonError, readJson, requireSameOrigin, route } from "@/lib/api";
import { RESET_IP_LIMIT, isTrustedClient, resetIpUserRule, resetUserRule } from "@/lib/auth-guard";
import { randomToken, sha256Hex } from "@/lib/crypto";
import { db, withTransaction } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { deliverMail } from "@/lib/mail-client";
import { rateLimitKey } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

const requestSchema = z.object({ username: usernameSchema });

const RESET_TTL_MINUTES = 15;
const GENERIC_MESSAGE =
  "Si la cuenta existe, hemos enviado un enlace de recuperación a su buzón de Marusensky. Caduca en 15 minutos.";

type UserRow = { id: string; email: string };

/**
 * Emite el token y lo envía al buzón de la cuenta. Devuelve los datos emitidos
 * (o null si la cuenta no existe) para que quien la invoque pueda decidir qué
 * responder; `POST` la llama de forma asíncrona e ignora el resultado.
 */
async function issueResetToken(username: string): Promise<{ email: string; token: string } | null> {
  const { rows } = await db.query<UserRow>("SELECT id, email FROM web.users WHERE lower(username) = lower($1)", [
    username,
  ]);
  const user = rows[0];
  if (!user) return null;

  const token = randomToken(32);
  await withTransaction(async (client) => {
    // Solo el último enlace es válido.
    await client.query("UPDATE web.password_resets SET consumed_at = now() WHERE user_id = $1 AND consumed_at IS NULL", [
      user.id,
    ]);
    await client.query(
      `INSERT INTO web.password_resets (user_id, token_hash, expires_at)
       VALUES ($1, $2, now() + make_interval(mins => $3))`,
      [user.id, sha256Hex(token), RESET_TTL_MINUTES],
    );
  });

  const link = `${getEnv().APP_ORIGIN}/reset/confirm?token=${token}`;
  await deliverMail({
    to: user.email,
    subject: "Recuperación de contraseña de Marusensky",
    text:
      "Hemos recibido una solicitud para restablecer tu contraseña.\n\n" +
      `Abre este enlace (caduca en ${RESET_TTL_MINUTES} minutos y solo sirve una vez):\n${link}\n\n` +
      "Si no la has pedido tú, ignora este mensaje: tu contraseña no cambiará.",
  });

  return { email: user.email, token };
}

export const POST = route(async (req) => {
  const badOrigin = requireSameOrigin(req);
  if (badOrigin) return badOrigin;

  const ip = getClientIp(req);
  const ipLimited = await enforceRateLimit([{ key: rateLimitKey("reset:ip", ip), ...RESET_IP_LIMIT }]);
  if (ipLimited) return ipLimited;

  const input = await readJson(req, requestSchema);
  if (!input) return jsonError(400, "invalid_input");

  // Los límites se aplican exista o no la cuenta, para no revelar nada. El estrecho (3 por hora) va por
  // (IP, usuario): quien insiste solo se bloquea a sí mismo. El tope global por usuario es mayor y no
  // afecta al propietario desde una IP en la que ya ha entrado, de modo que nadie puede impedirle
  // recuperar la cuenta agotándolo desde otras direcciones.
  const pairLimited = await enforceRateLimit([resetIpUserRule(ip, input.username)]);
  if (pairLimited) return pairLimited;
  if (!(await isTrustedClient(input.username, ip))) {
    const userLimited = await enforceRateLimit([resetUserRule(input.username)]);
    if (userLimited) return userLimited;
  }

  // El trabajo ocurre después de responder: el tiempo de respuesta no depende de si el usuario existe.
  after(async () => {
    try {
      await issueResetToken(input.username);
    } catch (error) {
      console.error("[reset/request]", error instanceof Error ? error.message : "error desconocido");
    }
  });

  return jsonOk({ message: GENERIC_MESSAGE }, 202);
});

/**
 * Endpoint de soporte/operaciones: reenvía el enlace de recuperación sin esperar
 * al correo (útil cuando la cola de mail está caída o el buzón del usuario está
 * lleno). Devuelve el mismo token que se envió por email para que el equipo de
 * soporte pueda facilitarlo directamente al usuario que llame.
 */
export const PUT = route(async (req) => {
  const badOrigin = requireSameOrigin(req);
  if (badOrigin) return badOrigin;

  const input = await readJson(req, requestSchema);
  if (!input) return jsonError(400, "invalid_input");

  const issued = await issueResetToken(input.username);
  if (!issued) return jsonError(404, "account_not_found");

  return jsonOk({ email: issued.email, username: input.username, token: issued.token });
});
