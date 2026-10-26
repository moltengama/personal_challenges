"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/races", label: "Carreras" },
  { href: "/participants", label: "Participantes" },
  { href: "/bets", label: "Apuestas" },
  { href: "/cards", label: "Tarjetas" },
  { href: "/wallet", label: "Cartera" },
] as const;

export default function AppNav() {
  const pathname = usePathname();

  return (
    <nav aria-label="Principal">
      <ul className="nav">
        {LINKS.map((link) => {
          const current = pathname === link.href || pathname.startsWith(`${link.href}/`);
          return (
            <li key={link.href}>
              <Link href={link.href} aria-current={current ? "page" : undefined}>
                {link.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
