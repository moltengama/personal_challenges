import { jsonError, jsonOk, readJson, withSession } from "@/lib/api";
import { topup } from "@/lib/payments-client";
import { enforceLimit, failure, readIdempotencyKey } from "@/components/payments/http";
import { topupSchema } from "@/components/payments/validation";

export const dynamic = "force-dynamic";

export const POST = withSession(async (req, { session }) => {
  const key = readIdempotencyKey(req);
  if (!key.ok) return jsonError(400, key.code);

  const limited = await enforceLimit("topups", session.userId, 20, 600);
  if (limited) return limited;

  const input = await readJson(req, topupSchema);
  if (!input) return jsonError(400, "invalid_request");

  try {
    // El servicio comprueba que la tarjeta pertenece al userId de la sesión.
    const result = await topup(session.userId, input.cardId, input.amount, key.key);
    return jsonOk({ balance: result.balance }, 201);
  } catch (error) {
    return failure("topups.create", error);
  }
});
