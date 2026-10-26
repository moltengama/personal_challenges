import { jsonError, withSession } from "@/lib/api";
import { deleteCard } from "@/lib/payments-client";
import { isUuid } from "@/components/payments/format";
import { failure } from "@/components/payments/http";

export const dynamic = "force-dynamic";

export const DELETE = withSession(async (_req, { session, params }) => {
  const { id } = (await params) as { id?: unknown };
  if (!isUuid(id)) return jsonError(404, "not_found");

  try {
    // El servicio comprueba que la tarjeta pertenece al userId de la sesión.
    await deleteCard(session.userId, id);
    return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
  } catch (error) {
    return failure("cards.delete", error);
  }
});
