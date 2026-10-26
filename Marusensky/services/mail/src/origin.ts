import type { IncomingHttpHeaders } from "node:http";

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function originOf(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * Defensa adicional a SameSite=Strict para los POST del webmail (CSRF, incluido el de login):
 * el origen de la petición debe coincidir con el host al que se llamó o estar en la lista permitida.
 */
export function isSameOriginRequest(headers: IncomingHttpHeaders, allowedOrigins: readonly string[] = []): boolean {
  const fetchSite = single(headers["sec-fetch-site"]);
  if (fetchSite !== undefined && fetchSite !== "same-origin" && fetchSite !== "none") return false;

  const host = single(headers.host)?.toLowerCase();
  const matches = (origin: string): boolean => {
    if (allowedOrigins.includes(origin)) return true;
    if (!host) return false;
    try {
      return new URL(origin).host.toLowerCase() === host;
    } catch {
      return false;
    }
  };

  const origin = single(headers.origin);
  if (origin !== undefined) {
    if (origin === "null") return fetchSite === "same-origin";
    const normalized = originOf(origin);
    return normalized !== null && matches(normalized);
  }

  const referer = single(headers.referer);
  if (referer !== undefined) {
    const normalized = originOf(referer);
    return normalized !== null && matches(normalized);
  }

  // Sin Origin ni Referer solo pueden ser clientes que no son navegadores (o navegación directa).
  return true;
}
