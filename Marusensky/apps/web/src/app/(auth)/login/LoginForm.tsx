"use client";

import Link from "next/link";
import { OTP_LENGTH } from "@marusensky/shared";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { apiJson } from "@/lib/client-fetch";
import { authErrorMessage } from "../_components/messages";

type Step = "credentials" | "otp";

export default function LoginForm({ mailUrl }: { mailUrl: string }) {
  const [step, setStep] = useState<Step>("credentials");
  const [challengeId, setChallengeId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (step === "otp") codeRef.current?.focus();
  }, [step]);

  async function submitCredentials(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    const username = String(form.get("username") ?? "").trim();
    const password = String(form.get("password") ?? "");

    setPending(true);
    setError(null);
    try {
      const result = await apiJson<{ challengeId?: string }>("/api/auth/login", {
        method: "POST",
        json: { username, password },
      });
      if (result.ok && typeof result.data?.challengeId === "string") {
        setChallengeId(result.data.challengeId);
        setStep("otp");
      } else {
        setError(authErrorMessage(result.status, "login"));
      }
    } catch {
      setError("No se pudo conectar con el servidor. Inténtalo de nuevo.");
    } finally {
      setPending(false);
    }
  }

  async function submitCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const code = String(new FormData(event.currentTarget).get("code") ?? "").trim();

    setPending(true);
    setError(null);
    try {
      const result = await apiJson("/api/auth/otp", { method: "POST", json: { challengeId, code } });
      if (result.ok) {
        // Carga completa: el layout autenticado debe pintar el token CSRF de la sesión nueva.
        window.location.assign("/races");
        return;
      }
      setError(authErrorMessage(result.status, "otp"));
    } catch {
      setError("No se pudo conectar con el servidor. Inténtalo de nuevo.");
    }
    setPending(false);
  }

  function restart() {
    setStep("credentials");
    setChallengeId("");
    setError(null);
  }

  if (step === "otp") {
    return (
      <section className="card stack" aria-labelledby="titulo-codigo">
        <h1 id="titulo-codigo">Introduce tu código</h1>
        <p>
          Te hemos enviado un código de {OTP_LENGTH} dígitos a tu buzón de Marusensky. Ábrelo en el{" "}
          <a href={mailUrl} target="_blank" rel="noopener noreferrer">
            webmail
          </a>{" "}
          (se abre en otra pestaña). Caduca en 5 minutos.
        </p>
        <form className="form" onSubmit={submitCode} noValidate>
          <div className="field">
            <label className="label" htmlFor="code">
              Código de {OTP_LENGTH} dígitos
            </label>
            <input
              ref={codeRef}
              id="code"
              name="code"
              className="input otp-input"
              type="text"
              inputMode="numeric"
              pattern={`[0-9]{${OTP_LENGTH}}`}
              maxLength={OTP_LENGTH}
              autoComplete="one-time-code"
              required
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "login-error" : undefined}
              onChange={(event) => {
                event.currentTarget.value = event.currentTarget.value.replace(/\D/g, "").slice(0, OTP_LENGTH);
              }}
            />
          </div>
          <div aria-live="polite">
            {error && (
              <p id="login-error" className="alert alert-error" role="alert">
                {error}
              </p>
            )}
          </div>
          <button className="btn btn-primary" type="submit" disabled={pending}>
            {pending ? "Comprobando..." : "Entrar"}
          </button>
          <button className="btn btn-ghost" type="button" onClick={restart} disabled={pending}>
            Volver a empezar
          </button>
        </form>
      </section>
    );
  }

  return (
    <section className="card stack" aria-labelledby="titulo-login">
      <h1 id="titulo-login">Iniciar sesión</h1>
      <form className="form" onSubmit={submitCredentials}>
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
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "login-error" : undefined}
          />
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
            autoComplete="current-password"
            maxLength={128}
            required
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "login-error" : undefined}
          />
        </div>
        <div aria-live="polite">
          {error && (
            <p id="login-error" className="alert alert-error" role="alert">
              {error}
            </p>
          )}
        </div>
        <button className="btn btn-primary" type="submit" disabled={pending}>
          {pending ? "Comprobando..." : "Continuar"}
        </button>
      </form>
      <p className="muted">
        <Link href="/reset">He olvidado mi contraseña</Link>
        {" · "}
        <Link href="/register">Crear cuenta</Link>
      </p>
    </section>
  );
}
