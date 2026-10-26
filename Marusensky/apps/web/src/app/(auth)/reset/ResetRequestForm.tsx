"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { apiJson } from "@/lib/client-fetch";
import { authErrorMessage } from "../_components/messages";

export default function ResetRequestForm({ mailUrl }: { mailUrl: string }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const username = String(new FormData(event.currentTarget).get("username") ?? "").trim();

    setPending(true);
    setError(null);
    try {
      const result = await apiJson("/api/auth/reset/request", { method: "POST", json: { username } });
      if (result.status === 202) {
        setDone(true);
      } else {
        setError(authErrorMessage(result.status, "reset-request"));
      }
    } catch {
      setError("No se pudo conectar con el servidor. Inténtalo de nuevo.");
    } finally {
      setPending(false);
    }
  }

  if (done) {
    return (
      <section className="card stack" aria-labelledby="titulo-enviado">
        <h1 id="titulo-enviado">Revisa tu buzón</h1>
        <p role="status">
          Si la cuenta existe, hemos enviado un enlace de recuperación a su buzón de Marusensky. El enlace caduca en 15
          minutos y solo puede usarse una vez.
        </p>
        <a className="btn btn-secondary" href={mailUrl} target="_blank" rel="noopener noreferrer">
          Abrir el webmail
        </a>
        <Link className="btn btn-ghost" href="/login">
          Volver a iniciar sesión
        </Link>
      </section>
    );
  }

  return (
    <section className="card stack" aria-labelledby="titulo-reset">
      <h1 id="titulo-reset">Recuperar contraseña</h1>
      <p className="muted">Indica tu usuario y enviaremos un enlace de recuperación a tu buzón de Marusensky.</p>
      <form className="form" onSubmit={onSubmit}>
        <div className="field">
          <label className="label" htmlFor="username">
            Usuario
          </label>
          <input
            id="username"
            name="username"
            className="input"
            type="text"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            minLength={3}
            maxLength={24}
            required
          />
        </div>
        <div aria-live="polite">
          {error && (
            <p className="alert alert-error" role="alert">
              {error}
            </p>
          )}
        </div>
        <button className="btn btn-primary" type="submit" disabled={pending}>
          {pending ? "Enviando..." : "Enviar enlace"}
        </button>
      </form>
      <p className="muted">
        <Link href="/login">Volver a iniciar sesión</Link>
      </p>
    </section>
  );
}
