import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { SERVICE_TOKEN_HEADER } from "@marusensky/shared";

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/** Autenticación servicio-a-servicio por token compartido, con comparación en tiempo constante. */
export function requireServiceToken(expected: string) {
  const expectedDigest = digest(expected);
  return async function preHandler(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const provided = request.headers[SERVICE_TOKEN_HEADER];
    if (typeof provided !== "string" || !timingSafeEqual(digest(provided), expectedDigest)) {
      await reply.code(401).send({ error: "unauthorized" });
    }
  };
}
