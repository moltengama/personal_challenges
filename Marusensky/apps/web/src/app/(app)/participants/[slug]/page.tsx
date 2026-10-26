import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { ratingOf } from "@marusensky/shared";
import { db } from "@/lib/db";
import { loadHorseDetail } from "@/lib/races/detail";
import { formatDistance, formatRaceTime, formatStartsAt, initialsOf, positionLabel, slugTone } from "@/lib/races/format";
import { requestRaceAdvance } from "@/lib/races/lifecycle";
import { isValidSlug } from "@/lib/races/rules";
import { requireSession } from "@/lib/session";
import { StatBars } from "../StatBars";
import s from "../participants.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Participante" };

const TONE_CLASS = [s.tone0, s.tone1, s.tone2, s.tone3, s.tone4, s.tone5];

export default async function ParticipantPage({ params }: { params: Promise<{ slug: string }> }) {
  await requireSession();
  const { slug } = await params;
  if (!isValidSlug(slug)) notFound();

  await requestRaceAdvance();
  const detail = await loadHorseDetail(db, slug);
  if (!detail) notFound();

  const { horse, record, recent } = detail;
  const winRate = record.runs > 0 ? Math.round((record.wins / record.runs) * 100) : 0;

  return (
    <div className={s.page}>
      <Link className={s.back} href="/participants">
        ← Todos los participantes
      </Link>

      <header className={s.hero}>
        <span className={`${s.avatar} ${s.avatarLg} ${TONE_CLASS[slugTone(horse.slug)] ?? ""}`} aria-hidden="true">
          {initialsOf(horse.name)}
        </span>
        <div className={s.heroText}>
          <h1 className={s.heroTitle}>{horse.name}</h1>
          <p className={s.blurb}>{horse.blurb}</p>
          <p className={s.record}>
            Valoración {Math.round(ratingOf(horse))} · {record.wins} {record.wins === 1 ? "victoria" : "victorias"} en{" "}
            {record.runs} {record.runs === 1 ? "carrera" : "carreras"}
            {record.runs > 0 ? ` (${winRate} %)` : ""}
          </p>
        </div>
      </header>

      <section className={s.panel} aria-labelledby="estadisticas">
        <h2 className={s.panelTitle} id="estadisticas">
          Estadísticas
        </h2>
        <StatBars horse={horse} />
      </section>

      <section className={s.panel} aria-labelledby="resultados">
        <h2 className={s.panelTitle} id="resultados">
          Resultados recientes
        </h2>
        {recent.length === 0 ? (
          <p className={s.empty}>Todavía no ha terminado ninguna carrera.</p>
        ) : (
          <div className={s.tableWrap}>
            <table className={s.table}>
              <caption className="sr-only">Últimas carreras terminadas</caption>
              <thead>
                <tr>
                  <th scope="col">Carrera</th>
                  <th scope="col">Salida</th>
                  <th scope="col">Distancia</th>
                  <th scope="col">Puesto</th>
                  <th scope="col">Tiempo</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((result) => (
                  <tr key={result.raceId}>
                    <td>
                      <Link href={`/races/${result.raceSlug}`}>{result.raceName}</Link>
                    </td>
                    <td>{formatStartsAt(result.startsAt)}</td>
                    <td>{formatDistance(result.distanceM)}</td>
                    <td className={result.won ? s.win : undefined}>
                      {result.position !== null ? `${positionLabel(result.position)} de ${result.fieldSize}` : "—"}
                      {result.won ? " · Victoria" : ""}
                    </td>
                    <td>{result.timeMs !== null ? formatRaceTime(result.timeMs) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
