import { SERVICE_TOKEN_HEADER } from "@marusensky/shared";
import { getEnv } from "./env";

const MAIL_TIMEOUT_MS = 5_000;

/** Error genérico del cliente de correo: no incluye cuerpos de respuesta ni el token. */
export class MailServiceError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "MailServiceError";
  }
}

async function postInternal(path: string, body: unknown): Promise<Response> {
  const { MAIL_URL, MAIL_SERVICE_TOKEN } = getEnv();
  try {
    return await fetch(`${MAIL_URL}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [SERVICE_TOKEN_HEADER]: MAIL_SERVICE_TOKEN,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(MAIL_TIMEOUT_MS),
      redirect: "error",
      cache: "no-store",
    });
  } catch {
    throw new MailServiceError("El servicio de correo no responde");
  }
}

async function discard(response: Response): Promise<void> {
  // Libera la conexión sin leer el cuerpo.
  try {
    await response.body?.cancel();
  } catch {
    // Nada que hacer.
  }
}

/** Da de alta un buzón. Devuelve false si ya existía (409). */
export async function provisionMailbox(address: string, password: string): Promise<boolean> {
  const response = await postInternal("/internal/mailboxes", { address, password });
  await discard(response);
  if (response.status === 201) return true;
  if (response.status === 409) return false;
  throw new MailServiceError("No se pudo crear el buzón", response.status);
}

/** Cambia la contraseña de un buzón existente. Devuelve false si no existe (404). */
export async function rotateMailboxPassword(address: string, password: string): Promise<boolean> {
  const response = await postInternal("/internal/mailboxes/password", { address, password });
  await discard(response);
  if (response.status === 200) return true;
  if (response.status === 404) return false;
  throw new MailServiceError("No se pudo cambiar la contraseña del buzón", response.status);
}

/** Entrega un mensaje en un buzón. Devuelve false si el buzón no existe (404). */
export async function deliverMail(message: { to: string; subject: string; text: string }): Promise<boolean> {
  const response = await postInternal("/internal/deliver", message);
  await discard(response);
  if (response.status === 202) return true;
  if (response.status === 404) return false;
  throw new MailServiceError("No se pudo entregar el mensaje", response.status);
}
