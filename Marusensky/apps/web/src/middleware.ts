import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "@marusensky/shared";
import { buildCsp, generateNonce, isProtectedPath } from "./lib/csp";

/** URL absoluta de /login. Se prefiere APP_ORIGIN para no depender del host interno tras un proxy. */
function loginUrl(request: NextRequest): URL {
  try {
    if (process.env.APP_ORIGIN) return new URL("/login", process.env.APP_ORIGIN);
  } catch {
    // APP_ORIGIN mal formado: se recurre al origen de la petición.
  }
  return new URL("/login", request.url);
}

export function middleware(request: NextRequest): NextResponse {
  // Redirección ligera: la validación real de la sesión ocurre en el layout y los manejadores.
  if (isProtectedPath(request.nextUrl.pathname) && !request.cookies.has(SESSION_COOKIE)) {
    const response = NextResponse.redirect(loginUrl(request), 307);
    response.headers.set("cache-control", "no-store");
    return response;
  }

  const nonce = generateNonce();
  const csp = buildCsp(nonce, process.env.NODE_ENV === "development");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  // Next lee la CSP de la petición para añadir el nonce a sus propios scripts.
  requestHeaders.set("content-security-policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("content-security-policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      // Solo se excluyen la API (JSON) y los estáticos de Next por PREFIJO. No se exime "cualquier ruta con
      // extensión": /races/x.js o /participants/a.b llegan a rutas dinámicas que sirven HTML y deben llevar CSP.
      source: "/((?!api/|_next/static/|_next/image|favicon\\.ico$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
