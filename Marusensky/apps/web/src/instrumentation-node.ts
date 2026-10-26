// Arranque del servidor en el runtime Node: migraciones de base de datos y avance periódico de las carreras.
export async function registerNode(): Promise<void> {
  // Nunca durante `next build` (allí no hay base de datos ni variables de entorno).
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  const { getEnv } = await import("./lib/env");
  const mode = getEnv().MIGRATIONS_MODE;

  // off: el esquema lo migra otra tarea (en Docker, el servicio de un solo uso con el rol propietario).
  if (mode !== "off") {
    const { runMigrations } = await import("./lib/migrate");

    // PostgreSQL puede tardar unos segundos en aceptar conexiones tras un arranque conjunto.
    const maxAttempts = 10;
    for (let attempt = 1; ; attempt++) {
      try {
        const applied = await runMigrations();
        if (applied.length > 0) console.log(`[migrate] aplicadas: ${applied.join(", ")}`);
        break;
      } catch (error) {
        const message = error instanceof Error ? error.message : "error desconocido";
        if (attempt >= maxAttempts) {
          console.error(`[migrate] fallo definitivo: ${message}`);
          throw error;
        }
        console.warn(`[migrate] intento ${attempt}/${maxAttempts} fallido: ${message}`);
        await new Promise((resolve) => setTimeout(resolve, 2_000));
      }
    }
  }

  // only: tarea de un solo uso; termina sin atender peticiones ni arrancar el avance de carreras.
  if (mode === "only") {
    console.log("[migrate] migraciones al día; fin de la tarea.");
    process.exit(0);
  }

  // Con la base lista, las carreras cierran, se resuelven y se liquidan aunque nadie visite las páginas.
  // Un fallo aquí no debe impedir que el servidor sirva peticiones: el avance también ocurre al navegar.
  try {
    const { startRaceTicker } = await import("./lib/races/lifecycle");
    startRaceTicker();
  } catch (error) {
    console.error(
      "[races] no se pudo activar el avance periódico:",
      error instanceof Error ? error.message : "error desconocido",
    );
  }
}
