import { randomUUID } from "node:crypto";
import { OTP_TTL_SECONDS, loginSchema } from "@marusensky/shared";
import { enforceRateLimit, getClientIp, jsonError, jsonOk, readJson, requireSameOrigin, route } from "@/lib/api";
import {
  LOGIN_IP_LIMIT,
  loginIpUserRule,
  loginLockSeconds,
  otpUserFailRule,
  recordLoginFailure,
  tooManyRequests,
} from "@/lib/auth-guard";
import { generateOtp, hashOtp } from "@/lib/crypto";
import { db, withTransaction } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { deliverMail } from "@/lib/mail-client";
import { verifyAgainstDummy, verifyPassword } from "@/lib/password";
import { peekRateLimit, rateLimitKey } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

const OTP_MAX_ATTEMPTS = 5;

type UserRow = { id: string; username: string; email: string; password_hash: string };

export const POST = route(async (req) => {
  const badOrigin = requireSameOrigin(req);
  if (badOrigin) return badOrigin;

  const ip = getClientIp(req);
  const ipLimited = await enforceRateLimit([
    { key: rateLimitKey("login:ip", ip), ...LOGIN_IP_LIMIT },
  ]);
  if (ipLimited) return ipLimited;

  const input = await readJson(req, loginSchema);
  if (!input) return jsonError(400, "invalid_input");

  // Límite estrecho por (IP, usuario): quien insiste solo se bloquea a sí mismo para esa cuenta.
  const pairLimited = await enforceRateLimit([loginIpUserRule(ip, input.username)]);
  if (pairLimited) return pairLimited;

  // Espera corta y creciente por usuario, que solo crece con FALLOS de contraseña (no con intentos).
  // El propietario desde una IP en la que ya entró no se ve afectado.
  const lockSeconds = await loginLockSeconds(input.username, ip);
  if (lockSeconds > 0) return tooManyRequests(lockSeconds);

  const { rows } = await db.query<UserRow>(
    "SELECT id, username, email, password_hash FROM web.users WHERE lower(username) = lower($1)",
    [input.username],
  );
  const user = rows[0];

  // Con usuario inexistente se verifica contra un hash falso para igualar tiempos.
  const valid = user ? await verifyPassword(user.password_hash, input.password) : await verifyAgainstDummy(input.password);
  if (!user || !valid) {
    await recordLoginFailure(input.username);
    return jsonError(401, "invalid_credentials");
  }

  // El presupuesto de fallos de OTP abarca todos los desafíos: regenerarlos no lo restablece.
  // Se consulta después de validar la contraseña, para que solo quien la conoce vea este estado.
  const otpBudget = await peekRateLimit(otpUserFailRule(user.id));
  if (!otpBudget.allowed) return tooManyRequests(otpBudget.retryAfterSeconds);

  const { SESSION_SECRET } = getEnv();
  const challengeId = randomUUID();
  const code = generateOtp();
  const codeHash = hashOtp(SESSION_SECRET, challengeId, code);

  await withTransaction(async (client) => {
    // Solo el último desafío es válido: los anteriores se invalidan.
    await client.query(
      "UPDATE web.otp_challenges SET consumed_at = now() WHERE user_id = $1 AND purpose = 'login' AND consumed_at IS NULL",
      [user.id],
    );
    await client.query("DELETE FROM web.otp_challenges WHERE user_id = $1 AND expires_at < now() - interval '1 day'", [
      user.id,
    ]);
    await client.query(
      `INSERT INTO web.otp_challenges (id, user_id, purpose, code_hash, max_attempts, expires_at)
       VALUES ($1, $2, 'login', $3, $4, now() + make_interval(secs => $5))`,
      [challengeId, user.id, codeHash, OTP_MAX_ATTEMPTS, OTP_TTL_SECONDS],
    );
  });

  let delivered = false;
  try {
    delivered = await deliverMail({
      to: user.email,
      subject: "Tu código de acceso a Marusensky",
      text:
        `Tu código de acceso es: ${code}\n\n` +
        `Caduca en ${Math.round(OTP_TTL_SECONDS / 60)} minutos y solo se puede usar una vez.\n` +
        "Si no has intentado iniciar sesión, ignora este mensaje y cambia tu contraseña.",
    });
  } catch {
    delivered = false;
  }
  if (!delivered) {
    await db.query("UPDATE web.otp_challenges SET consumed_at = now() WHERE id = $1 AND consumed_at IS NULL", [
      challengeId,
    ]);
    return jsonError(503, "mail_unavailable");
  }

  return jsonOk({ challengeId });
});
