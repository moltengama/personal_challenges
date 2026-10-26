export const dynamic = "force-dynamic";

// Comprobación de vida para el orquestador: sin autenticación y sin tocar dependencias.
export function GET(): Response {
  return Response.json({ status: "ok" }, { headers: { "cache-control": "no-store" } });
}
