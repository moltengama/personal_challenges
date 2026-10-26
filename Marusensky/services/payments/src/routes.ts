import { cardRegisterSchema } from "@marusensky/shared";
import type { FastifyInstance, FastifyReply } from "fastify";
import { listBets, placeBet } from "./bets.js";
import type { CardVault } from "./card-vault.js";
import { deleteCard, listCards, registerCard } from "./cards.js";
import type { Db } from "./db.js";
import type { MoneyResult } from "./idempotency.js";
import { checkLedgerIntegrity } from "./ledger.js";
import { parseIdempotencyKey } from "./money.js";
import {
  betBody,
  cardIdParams,
  parseOrThrow,
  settleBody,
  settleParams,
  topupBody,
  userIdParams,
  userIdQuery,
  walletCreateBody,
} from "./schemas.js";
import { settleRace } from "./settlement.js";
import { topup } from "./topups.js";
import { ensureWallet, getWallet } from "./wallets.js";

export interface RouteDeps {
  db: Db;
  vault: CardVault;
}

function sendMoney(reply: FastifyReply, result: MoneyResult): FastifyReply {
  if (result.replayed) void reply.header("x-idempotent-replay", "true");
  return reply.code(result.status).send(result.body);
}

/** Rutas de `/v1`. Toda entrada se valida con zod y cada recurso se acota por el `userId` indicado. */
export function registerRoutes(v1: FastifyInstance, { db, vault }: RouteDeps): void {
  v1.get("/ping", async () => {
    await db.query("SELECT 1");
    return { status: "ok" };
  });

  // Informe de integridad del libro mayor (todo debe ser cero). Solo accesible con el token de servicio.
  v1.get("/ops/integrity", async () => checkLedgerIntegrity(db));

  v1.post("/wallets", async (request) => {
    const { userId } = parseOrThrow(walletCreateBody, request.body);
    return ensureWallet(db, userId);
  });

  v1.get("/wallets/:userId", async (request) => {
    const { userId } = parseOrThrow(userIdParams, request.params);
    return getWallet(db, userId);
  });

  v1.post("/cards", async (request, reply) => {
    const { userId } = parseOrThrow(walletCreateBody, request.body);
    // Los datos de la tarjeta se validan aparte para responder 422 sin eco de valores.
    const card = parseOrThrow(cardRegisterSchema, request.body, 422, "invalid_card");
    return reply.code(201).send(await registerCard(db, vault, userId, card));
  });

  v1.get("/cards", async (request) => {
    const { userId } = parseOrThrow(userIdQuery, request.query);
    return { cards: await listCards(db, userId) };
  });

  v1.delete("/cards/:id", async (request, reply) => {
    const { id } = parseOrThrow(cardIdParams, request.params);
    const { userId } = parseOrThrow(userIdQuery, request.query);
    await deleteCard(db, userId, id);
    return reply.code(204).send();
  });

  v1.post("/topups", async (request, reply) => {
    const body = parseOrThrow(topupBody, request.body);
    const idempotencyKey = parseIdempotencyKey(request.headers["idempotency-key"]);
    return sendMoney(reply, await topup(db, { ...body, idempotencyKey }));
  });

  v1.post("/bets", async (request, reply) => {
    const body = parseOrThrow(betBody, request.body);
    const idempotencyKey = parseIdempotencyKey(request.headers["idempotency-key"]);
    return sendMoney(reply, await placeBet(db, { ...body, idempotencyKey }));
  });

  v1.get("/bets", async (request) => {
    const { userId } = parseOrThrow(userIdQuery, request.query);
    return { bets: await listBets(db, userId) };
  });

  v1.post("/races/:raceId/settle", async (request) => {
    const { raceId } = parseOrThrow(settleParams, request.params);
    const { winnerHorseId } = parseOrThrow(settleBody, request.body);
    return settleRace(db, raceId, winnerHorseId);
  });
}
