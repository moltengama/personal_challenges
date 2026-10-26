// Sonda de salud para HEALTHCHECK de las imágenes (node:22-slim no trae curl ni wget).
// Uso: node healthcheck.mjs <url>   -> código 0 si responde 2xx, 1 en cualquier otro caso.
const url = process.argv[2];
if (!url) {
  console.error("uso: node healthcheck.mjs <url>");
  process.exit(2);
}

try {
  const res = await fetch(url, { signal: AbortSignal.timeout(3000), redirect: "manual" });
  process.exit(res.status >= 200 && res.status < 300 ? 0 : 1);
} catch {
  process.exit(1);
}
