"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { apiJson } from "@/lib/client-fetch";
import { authErrorMessage } from "../../_components/messages";

export default function ResetConfirmForm({ token }: { token: string }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);

  // El token ya está en memoria: se quita de la URL para que no quede en el historial.
  useEffect(() => {
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") ?? "");
    const confirm = String(form.get("confirm") ?? "");

    if (password !== confirm) {
      setError("Las contraseñas no coinciden.");
      return;
    }

    setPending(true);
    setError(null);
    try {
      const result = await apiJson("/api/auth/reset/confirm", { method: "POST", json: { token, password } });
      if (result.ok) {
        setDone(true);
      } else {
        setError(authErrorMessage(result.status, "reset-confirm"));
      }
    } catch {
      setError("No se pudo conectar con el servidor. Inténtalo de nuevo.");
    } finally {
      setPending(false);
    }
  }

  if (done) {
    return (
      <section className="card stack" aria-labelledby="titulo-hecho">
        <h1 id="titulo-hecho">Contraseña actualizada</h1>
        <p role="status">
          Tu contraseña ha cambiado y se han cerrado todas tus sesiones abiertas. Ya puedes iniciar sesión con la nueva.
        </p>
        <Link className="btn btn-primary" href="/login">
          Iniciar sesión
        </Link>
      </section>
    );
  }

  return (
    <section className="card stack" aria-labelledby="titulo-nueva">
      <h1 id="titulo-nueva">Nueva contraseña</h1>
      <form className="form" onSubmit={onSubmit}>
        <div className="field">
          <label className="label" htmlFor="password">
            Nueva contraseña
          </label>
          <input
            id="password"
            name="password"
            className="input"
            type="password"
            autoComplete="new-password"
            minLength={12}
            maxLength={128}
            required
            aria-describedby="password-hint"
          />
          <span id="password-hint" className="hint">
            Mínimo 12 caracteres.
          </span>
        </div>
        <div className="field">
          <label className="label" htmlFor="confirm">
            Repite la contraseña
          </label>
          <input
            id="confirm"
            name="confirm"
            className="input"
            type="password"
            autoComplete="new-password"
            minLength={12}
            maxLength={128}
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
          {pending ? "Guardando..." : "Cambiar contraseña"}
        </button>
      </form>
    </section>
  );
}
