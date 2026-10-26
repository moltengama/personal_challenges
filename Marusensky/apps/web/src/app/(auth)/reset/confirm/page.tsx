import type { Metadata } from "next";
import Link from "next/link";
import ResetConfirmForm from "./ResetConfirmForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Nueva contraseña",
  // El token viaja en la URL: no debe filtrarse por la cabecera Referer.
  referrer: "no-referrer",
};

const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

export default async function ResetConfirmPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const { token } = await searchParams;

  if (typeof token !== "string" || !TOKEN_FORMAT.test(token)) {
    return (
      <section className="card stack" aria-labelledby="titulo-enlace">
        <h1 id="titulo-enlace">Enlace no válido</h1>
        <p className="alert alert-error" role="alert">
          El enlace de recuperación no es válido o está incompleto.
        </p>
        <Link className="btn btn-primary" href="/reset">
          Solicitar un enlace nuevo
        </Link>
      </section>
    );
  }

  return <ResetConfirmForm token={token} />;
}
