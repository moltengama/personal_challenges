import Link from "next/link";
import { CURRENCY } from "@marusensky/shared";
import { getOptionalSession } from "@/lib/session";

export const dynamic = "force-dynamic";

const FEATURES = [
  {
    mark: "1",
    title: "Carreras en directo",
    text: "Consulta el cartel, las distancias, el tipo de pista y el estado de cada carrera antes de apostar.",
  },
  {
    mark: "2",
    title: "Participantes con ficha",
    text: "Velocidad, resistencia, potencia, agallas e inteligencia de cada Uma para elegir con criterio.",
  },
  {
    mark: "3",
    title: "Cartera de carrats",
    text: "Recarga con tarjeta de prueba, apuesta con cuotas fijas y revisa tu historial de movimientos.",
  },
];

export default async function HomePage() {
  const session = await getOptionalSession();

  return (
    <>
      <header className="site-header">
        <div className="container">
          <Link className="brand" href="/">
            <span className="brand-mark" aria-hidden="true" />
            Marusensky
          </Link>
          <nav aria-label="Acceso">
            <ul className="nav">
              {session ? (
                <li>
                  <Link href="/races">Ir a las carreras</Link>
                </li>
              ) : (
                <>
                  <li>
                    <Link href="/login">Iniciar sesión</Link>
                  </li>
                  <li>
                    <Link href="/register">Crear cuenta</Link>
                  </li>
                </>
              )}
            </ul>
          </nav>
        </div>
      </header>

      <main id="contenido" className="container" tabIndex={-1}>
        <section className="hero" aria-labelledby="titulo-principal">
          <h1 id="titulo-principal">La casa de apuestas de las carreras de Umamusume</h1>
          <p>
            Elige a tu favorita, apuesta {CURRENCY} y sigue la carrera hasta la meta. Cuotas claras, cartera propia y
            un buzón privado donde recibes tus códigos de acceso.
          </p>
          <div className="hero-actions">
            {session ? (
              <Link className="btn btn-primary btn-lg" href="/races">
                Ver carreras
              </Link>
            ) : (
              <>
                <Link className="btn btn-primary btn-lg" href="/register">
                  Crear mi cuenta
                </Link>
                <Link className="btn btn-ghost btn-lg" href="/login">
                  Ya tengo cuenta
                </Link>
              </>
            )}
          </div>
          <div className="track-strip" aria-hidden="true" />
        </section>

        <section aria-labelledby="titulo-novedades" className="stack">
          <h2 id="titulo-novedades">Todo lo que necesitas para apostar</h2>
          <div className="grid-3">
            {FEATURES.map((feature) => (
              <article className="card" key={feature.title}>
                <span className="feature-icon" aria-hidden="true">
                  {feature.mark}
                </span>
                <h3>{feature.title}</h3>
                <p className="muted">{feature.text}</p>
              </article>
            ))}
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <p>
          Los {CURRENCY} son una moneda ficticia: no tienen valor real. Proyecto de ambientación basado en Umamusume.
        </p>
      </footer>
    </>
  );
}
