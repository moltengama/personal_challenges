import Link from "next/link";
import { CURRENCY } from "@marusensky/shared";
import { getSession } from "@/lib/session";
import { ensureWallet, getWallet } from "@/lib/payments-client";
import { formatCarrats } from "./format";
import s from "./payments.module.css";

/** Saldo del jugador para la cabecera. Si `payments` no responde, degrada sin romper la página. */
export async function BalanceBadge() {
  const session = await getSession();
  if (!session) return null;

  let balance: number | null = null;
  try {
    await ensureWallet(session.userId);
    balance = (await getWallet(session.userId)).balance;
  } catch {
    balance = null;
  }

  if (balance === null) {
    return (
      <span className={s.balanceOffline} role="status">
        Saldo no disponible
      </span>
    );
  }

  return (
    <Link href="/wallet" className={s.balanceLink} aria-label={`Saldo: ${formatCarrats(balance)} ${CURRENCY}`}>
      <span className={s.coin} aria-hidden="true" />
      <span>{formatCarrats(balance)}</span>
      <span className={s.balanceUnit}>{CURRENCY}</span>
    </Link>
  );
}

export default BalanceBadge;
