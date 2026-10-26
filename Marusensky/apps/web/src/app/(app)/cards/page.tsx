import { requireSession } from "@/lib/session";
import { listCards, type Card } from "@/lib/payments-client";
import { CardForm } from "@/components/payments/CardForm";
import { CardList } from "@/components/payments/CardList";
import s from "@/components/payments/payments.module.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Mis tarjetas" };

export default async function CardsPage() {
  const session = await requireSession();

  let cards: Card[] = [];
  let unavailable = false;
  try {
    cards = await listCards(session.userId);
  } catch {
    unavailable = true;
  }

  return (
    <section className={s.page}>
      <header className={s.pageHeader}>
        <div>
          <h1 className={s.title}>Mis tarjetas</h1>
          <p className={s.subtitle}>Registra una tarjeta para recargar tu saldo de carrats.</p>
        </div>
      </header>

      <div className={s.grid}>
        <div className={s.panel}>
          <h2 className={s.panelTitle}>Registrar tarjeta</h2>
          <CardForm />
        </div>

        <div className={s.panel}>
          <h2 className={s.panelTitle}>Tarjetas guardadas</h2>
          {unavailable ? (
            <p className={s.alert} role="alert">
              No se pudieron cargar tus tarjetas: el servicio de pagos no está disponible.
            </p>
          ) : (
            <CardList
              cards={cards.map((card) => ({
                id: card.id,
                brand: card.brand,
                last4: card.last4,
                expMonth: card.expMonth,
                expYear: card.expYear,
                holder: card.holder,
              }))}
            />
          )}
        </div>
      </div>
    </section>
  );
}
