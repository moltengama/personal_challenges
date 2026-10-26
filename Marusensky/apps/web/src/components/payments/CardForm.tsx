"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/client-fetch";
import { errorMessage, formatPanInput } from "./format";
import { validateCard } from "./validation";
import s from "./payments.module.css";

/**
 * Alta de tarjeta. El número solo vive en el campo y en el cuerpo de la petición:
 * no se guarda en URL, almacenamiento del navegador ni registros, y se borra al enviar.
 * Los campos no llevan atributo `name` para que un envío nativo (sin JS) no serialice nada.
 */
export function CardForm() {
  const router = useRouter();
  const [holder, setHolder] = useState("");
  const [number, setNumber] = useState("");
  const [month, setMonth] = useState("");
  const [year, setYear] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError(null);
    setNotice(null);

    const checked = validateCard({ holder, number, month, year });
    if (!checked.ok) {
      setError(checked.message);
      return;
    }

    setPending(true);
    try {
      const res = await apiFetch("/api/cards", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(checked.data),
      });
      if (res.ok) {
        setNotice("Tarjeta registrada correctamente.");
        setHolder("");
        setMonth("");
        setYear("");
        router.refresh();
      } else {
        const data: unknown = await res.json().catch(() => null);
        const code = typeof data === "object" && data !== null && "error" in data ? data.error : null;
        setError(errorMessage(code));
      }
    } catch {
      setError("No se pudo conectar con el servidor. Inténtalo de nuevo.");
    } finally {
      // El número se descarta siempre tras el envío, haya ido bien o mal.
      setNumber("");
      setPending(false);
    }
  }

  return (
    <form className={s.form} method="post" onSubmit={onSubmit} noValidate autoComplete="on" aria-busy={pending}>
      <div className={s.field}>
        <label className={s.label} htmlFor="card-holder">
          Titular
        </label>
        <input
          id="card-holder"
          className={s.input}
          type="text"
          autoComplete="cc-name"
          maxLength={60}
          value={holder}
          onChange={(event) => setHolder(event.target.value)}
          disabled={pending}
        />
      </div>

      <div className={s.field}>
        <label className={s.label} htmlFor="card-number">
          Número de tarjeta
        </label>
        <input
          id="card-number"
          className={s.input}
          type="text"
          inputMode="numeric"
          autoComplete="cc-number"
          autoCorrect="off"
          spellCheck={false}
          maxLength={23}
          placeholder="4242 4242 4242 4242"
          value={number}
          onChange={(event) => setNumber(formatPanInput(event.target.value))}
          disabled={pending}
        />
        <p className={s.hint}>Entorno de pruebas: vale cualquier número con Luhn válido. Los que terminan en 0002 se rechazan al recargar.</p>
      </div>

      <div className={s.row}>
        <div className={s.field}>
          <label className={s.label} htmlFor="card-month">
            Mes
          </label>
          <input
            id="card-month"
            className={s.input}
            type="text"
            inputMode="numeric"
            autoComplete="cc-exp-month"
            maxLength={2}
            placeholder="MM"
            value={month}
            onChange={(event) => setMonth(event.target.value.replace(/\D/g, ""))}
            disabled={pending}
          />
        </div>
        <div className={s.field}>
          <label className={s.label} htmlFor="card-year">
            Año
          </label>
          <input
            id="card-year"
            className={s.input}
            type="text"
            inputMode="numeric"
            autoComplete="cc-exp-year"
            maxLength={4}
            placeholder="AAAA"
            value={year}
            onChange={(event) => setYear(event.target.value.replace(/\D/g, ""))}
            disabled={pending}
          />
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
        {pending ? "Guardando…" : "Registrar tarjeta"}
      </button>
    </form>
  );
}

export default CardForm;
