// Se ejecuta una vez al arrancar el servidor. Solo el runtime Node hace algo (migraciones y
// avance de carreras); el import dinámico dentro de la condición evita empaquetar pg/ioredis para Edge.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { registerNode } = await import("./instrumentation-node");
    await registerNode();
  }
}
