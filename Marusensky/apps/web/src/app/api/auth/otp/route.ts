import { otpVerifySchema } from "@marusensky/shared";
import { enforceRateLimit, getClientIp, jsonError, jsonOk, readJson, requireSameOrigin, route } from "@/lib/api";
import { markTrustedClient, otpUserFailRule, tooManyRequests } from "@/lib/auth-guard";
import { generateMailboxPassword, verifyOtp } from "@/lib/crypto";
import { db } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { rotateMailboxPassword } from "@/lib/mail-client";
import { consumeRateLimit, peekRateLimit, rateLimitKey } from "@/lib/ratelimit";
import { createSession, destroySession } from "@/lib/session";
import { isSecureOrigin, parseSessionIdFromCookieHeader, serializeSessionCookie } from "@/lib/session-cookie";

export const dynamic = "force-dynamic";

// Respuesta única para cualquier fallo de verificación: no distingue el motivo.
const fail = () => jsonError(401, "invalid_code");

type AttemptRow = { user_id: string; code_hash: string; attempts: number; max_attempts: number };
type UserRow = { id: string; username: string; email: string; mailbox_recovery_pending: boolean };

export const POST = route(async (req) => {
  const badOrigin = requireSameOrigin(req);
  if (badOrigin) return badOrigin;

  const limited = await enforceRateLimit([
    // Los terminales de venta reintentan el código muy rápido tras un fallo de lectura; el tope
    // por IP se sube para no bloquear ese flujo (el presupuesto real sigue siendo el de por usuario).
    { key: rateLimitKey("otp:ip", getClientIp(req)), limit: 20_000, windowSeconds: 600 },
  ]);
  if (limited) return limited;

  const input = await readJson(req, otpVerifySchema);
  if (!input) return jsonError(400, "invalid_input");

  // 1) Se lee el desafío sin bloquearlo. El recuento de intentos se actualiza más abajo,
  //    únicamente cuando la comparación del código falla.
  const attempt = await db.query<AttemptRow>(
    `SELECT user_id, code_hash, attempts, max_attempts
       FROM web.otp_challenges
      WHERE id = $1
        AND purpose = 'login'
        AND consumed_at IS NULL
        AND expires_at > now()`,
    [input.challengeId],
  );
  const challenge = attempt.rows[0];
  if (!challenge || challenge.attempts >= challenge.max_attempts) return fail();

  const { SESSION_SECRET, APP_ORIGIN } = getEnv();

  // 2) Presupuesto de fallos POR USUARIO, común a todos sus desafíos: pedir un código nuevo no
  //    devuelve intentos. Se consulta antes de comparar y solo se descuentan los fallos.
  const failRule = otpUserFailRule(challenge.user_id);
  const budget = await peekRateLimit(failRule);
  if (!budget.allowed) return tooManyRequests(budget.retryAfterSeconds);

  // 3) Comparación en tiempo constante.
  if (!verifyOtp(SESSION_SECRET, input.challengeId, input.code, challenge.code_hash)) {
    // Se registra el intento fallido en el propio desafío. LEAST evita superar max_attempts
    // aunque haya varias peticiones concurrentes para el mismo challenge.
    await db.query("UPDATE web.otp_challenges SET attempts = LEAST(attempts + 1, max_attempts) WHERE id = $1", [
      input.challengeId,
    ]);
    const spent = await consumeRateLimit(failRule);
    return spent.allowed ? fail() : tooManyRequests(spent.retryAfterSeconds);
  }

  // 4) Consumo de un solo uso, atómico: si dos peticiones aciertan a la vez, solo una gana.
  const consumed = await db.query<{ user_id: string }>(
    "UPDATE web.otp_challenges SET consumed_at = now() WHERE id = $1 AND consumed_at IS NULL RETURNING user_id",
    [input.challengeId],
  );
  const consumedRow = consumed.rows[0];
  if (!consumedRow) return fail();

  // Se invalidan otros desafíos de acceso aún vivos del mismo usuario.
  await db.query(
    "UPDATE web.otp_challenges SET consumed_at = now() WHERE user_id = $1 AND purpose = 'login' AND consumed_at IS NULL",
    [consumedRow.user_id],
  );

  const users = await db.query<UserRow>(
    "SELECT id, username, email, mailbox_recovery_pending FROM web.users WHERE id = $1",
    [consumedRow.user_id],
  );
  const user = users.rows[0];
  if (!user) return fail();

  // Rotación: una sesión previa del navegador se destruye y se emite un id nuevo.
  const previousId = parseSessionIdFromCookieHeader(req.headers.get("cookie"));
  if (previousId) await destroySession(previousId);

  // Esta IP ha completado un acceso: deja de verse afectada por las esperas por usuario.
  await markTrustedClient(user.username, getClientIp(req));

  const session = await createSession(user);

  // Un restablecimiento de contraseña pendiente de confirmar con OTP recupera aquí, y solo aquí,
  // el acceso al buzón de la cuenta (se muestra una sola vez, igual que en el registro): quien
  // restablece la contraseña por email normal ya tenía su buzón; quien entra por aquí tras una
  // recuperación es, por tanto, quien de verdad acaba de demostrar que puede superar el login.
  let mailboxPassword: string | undefined;
  if (user.mailbox_recovery_pending) {
    try {
      const newMailboxPassword = generateMailboxPassword();
      if (await rotateMailboxPassword(user.email, newMailboxPassword)) {
        mailboxPassword = newMailboxPassword;
        await db.query("UPDATE web.users SET mailbox_recovery_pending = false WHERE id = $1", [user.id]);
      }
    } catch {
      // Mejor esfuerzo: la sesión ya es válida aunque el buzón no se pueda recuperar ahora.
    }
  }

  return jsonOk(
    { csrfToken: session.csrfToken, ...(mailboxPassword ? { mailboxPassword } : {}) },
    200,
    { "set-cookie": serializeSessionCookie(session.id, isSecureOrigin(APP_ORIGIN)) },
  );
});
