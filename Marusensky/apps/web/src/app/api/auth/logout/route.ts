import { jsonOk, withSession } from "@/lib/api";
import { getEnv } from "@/lib/env";
import { destroySession } from "@/lib/session";
import { isSecureOrigin, serializeClearedSessionCookie } from "@/lib/session-cookie";

export const dynamic = "force-dynamic";

// withSession exige sesión válida, Origin === APP_ORIGIN y x-csrf-token correcto.
export const POST = withSession(async (_req, { session }) => {
  await destroySession(session.id);
  return jsonOk({ ok: true }, 200, {
    "set-cookie": serializeClearedSessionCookie(isSecureOrigin(getEnv().APP_ORIGIN)),
  });
});
