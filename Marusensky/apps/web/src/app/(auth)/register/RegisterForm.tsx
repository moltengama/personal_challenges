"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { apiJson } from "@/lib/client-fetch";
import { authErrorMessage } from "../_components/messages";

interface Registered {
  username: string;
  email: string;
  mailboxPassword: string;
}

export default function RegisterForm({ mailUrl, mailDomain }: { mailUrl: string; mailDomain: string }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [registered, setRegistered] = useState<Registered | null>(null);
  const [copied, setCopied] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    const username = String(form.get("username") ?? "").trim();
    const password = String(form.get("password") ?? "");
    const confirm = String(form.get("confirm") ?? "");

    if (password !== confirm) {
      setError("Las contraseñas no coinciden.");
      return;
    }

    setPending(true);
    setError(null);
    try {
      const result = await apiJson<Registered>("/api/auth/register", {
        method: "POST",
        json: { username, password },
      });
      if (result.ok && result.data) {
        setRegistered(result.data);
      } else {
        setError(authErrorMessage(result.status, "register"));
      }
    } catch {
      setError("No se pudo conectar con el servidor. Inténtalo de nuevo.");
    } finally {
      setPending(false);
    }
  }

  async function copyPassword() {
    if (!registered) return;
    try {
      await navigator.clipboard.writeText(registered.mailboxPassword);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  if (registered) {
    return (
      <section className="card stack" aria-labelledby="titulo-listo">
        <h1 id="titulo-listo">Cuenta creada</h1>
        <p>
          Hemos creado tu buzón de Marusensky. Aquí recibirás los códigos de acceso y los avisos de tus premios.
        </p>
        <dl className="kv">
          <dt>Dirección</dt>
          <dd>
            <code className="secret-box">{registered.email}</code>
          </dd>
          <dt>Contraseña</dt>
          <dd>
            <code className="secret-box">{registered.mailboxPassword}</code>
          </dd>
        </dl>
        <p className="alert alert-info" role="status">
          Guarda esta contraseña ahora: solo se muestra esta vez y no podremos enseñártela de nuevo.
        </p>
        <div className="row">
          <button className="btn btn-secondary" type="button" onClick={copyPassword}>
            {copied ? "Copiada" : "Copiar contraseña"}
          </button>
          <a className="btn btn-ghost" href={mailUrl} target="_blank" rel="noopener noreferrer">
            Abrir el webmail
          </a>
        </div>
        <Link className="btn btn-primary" href="/login">
          Ya la he guardado, iniciar sesión
        </Link>
      </section>
    );
  }

  return (
    <section className="card stack" aria-labelledby="titulo-registro">
      <h1 id="titulo-registro">Crear cuenta</h1>
      <p className="muted">
        Tu correo será <strong>usuario@{mailDomain}</strong> y te daremos una contraseña de buzón independiente.
      </p>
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
            pattern="[A-Za-z0-9_]+"
            required
            aria-describedby="username-hint"
          />
          <span id="username-hint" className="hint">
            De 3 a 24 caracteres: letras, números y guion bajo.
          </span>
        </div>
        <div className="field">
          <label className="label" htmlFor="password">
            Contraseña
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
          {pending ? "Creando cuenta..." : "Crear cuenta"}
        </button>
      </form>
      <p className="muted">
        ¿Ya tienes cuenta? <Link href="/login">Inicia sesión</Link>
      </p>
    </section>
  );
}
