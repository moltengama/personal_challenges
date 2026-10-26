import { z } from "zod";
import { passwordSchema } from "@marusensky/shared";
import { enforceRateLimit, getClientIp, jsonError, jsonOk, readJson, requireSameOrigin, route } from "@/lib/api";
import { sha256Hex } from "@/lib/crypto";
import { db, withTransaction } from "@/lib/db";
import { deliverMail } from "@/lib/mail-client";
import { hashPassword } from "@/lib/password";
import { rateLimitKey } from "@/lib/ratelimit";
import { destroyAllUserSessions } from "@/lib/session";

export const dynamic = "force-dynamic";

const confirmSchema = z.object({
  // 32 bytes en base64url = 43 caracteres.
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  password: passwordSchema,
});

class InvalidTokenError extends Error {}

export const POST = route(async (req) => {
  const badOrigin = requireSameOrigin(req);
  if (badOrigin) return badOrigin;

  const limited = await enforceRateLimit([
    { key: rateLimitKey("reset-confirm:ip", getClientIp(req)), limit: 10, windowSeconds: 900 },
  ]);
  if (limited) return limited;

  const input = await readJson(req, confirmSchema);
  if (!input) return jsonError(400, "invalid_input");

  const tokenHash = sha256Hex(input.token);

  // Comprobación barata antes de gastar CPU en Argon2 con tokens inválidos.
  const probe = await db.query(
    "SELECT 1 FROM web.password_resets WHERE token_hash = $1 AND consumed_at IS NULL AND expires_at > now()",
    [tokenHash],
  );
  if (probe.rowCount === 0) return jsonError(400, "invalid_token");

  const passwordHash = await hashPassword(input.password);

  let account: { userId: string; email: string };
  try {
    account = await withTransaction(async (client) => {
      // Consumo atómico de un solo uso.
      const consumed = await client.query<{ user_id: string }>(
        `UPDATE web.password_resets
            SET consumed_at = now()
          WHERE token_hash = $1 AND consumed_at IS NULL AND expires_at > now()
          RETURNING user_id`,
        [tokenHash],
      );
      const row = consumed.rows[0];
      if (!row) throw new InvalidTokenError();

      // `mailbox_recovery_pending` se consume en el próximo login con OTP correcto: ese paso
      // rota la contraseña del buzón y la devuelve una sola vez (ver apps/web/src/app/api/auth/otp/route.ts).
      // Restablecer la contraseña web no basta por sí solo para leer el correo de la cuenta.
      const updated = await client.query<{ email: string }>(
        "UPDATE web.users SET password_hash = $2, mailbox_recovery_pending = true WHERE id = $1 RETURNING email",
        [row.user_id, passwordHash],
      );
      const user = updated.rows[0];
      if (!user) throw new InvalidTokenError();

      // Otros enlaces y códigos de acceso pendientes dejan de valer.
      await client.query("UPDATE web.password_resets SET consumed_at = now() WHERE user_id = $1 AND consumed_at IS NULL", [
        row.user_id,
      ]);
      await client.query("UPDATE web.otp_challenges SET consumed_at = now() WHERE user_id = $1 AND consumed_at IS NULL", [
        row.user_id,
      ]);

      // Si Redis falla aquí, se revierte todo y el enlace sigue siendo utilizable.
      await destroyAllUserSessions(row.user_id);
      return { userId: row.user_id, email: user.email };
    });
  } catch (error) {
    if (error instanceof InvalidTokenError) return jsonError(400, "invalid_token");
    throw error;
  }

  // Cierra la ventana de una sesión creada entre la invalidación y el COMMIT.
  try {
    await destroyAllUserSessions(account.userId);
  } catch (error) {
    console.error("[reset/confirm] segunda invalidación fallida:", error instanceof Error ? error.message : "error");
  }

  // Aviso al buzón de la cuenta; si falla no se deshace el cambio.
  try {
    await deliverMail({
      to: account.email,
      subject: "Tu contraseña de Marusensky ha cambiado",
      text:
        "La contraseña de tu cuenta se ha restablecido y se han cerrado todas tus sesiones.\n" +
        "Si no has sido tú, contacta con el soporte de inmediato.",
    });
  } catch {
    // Mejor esfuerzo.
  }

  return jsonOk({ ok: true });
});
