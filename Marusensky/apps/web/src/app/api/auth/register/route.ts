import { registerSchema } from "@marusensky/shared";
import { enforceRateLimit, getClientIp, jsonError, jsonOk, readJson, requireSameOrigin, route } from "@/lib/api";
import { generateMailboxPassword } from "@/lib/crypto";
import { isUniqueViolation, withTransaction } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { MailServiceError, provisionMailbox } from "@/lib/mail-client";
import { hashPassword } from "@/lib/password";
import { rateLimitKey } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

class MailboxExistsError extends Error {}

export const POST = route(async (req) => {
  const badOrigin = requireSameOrigin(req);
  if (badOrigin) return badOrigin;

  const limited = await enforceRateLimit([
    { key: rateLimitKey("register:ip", getClientIp(req)), limit: 10, windowSeconds: 3600 },
  ]);
  if (limited) return limited;

  const input = await readJson(req, registerSchema);
  if (!input) return jsonError(400, "invalid_input");

  const { MAIL_DOMAIN } = getEnv();
  const email = `${input.username.toLowerCase()}@${MAIL_DOMAIN}`;
  const mailboxPassword = generateMailboxPassword();
  const passwordHash = await hashPassword(input.password);

  try {
    // El usuario y el buzón se crean juntos: si el correo falla, se revierte el alta.
    await withTransaction(async (client) => {
      await client.query("INSERT INTO web.users (username, email, password_hash) VALUES ($1, $2, $3)", [
        input.username,
        email,
        passwordHash,
      ]);
      const created = await provisionMailbox(email, mailboxPassword);
      if (!created) throw new MailboxExistsError();
    });
  } catch (error) {
    if (isUniqueViolation(error) || error instanceof MailboxExistsError) {
      return jsonError(409, "username_unavailable");
    }
    if (error instanceof MailServiceError) return jsonError(503, "mail_unavailable");
    throw error;
  }

  // La contraseña del buzón solo se muestra aquí, una vez; no se almacena en claro.
  return jsonOk({ username: input.username, email, mailboxPassword }, 201);
});
