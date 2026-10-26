import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { SERVICE_TOKEN_HEADER } from "@marusensky/shared";

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/**
 * Autenticación servicio-a-servicio por token compartido, con comparación en tiempo constante
 * (se comparan los SHA-256 de ambos valores, que tienen siempre la misma longitud).
 */
export function requireServiceToken(expected: string) {
  const expectedDigest = digest(expected);
  return async function onRequest(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | undefined> {
    const provided = request.headers[SERVICE_TOKEN_HEADER];
    if (typeof provided !== "string" || !timingSafeEqual(digest(provided), expectedDigest)) {
      return reply.code(401).send({ error: "unauthorized" });
    }
    return undefined;
  };
}
