import { CURRENCY } from "@marusensky/shared";
import { requireSession } from "@/lib/session";
import { ensureWallet, getWallet, listCards, type Card, type Wallet } from "@/lib/payments-client";
import { TopupForm } from "@/components/payments/TopupForm";
import { formatCarrats, formatDateTime, formatDelta, ledgerReasonLabel } from "@/components/payments/format";
import s from "@/components/payments/payments.module.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Mi cartera" };

const VISIBLE_ENTRIES = 20;

/** Los más recientes primero, sin depender del orden en que los devuelva el servicio. */
function recentEntries(wallet: Wallet) {
  return [...wallet.entries].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, VISIBLE_ENTRIES);
}

export default async function WalletPage() {
  const session = await requireSession();

  let wallet: Wallet | null = null;
  let cards: Card[] = [];
  let unavailable = false;
  try {
    await ensureWallet(session.userId);
    [wallet, cards] = await Promise.all([getWallet(session.userId), listCards(session.userId)]);
  } catch {
    unavailable = true;
  }

  return (
    <section className={s.page}>
      <header className={s.pageHeader}>
        <div>
          <h1 className={s.title}>Mi cartera</h1>
          <p className={s.subtitle}>Tu saldo, tus últimos movimientos y la recarga con tarjeta.</p>
        </div>
      </header>

      {unavailable || !wallet ? (
        <p className={s.alert} role="alert">
          No se pudo cargar tu cartera: el servicio de pagos no está disponible. Inténtalo de nuevo en unos minutos.
        </p>
      ) : (
        <>
          <div className={s.bigBalance}>
            <span className={s.bigBalanceValue}>{formatCarrats(wallet.balance)}</span>
            <span className={s.bigBalanceUnit}>{CURRENCY}</span>
          </div>

          <div className={s.grid}>
            <div className={s.panel}>
              <h2 className={s.panelTitle}>Recargar saldo</h2>
              <TopupForm cards={cards.map((card) => ({ id: card.id, brand: card.brand, last4: card.last4 }))} />
            </div>

            <div className={s.panel}>
              <h2 className={s.panelTitle}>Últimos movimientos</h2>
              {wallet.entries.length === 0 ? (
                <p className={s.empty}>Todavía no hay movimientos.</p>
              ) : (
                <div className={s.tableWrap}>
                  <table className={s.table}>
                    <thead>
                      <tr>
                        <th scope="col">Concepto</th>
                        <th scope="col" className={s.num}>
                          Importe
                        </th>
                        <th scope="col">Fecha</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recentEntries(wallet).map((entry) => (
                        <tr key={entry.id}>
                          <td>{ledgerReasonLabel(entry.reason)}</td>
                          <td className={`${s.num} ${entry.delta >= 0 ? s.gain : s.loss}`}>{formatDelta(entry.delta)}</td>
                          <td>{formatDateTime(entry.createdAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
