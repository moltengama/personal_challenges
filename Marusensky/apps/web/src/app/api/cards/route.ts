import { cardRegisterSchema } from "@marusensky/shared";
import { jsonError, jsonOk, readJson, withSession } from "@/lib/api";
import { addCard, listCards } from "@/lib/payments-client";
import { isCardExpired } from "@/components/payments/format";
import { enforceLimit, failure } from "@/components/payments/http";

export const dynamic = "force-dynamic";

// Solo el cuerpo declarado: el userId siempre sale de la sesión.
const bodySchema = cardRegisterSchema.strict();

export const GET = withSession(async (_req, { session }) => {
  try {
    return jsonOk({ cards: await listCards(session.userId) });
  } catch (error) {
    return failure("cards.list", error);
  }
});

export const POST = withSession(async (req, { session }) => {
  // Limita el alta de tarjetas para frenar pruebas masivas de números.
  const limited = await enforceLimit("cards", session.userId, 10, 600);
  if (limited) return limited;

  const input = await readJson(req, bodySchema);
  if (!input) return jsonError(400, "invalid_request");
  if (isCardExpired(input.expMonth, input.expYear)) return jsonError(422, "card_expired");

  try {
    const card = await addCard(session.userId, input);
    return jsonOk(card, 201);
  } catch (error) {
    return failure("cards.add", error);
  }
});
