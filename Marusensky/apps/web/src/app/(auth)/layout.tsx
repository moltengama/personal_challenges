import Link from "next/link";
import type { ReactNode } from "react";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main id="contenido" className="auth-shell" tabIndex={-1}>
      <div className="auth-card">
        <Link className="brand" href="/">
          <span className="brand-mark" aria-hidden="true" />
          Marusensky
        </Link>
        {children}
      </div>
    </main>
  );
}
