import Link from "next/link";
import { CURRENCY } from "@marusensky/shared";
import { requireSession } from "@/lib/session";
import { getBetHistory, type BetRow } from "@/components/payments/bet-history";
import { betStatusLabel, formatCarrats, formatDateTime, formatOdds } from "@/components/payments/format";
import s from "@/components/payments/payments.module.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Mis apuestas" };

const BADGE: Record<BetRow["status"], string> = {
  open: s.badgeOpen ?? "",
  won: s.badgeWon ?? "",
  lost: s.badgeLost ?? "",
};

export default async function BetsPage() {
  const session = await requireSession();

  let bets: BetRow[] = [];
  let unavailable = false;
  try {
    bets = await getBetHistory(session.userId);
  } catch {
    unavailable = true;
  }

  return (
    <section className={s.page}>
      <header className={s.pageHeader}>
        <div>
          <h1 className={s.title}>Mis apuestas</h1>
          <p className={s.subtitle}>Historial de tus apuestas y su resultado.</p>
        </div>
        <Link className={s.link} href="/races">
          Ver carreras
        </Link>
      </header>

      {unavailable ? (
        <p className={s.alert} role="alert">
          No se pudo cargar el historial: el servicio de pagos no está disponible. Inténtalo de nuevo en unos minutos.
        </p>
      ) : bets.length === 0 ? (
        <p className={s.empty}>
          Aún no has apostado. <Link className={s.link} href="/races">Elige una carrera</Link> y prueba suerte.
        </p>
      ) : (
        <div className={s.tableWrap}>
          <table className={s.table}>
            <thead>
              <tr>
                <th scope="col">Carrera</th>
                <th scope="col">Participante</th>
                <th scope="col" className={s.num}>
                  Apuesta ({CURRENCY})
                </th>
                <th scope="col" className={s.num}>
                  Cuota
                </th>
                <th scope="col">Estado</th>
                <th scope="col" className={s.num}>
                  Pago ({CURRENCY})
                </th>
                <th scope="col">Fecha</th>
              </tr>
            </thead>
            <tbody>
              {bets.map((bet) => (
                <tr key={bet.id}>
                  <td>{bet.raceName}</td>
                  <td>{bet.horseName}</td>
                  <td className={s.num}>{formatCarrats(bet.amount)}</td>
                  <td className={s.num}>{formatOdds(bet.oddsX100)}</td>
                  <td>
                    <span className={`${s.badge} ${BADGE[bet.status]}`}>{betStatusLabel(bet.status)}</span>
                  </td>
                  <td className={`${s.num} ${bet.status === "won" ? s.gain : ""}`}>
                    {bet.status === "won" ? formatCarrats(bet.payout) : "—"}
                  </td>
                  <td>{formatDateTime(bet.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
