import Link from "next/link";
import type { ReactNode } from "react";
import AppNav from "@/app/(auth)/_components/AppNav";
import LogoutButton from "@/app/(auth)/_components/LogoutButton";
import { BalanceBadge } from "@/components/payments/BalanceBadge";
import { requireSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  // Valida la sesión contra Redis; sin sesión válida redirige a /login.
  const session = await requireSession();

  return (
    <>
      {/* React 19 lo eleva a <head>. Los componentes cliente lo leen para x-csrf-token. */}
      <meta name="csrf-token" content={session.csrfToken} />
      <header className="site-header">
        <div className="container">
          <Link className="brand" href="/races">
            <span className="brand-mark" aria-hidden="true" />
            Marusensky
          </Link>
          <AppNav />
          <div className="user-area">
            <BalanceBadge />
            <span className="user-name">{session.username}</span>
            <LogoutButton />
          </div>
        </div>
      </header>
      <main id="contenido" className="container app-main" tabIndex={-1}>
        {children}
      </main>
    </>
  );
}
