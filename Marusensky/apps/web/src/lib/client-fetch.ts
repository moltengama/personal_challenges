// Utilidades para componentes de cliente. Solo se usan en el navegador.

export interface ApiFetchInit extends Omit<RequestInit, "body"> {
  body?: BodyInit | null;
  /** Atajo: se serializa a JSON y se envía con Content-Type application/json. */
  json?: unknown;
}

/** Token CSRF que el layout autenticado pinta en <meta name="csrf-token">. */
export function getCsrfToken(): string | null {
  if (typeof document === "undefined") return null;
  return document.querySelector<HTMLMetaElement>('meta[name="csrf-token"]')?.content || null;
}

/**
 * fetch hacia la API propia: solo rutas relativas al mismo origen (el token CSRF nunca sale
 * del sitio), cabeceras JSON y x-csrf-token cuando hay sesión.
 */
export async function apiFetch(path: string, init: ApiFetchInit = {}): Promise<Response> {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) {
    throw new Error("apiFetch solo admite rutas relativas al mismo origen");
  }

  const { json, headers: initHeaders, body, ...rest } = init;
  const headers = new Headers(initHeaders);
  headers.set("accept", "application/json");

  let payload: BodyInit | null | undefined = body;
  if (json !== undefined) {
    payload = JSON.stringify(json);
    headers.set("content-type", "application/json");
  } else if (typeof body === "string" && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }

  const csrf = getCsrfToken();
  if (csrf) headers.set("x-csrf-token", csrf);

  return fetch(path, {
    ...rest,
    headers,
    body: payload,
    credentials: "same-origin",
    cache: "no-store",
  });
}

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  /** Cuerpo JSON ya interpretado; null si no había cuerpo o no era JSON. */
  data: T | null;
}

/** apiFetch + lectura tolerante del JSON de respuesta. */
export async function apiJson<T = unknown>(path: string, init: ApiFetchInit = {}): Promise<ApiResult<T>> {
  const response = await apiFetch(path, init);
  let data: T | null = null;
  try {
    data = (await response.json()) as T;
  } catch {
    data = null;
  }
  return { ok: response.ok, status: response.status, data };
}
