"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/client-fetch";
import { brandLabel, errorMessage, formatExpiry, maskedCard, type CardView } from "./format";
import s from "./payments.module.css";

export interface CardListProps {
  cards: CardView[];
}

export function CardList({ cards }: CardListProps) {
  const router = useRouter();
  const [confirming, setConfirming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function remove(id: string) {
    if (deleting) return;
    setError(null);
    setDeleting(id);
    try {
      const res = await apiFetch(`/api/cards/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (res.ok) {
        setConfirming(null);
        router.refresh();
      } else {
        const data: unknown = await res.json().catch(() => null);
        const code = typeof data === "object" && data !== null && "error" in data ? data.error : null;
        setError(errorMessage(code));
      }
    } catch {
      setError("No se pudo conectar con el servidor. Inténtalo de nuevo.");
    } finally {
      setDeleting(null);
    }
  }

  if (cards.length === 0) {
    return <p className={s.empty}>Todavía no has registrado ninguna tarjeta.</p>;
  }

  return (
    <div className={s.form}>
      {error ? (
        <p className={s.alert} role="alert">
          {error}
        </p>
      ) : null}
      <ul className={s.cardList}>
        {cards.map((card) => (
          <li key={card.id} className={s.creditCard}>
            <div className={s.cardTop}>
              <span className={s.cardBrand}>{brandLabel(card.brand)}</span>
            </div>
            <div className={s.cardNumber} aria-label={`Tarjeta terminada en ${card.last4}`}>
              {maskedCard(card.last4)}
            </div>
            <div className={s.cardMeta}>
              <span>{card.holder}</span>
              <span>Caduca {formatExpiry(card.expMonth, card.expYear)}</span>
            </div>
            <div className={s.cardActions}>
              {confirming === card.id ? (
                <>
                  <span className={s.hint}>¿Eliminar esta tarjeta?</span>
                  <button
                    type="button"
                    className={`${s.btnDanger} ${s.btnSmall}`}
                    onClick={() => remove(card.id)}
                    disabled={deleting !== null}
                  >
                    {deleting === card.id ? "Eliminando…" : "Sí, eliminar"}
                  </button>
                  <button
                    type="button"
                    className={`${s.btnGhost} ${s.btnSmall}`}
                    onClick={() => setConfirming(null)}
                    disabled={deleting !== null}
                  >
                    Cancelar
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className={`${s.btnDanger} ${s.btnSmall}`}
                  onClick={() => setConfirming(card.id)}
                  disabled={deleting !== null}
                >
                  Eliminar
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default CardList;
