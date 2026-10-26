import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Marusensky", template: "%s · Marusensky" },
  description: "Casa de apuestas de carreras de Umamusume. Apuesta carrats, sigue las carreras y cobra tus premios.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fff7fb" },
    { media: "(prefers-color-scheme: dark)", color: "#16101f" },
  ],
};

// Todas las páginas dependen del nonce por petición, así que se renderizan bajo demanda.
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: ReactNode }) {
  // El middleware fija en la petición la CSP y el nonce (cabecera x-nonce). Next lee esa CSP
  // para añadir el nonce a sus propios scripts; leer las cabeceras garantiza el render
  // dinámico. No hay scripts en línea propios: si se añade alguno, debe llevar este nonce.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  void nonce;

  return (
    <html lang="es">
      <body>
        <a className="skip-link" href="#contenido">
          Saltar al contenido
        </a>
        {children}
      </body>
    </html>
  );
}
