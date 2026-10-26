import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ["@marusensky/shared"],
  outputFileTracingRoot: path.join(here, "../../"),
  // La aplicación no usa next/image: se desactiva el optimizador (/_next/image) y con él la dependencia
  // nativa `sharp`, que así no hace falta en la imagen de producción.
  images: { unoptimized: true },
  // Fuera de la imagen de ejecución: TypeScript (solo se usa al compilar) y sharp/libvips.
  outputFileTracingExcludes: {
    "*": [
      "node_modules/typescript/**",
      "node_modules/@img/**",
      "node_modules/sharp/**",
    ],
  },
  async headers() {
    // La CSP con nonce se aplica en src/middleware.ts; aquí van las cabeceras estáticas.
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
