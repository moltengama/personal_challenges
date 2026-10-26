"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { CURRENCY, MAX_BET, MIN_BET } from "@marusensky/shared";
import { apiFetch } from "@/lib/client-fetch";
import {
  errorMessage,
  formatCarrats,
  formatOdds,
  keepKeyAfter,
  nextAttempt,
  parseAmount,
  potentialPayout,
  type Attempt,
  type EntryOption,
} from "./format";
import { validateBet } from "./validation";
import s from "./payments.module.css";

export interface BetFormProps {
  raceId: string;
  entries: EntryOption[];
}

const QUICK_AMOUNTS = [10, 50, 100, 500, 1000];

export function BetForm({ raceId, entries }: BetFormProps) {
  const router = useRouter();
  const [horseId, setHorseId] = useState(entries[0]?.horseId ?? "");
  const [amountText, setAmountText] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Una clave por apuesta; solo se reutiliza si el resultado del intento anterior es incierto.
  const attempt = useRef<Attempt | null>(null);

  const selected = entries.find((entry) => entry.horseId === horseId);
  const amount = parseAmount(amountText);
  const payout = selected && amount !== null ? potentialPayout(amount, selected.oddsX100) : null;

  if (entries.length === 0) {
    return (
      <div className={s.inlineForm}>
        <p className={s.mutedText}>Esta carrera todavía no tiene participantes.</p>
      </div>
    );
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError(null);
    setNotice(null);

    const checked = validateBet({ raceId, horseId, amountText });
    if (!checked.ok) {
      setError(checked.message);
      return;
    }
    if (!entries.some((entry) => entry.horseId === checked.data.horseId)) {
      setError("Elige un participante válido.");
      return;
    }

    const { raceId: rid, horseId: hid, amount: value } = checked.data;
    const current = nextAttempt(attempt.current, `${rid}:${hid}:${value}`);
    attempt.current = current;

    setPending(true);
    let status: number | null = null;
    try {
      const res = await apiFetch("/api/bets", {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": current.key },
        body: JSON.stringify({ raceId: rid, horseId: hid, amount: value }),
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
            ? "¡Apuesta registrada!"
            : `¡Apuesta registrada! Saldo actual: ${formatCarrats(balance)} ${CURRENCY}.`,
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
    <form className={s.inlineForm} onSubmit={onSubmit} noValidate aria-busy={pending}>
      <div className={s.field}>
        <label className={s.label} htmlFor={`bet-horse-${raceId}`}>
          Participante
        </label>
        <select
          id={`bet-horse-${raceId}`}
          className={s.select}
          value={horseId}
          onChange={(event) => setHorseId(event.target.value)}
          disabled={pending}
        >
          {entries.map((entry) => (
            <option key={entry.horseId} value={entry.horseId}>
              {entry.name} — {formatOdds(entry.oddsX100)}
            </option>
          ))}
        </select>
      </div>

      <div className={s.field}>
        <label className={s.label} htmlFor={`bet-amount-${raceId}`}>
          Importe ({CURRENCY})
        </label>
        <input
          id={`bet-amount-${raceId}`}
          className={s.input}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder={`${MIN_BET} - ${MAX_BET}`}
          value={amountText}
          onChange={(event) => setAmountText(event.target.value.replace(/[^\d]/g, "").slice(0, 6))}
          disabled={pending}
          aria-describedby={`bet-hint-${raceId}`}
        />
        <p id={`bet-hint-${raceId}`} className={s.hint}>
          Mínimo {formatCarrats(MIN_BET)} y máximo {formatCarrats(MAX_BET)} {CURRENCY}.
        </p>
        <div className={s.chips}>
          {QUICK_AMOUNTS.map((quick) => (
            <button key={quick} type="button" className={s.chip} onClick={() => setAmountText(String(quick))} disabled={pending}>
              {formatCarrats(quick)}
            </button>
          ))}
        </div>
      </div>

      <div className={s.payout} aria-live="polite">
        <span>Pago potencial</span>
        <span className={s.payoutValue}>{payout === null ? "—" : `${formatCarrats(payout)} ${CURRENCY}`}</span>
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
        {pending ? "Enviando…" : "Apostar"}
      </button>
    </form>
  );
}

export default BetForm;
