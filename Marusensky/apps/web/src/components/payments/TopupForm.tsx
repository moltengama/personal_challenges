"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CURRENCY } from "@marusensky/shared";
import { apiFetch } from "@/lib/client-fetch";
import {
  brandLabel,
  errorMessage,
  formatCarrats,
  keepKeyAfter,
  maskedCard,
  nextAttempt,
  type Attempt,
  type CardView,
} from "./format";
import { TOPUP_MAX, TOPUP_MIN, validateTopup } from "./validation";
import s from "./payments.module.css";

export interface TopupFormProps {
  cards: Pick<CardView, "id" | "brand" | "last4">[];
}

const PRESETS = [100, 500, 1000, 5000];

export function TopupForm({ cards }: TopupFormProps) {
  const router = useRouter();
  const [chosenCardId, setCardId] = useState(cards[0]?.id ?? "");
  const [amountText, setAmountText] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const attempt = useRef<Attempt | null>(null);
  // Si la tarjeta elegida desaparece de la lista (se eliminó), se vuelve a la primera.
  const cardId = cards.some((card) => card.id === chosenCardId) ? chosenCardId : (cards[0]?.id ?? "");

  if (cards.length === 0) {
    return (
      <p className={s.empty}>
        Para recargar saldo necesitas una tarjeta.{" "}
        <Link className={s.link} href="/cards">
          Registra una aquí
        </Link>
        .
      </p>
    );
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError(null);
    setNotice(null);

    const checked = validateTopup({ cardId, amountText });
    if (!checked.ok) {
      setError(checked.message);
      return;
    }

    const current = nextAttempt(attempt.current, `${checked.data.cardId}:${checked.data.amount}`);
    attempt.current = current;

    setPending(true);
    let status: number | null = null;
    try {
      const res = await apiFetch("/api/topups", {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": current.key },
        body: JSON.stringify(checked.data),
      });
      status = res.status;
      const data: unknown = await res.json().catch(() => null);
      if (res.ok) {
        const balance =
          typeof data === "object" && data !== null && "balance" in data && typeof data.balance === "number"
            ? data.balance
            : null;
        setNotice(
          balance === null
            ? "Recarga completada."
            : `Recarga completada. Saldo actual: ${formatCarrats(balance)} ${CURRENCY}.`,
        );
        setAmountText("");
        router.refresh();
      } else {
        const code = typeof data === "object" && data !== null && "error" in data ? data.error : null;
        setError(errorMessage(code));
      }
    } catch {
      setError("No se pudo conectar con el servidor. Inténtalo de nuevo.");
    } finally {
      if (!keepKeyAfter(status)) attempt.current = null;
      setPending(false);
    }
  }

  return (
    <form className={s.form} onSubmit={onSubmit} noValidate aria-busy={pending}>
      <div className={s.field}>
        <label className={s.label} htmlFor="topup-card">
          Tarjeta
        </label>
        <select
          id="topup-card"
          className={s.select}
          value={cardId}
          onChange={(event) => setCardId(event.target.value)}
          disabled={pending}
        >
          {cards.map((card) => (
            <option key={card.id} value={card.id}>
              {brandLabel(card.brand)} {maskedCard(card.last4)}
            </option>
          ))}
        </select>
      </div>

      <div className={s.field}>
        <label className={s.label} htmlFor="topup-amount">
          Importe ({CURRENCY})
        </label>
        <input
          id="topup-amount"
          className={s.input}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder={`${TOPUP_MIN} - ${formatCarrats(TOPUP_MAX)}`}
          value={amountText}
          onChange={(event) => setAmountText(event.target.value.replace(/[^\d]/g, "").slice(0, 6))}
          disabled={pending}
        />
        <div className={s.chips}>
          {PRESETS.map((preset) => (
            <button key={preset} type="button" className={s.chip} onClick={() => setAmountText(String(preset))} disabled={pending}>
              {formatCarrats(preset)}
            </button>
          ))}
        </div>
      </div>

      {error ? (
        <p className={s.alert} role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className={s.notice} role="status">
          {notice}
        </p>
      ) : null}

      <button type="submit" className={s.btn} disabled={pending}>
        {pending ? "Procesando…" : "Recargar saldo"}
      </button>
    </form>
  );
}

export default TopupForm;
