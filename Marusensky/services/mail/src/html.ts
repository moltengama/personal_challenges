import type { MessageDetail, MessageSummary } from "./store.js";

const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
  "`": "&#96;",
};

/** Escapa un texto para insertarlo en contenido HTML o en un atributo entre comillas. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"'`]/g, (char) => ENTITIES[char] ?? char);
}

// Candidatos a enlace: solo http(s); se detienen en espacios y caracteres que no pueden ir en una URL.
const URL_CANDIDATE = /https?:\/\/[^\s<>"'`\\^{}|]+/giu;
const MAX_URL_LENGTH = 2048;

function countChar(text: string, char: string): number {
  let count = 0;
  for (const current of text) if (current === char) count++;
  return count;
}

/** Quita puntuación final que casi nunca forma parte de la URL (y paréntesis sin pareja). */
function trimTrailingPunctuation(candidate: string): string {
  let end = candidate.length;
  while (end > 0) {
    const char = candidate[end - 1] as string;
    const current = candidate.slice(0, end);
    if (".,;:!?".includes(char)) end--;
    else if (char === ")" && countChar(current, ")") > countChar(current, "(")) end--;
    else if (char === "]" && countChar(current, "]") > countChar(current, "[")) end--;
    else break;
  }
  return candidate.slice(0, end);
}

/** Devuelve la URL normalizada solo si es http(s), sin credenciales incrustadas y de longitud razonable. */
export function toSafeHttpUrl(raw: string): string | null {
  if (raw.length === 0 || raw.length > MAX_URL_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.hostname === "" || url.username !== "" || url.password !== "") return null;
  return url.href;
}

/**
 * Convierte texto plano en HTML seguro: todo el texto se escapa y las URL http(s)
 * válidas se envuelven en enlaces con rel="noopener noreferrer".
 */
export function linkifyToHtml(text: string): string {
  let output = "";
  let cursor = 0;
  for (const match of text.matchAll(URL_CANDIDATE)) {
    const start = match.index ?? 0;
    if (start < cursor) continue;
    const visible = trimTrailingPunctuation(match[0]);
    const href = toSafeHttpUrl(visible);
    if (href === null) continue;
    output += escapeHtml(text.slice(cursor, start));
    output += `<a href="${escapeHtml(href)}" rel="noopener noreferrer" target="_blank">${escapeHtml(visible)}</a>`;
    cursor = start + visible.length;
  }
  return output + escapeHtml(text.slice(cursor));
}

/** Fecha determinista (UTC) para la interfaz y para pruebas. */
export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

interface LayoutOptions {
  title: string;
  address?: string;
  content: string;
}

function layout({ title, address, content }: LayoutOptions): string {
  const account = address
    ? `<div class="account"><span class="account__address">${escapeHtml(address)}</span>
        <form method="post" action="/logout" class="inline"><button type="submit" class="btn btn--ghost">Cerrar sesión</button></form></div>`
    : "";
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(title)} · Umamail</title>
<link rel="stylesheet" href="/static/mail.css">
</head>
<body>
<header class="topbar">
  <a class="brand" href="/">Umamail</a>
  ${account}
</header>
<main class="page">
${content}
</main>
<footer class="footer">Umamail, el correo interno de Marusensky. Juega con responsabilidad.</footer>
</body>
</html>
`;
}

export type LoginNotice = "credentials" | "invalid" | "rate_limited";

const LOGIN_NOTICES: Record<LoginNotice, string> = {
  credentials: "La dirección o la contraseña no son correctas.",
  invalid: "Revisa los datos del formulario.",
  rate_limited: "Demasiados intentos. Espera un minuto y vuelve a probar.",
};

export function renderLogin(notice?: LoginNotice): string {
  const alert = notice ? `<p class="alert" role="alert">${escapeHtml(LOGIN_NOTICES[notice])}</p>` : "";
  return layout({
    title: "Entrar",
    content: `<section class="card card--narrow">
  <h1>Entra en tu buzón</h1>
  <p class="muted">Tu dirección es <strong>tu_usuario@dominio</strong>. La contraseña del buzón se mostró una sola vez al registrarte.</p>
  ${alert}
  <form method="post" action="/login" class="form">
    <label for="address">Dirección de correo</label>
    <input id="address" name="address" type="email" maxlength="120" autocomplete="username" required>
    <label for="password">Contraseña del buzón</label>
    <input id="password" name="password" type="password" maxlength="128" autocomplete="current-password" required>
    <button type="submit" class="btn">Entrar</button>
  </form>
</section>`,
  });
}

export function renderInbox(address: string, messages: readonly MessageSummary[]): string {
  const unread = messages.filter((message) => !message.read).length;
  const items = messages
    .map(
      (message) => `<li class="msg${message.read ? "" : " msg--unread"}">
      <a class="msg__link" href="/messages/${escapeHtml(message.id)}">
        <span class="msg__subject">${escapeHtml(message.subject)}</span>
        <span class="msg__meta">${message.read ? "" : '<span class="badge">Nuevo</span> '}<time datetime="${escapeHtml(message.createdAt)}">${escapeHtml(formatDate(message.createdAt))}</time></span>
      </a>
    </li>`,
    )
    .join("\n    ");
  const list =
    messages.length === 0
      ? `<p class="empty">Aún no tienes mensajes. Los códigos de verificación y los avisos de premios llegarán aquí.</p>`
      : `<ul class="msglist">
    ${items}
  </ul>`;
  return layout({
    title: "Bandeja de entrada",
    address,
    content: `<section class="card">
  <h1>Bandeja de entrada</h1>
  <p class="muted">${messages.length} ${messages.length === 1 ? "mensaje" : "mensajes"}, ${unread} sin leer.</p>
  ${list}
</section>`,
  });
}

export function renderMessage(address: string, message: MessageDetail): string {
  return layout({
    title: message.subject,
    address,
    content: `<article class="card">
  <p><a class="back" href="/">Volver a la bandeja</a></p>
  <h1>${escapeHtml(message.subject)}</h1>
  <p class="muted">Recibido el <time datetime="${escapeHtml(message.createdAt)}">${escapeHtml(formatDate(message.createdAt))}</time></p>
  <div class="msgbody">${linkifyToHtml(message.body)}</div>
</article>`,
  });
}

/** Página sencilla para errores y avisos (404, 403, 500...). */
export function renderNotice(title: string, message: string, address?: string): string {
  return layout({
    title,
    ...(address ? { address } : {}),
    content: `<section class="card card--narrow">
  <h1>${escapeHtml(title)}</h1>
  <p>${escapeHtml(message)}</p>
  <p><a class="back" href="/">Volver al inicio</a></p>
</section>`,
  });
}
