import { safeEqual } from "./crypto";

export type CsrfFailure = "origin_invalid" | "csrf_invalid";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function isSafeMethod(method: string): boolean {
  return SAFE_METHODS.has(method.toUpperCase());
}

/** El encabezado Origin debe existir y coincidir exactamente con el origen de la app. */
export function isAllowedOrigin(originHeader: string | null, appOrigin: string): boolean {
  if (!originHeader) return false;
  return originHeader === appOrigin;
}

/** Comparación en tiempo constante del token CSRF de la petición con el de la sesión. */
export function isValidCsrfToken(provided: string | null, expected: string): boolean {
  if (!provided || !expected) return false;
  return safeEqual(provided, expected);
}

/**
 * Comprobación completa para métodos que modifican estado: Origin exacto y token CSRF.
 * Devuelve el motivo del fallo o null si todo es correcto.
 */
export function checkCsrf(
  req: Request,
  expectedToken: string,
  appOrigin: string,
  headerName = "x-csrf-token",
): CsrfFailure | null {
  if (isSafeMethod(req.method)) return null;
  if (!isAllowedOrigin(req.headers.get("origin"), appOrigin)) return "origin_invalid";
  if (!isValidCsrfToken(req.headers.get(headerName), expectedToken)) return "csrf_invalid";
  return null;
}
