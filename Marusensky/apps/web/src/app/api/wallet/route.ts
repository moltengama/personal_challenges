import { jsonOk, withSession } from "@/lib/api";
import { ensureWallet, getWallet } from "@/lib/payments-client";
import { failure } from "@/components/payments/http";

export const dynamic = "force-dynamic";

export const GET = withSession(async (_req, { session }) => {
  try {
    await ensureWallet(session.userId);
    const wallet = await getWallet(session.userId);
    return jsonOk({ balance: wallet.balance, entries: wallet.entries });
  } catch (error) {
    return failure("wallet.get", error);
  }
});
