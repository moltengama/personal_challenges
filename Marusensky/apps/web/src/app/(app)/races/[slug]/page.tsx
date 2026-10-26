import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { ratingOf } from "@marusensky/shared";
import { BetForm } from "@/components/payments/BetForm";
import { db } from "@/lib/db";
import { loadRaceDetail } from "@/lib/races/detail";
import {
  formatDistance,
  formatMargin,
  formatOdds,
  formatRaceTime,
  formatStartsAt,
  positionLabel,
  statusLabel,
  styleLabel,
  surfaceLabel,
} from "@/lib/races/format";
import { requestRaceAdvance } from "@/lib/races/lifecycle";
import { CLOSED_TO_FINISHED_MS, isValidSlug } from "@/lib/races/rules";
import type { RaceStatus } from "@/lib/races/types";
import { requireSession } from "@/lib/session";
import { Countdown } from "../Countdown";
import s from "../races.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Carrera" };

const BADGE_CLASS: Record<RaceStatus, string> = {
  open: s.badgeOpen ?? "",
  closed: s.badgeClosed ?? "",
  finished: s.badgeFinished ?? "",
};

const STEP_CLASS = [s.step1 ?? "", s.step2 ?? "", s.step3 ?? ""];

export default async function RacePage({ params }: { params: Promise<{ slug: string }> }) {
  await requireSession();
  const { slug } = await params;
  if (!isValidSlug(slug)) notFound();

  await requestRaceAdvance();
  const detail = await loadRaceDetail(db, slug);
  if (!detail) notFound();

  const { race, entries, result } = detail;
  const now = new Date();
  const nowIso = now.toISOString();
  const startsAtMs = Date.parse(race.startsAt);
  const resultAtIso = new Date(startsAtMs + CLOSED_TO_FINISHED_MS).toISOString();
  const canBet = race.status === "open" && startsAtMs > now.getTime();
  const oddsByHorse = new Map(entries.map((entry) => [entry.horseId, entry.oddsX100]));
  const winnerEntry = race.winnerHorseId ? entries.find((entry) => entry.horseId === race.winnerHorseId) : undefined;
  const podium = result ? result.rows.slice(0, 3) : [];

  return (
    <div className={s.page}>
      <Link className={s.back} href="/races">
        ← Todas las carreras
      </Link>

      <header className={s.hero}>
        <div className={s.heroMeta}>
          <span className={`${s.badge} ${BADGE_CLASS[race.status]}`}>{statusLabel(race.status)}</span>
          <ul className={s.meta}>
            <li className={s.chip}>{race.venue}</li>
            <li className={s.chip}>{formatDistance(race.distanceM)}</li>
            <li className={s.chip}>{surfaceLabel(race.surface)}</li>
          </ul>
        </div>
        <h1 className={s.heroTitle}>{race.name}</h1>
        <p className={s.when}>Salida: {formatStartsAt(race.startsAt)}</p>
        {race.status === "open" && (
          <Countdown
            className={s.countdown}
            targetIso={race.startsAt}
            serverNowIso={nowIso}
            prefix="Las apuestas se cierran en"
            doneText="Cerrando apuestas…"
          />
        )}
        {race.status === "closed" && (
          <Countdown
            className={s.countdown}
            targetIso={resultAtIso}
            serverNowIso={nowIso}
            prefix="Resultado en"
            doneText="Calculando resultado…"
          />
        )}
      </header>

      {race.status === "open" && (
        <section className={s.panel} aria-labelledby="apostar">
          <h2 className={s.sectionTitle} id="apostar">
            Apostar
          </h2>
          {canBet ? (
            <BetForm
              raceId={race.id}
              entries={entries.map((entry) => ({
                horseId: entry.horseId,
                name: entry.horse.name,
                oddsX100: entry.oddsX100,
              }))}
            />
          ) : (
            <p className={s.notice}>Las apuestas de esta carrera se están cerrando.</p>
          )}
        </section>
      )}

      {race.status === "closed" && (
        <p className={s.notice} role="status">
          La carrera está en marcha. Las apuestas están cerradas y el resultado se publicará en unos segundos.
        </p>
      )}

      {race.status === "finished" && (
        <section className={s.panel} aria-labelledby="resultado">
          <h2 className={s.sectionTitle} id="resultado">
            Resultado
          </h2>
          {result ? (
            <>
              <ul className={s.notes}>
                {result.photoFinish && <li className={s.note}>Foto de meta</li>}
                {result.upset && <li className={s.note}>Sorpresa: ganó una no favorita</li>}
                {result.leadChanges > 0 && (
                  <li className={s.note}>
                    {result.leadChanges} {result.leadChanges === 1 ? "cambio" : "cambios"} de líder
                  </li>
                )}
              </ul>

              <ol className={s.podium}>
                {podium.map((row, index) => (
                  <li className={`${s.step} ${STEP_CLASS[index] ?? ""}`} key={row.horseId}>
                    <span className={s.stepPlace}>{positionLabel(row.position)}</span>
                    <span className={s.stepName}>{row.name}</span>
                    <span className={s.stepTime}>{formatRaceTime(row.timeMs)}</span>
                  </li>
                ))}
              </ol>

              <div className={s.tableWrap}>
                <table className={s.table}>
                  <caption className="sr-only">Clasificación final</caption>
                  <thead>
                    <tr>
                      <th scope="col">Pos.</th>
                      <th scope="col">Participante</th>
                      <th scope="col" className={s.num}>
                        Tiempo
                      </th>
                      <th scope="col" className={s.num}>
                        Diferencia
                      </th>
                      <th scope="col" className={s.num}>
                        km/h
                      </th>
                      <th scope="col">Estilo</th>
                      <th scope="col" className={s.num}>
                        Cuota
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.map((row) => (
                      <tr className={row.position === 1 ? s.winnerRow : undefined} key={row.horseId}>
                        <td>{positionLabel(row.position)}</td>
                        <td>
                          <Link className={s.horseLink} href={`/participants/${row.slug}`}>
                            {row.name}
                          </Link>
                        </td>
                        <td className={s.num}>{formatRaceTime(row.timeMs)}</td>
                        <td className={s.num}>{formatMargin(row.marginMs)}</td>
                        <td className={s.num}>{row.avgSpeedKmh.toFixed(1)}</td>
                        <td>{styleLabel(row.style)}</td>
                        <td className={s.num}>{formatOdds(oddsByHorse.get(row.horseId) ?? 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <p className={s.winner}>
              {winnerEntry ? `Ganó ${winnerEntry.horse.name}.` : "La carrera ha terminado."}
            </p>
          )}
        </section>
      )}

      {race.status !== "finished" && (
        <section className={s.panel} aria-labelledby="participantes">
          <h2 className={s.sectionTitle} id="participantes">
            Participantes y cuotas
          </h2>
          <div className={s.tableWrap}>
            <table className={s.table}>
              <caption className="sr-only">Participantes ordenados por cuota</caption>
              <thead>
                <tr>
                  <th scope="col">Participante</th>
                  <th scope="col" className={s.num}>
                    Valoración
                  </th>
                  <th scope="col" className={s.num}>
                    Cuota
                  </th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr key={entry.horseId}>
                    <td>
                      <Link className={s.horseLink} href={`/participants/${entry.horse.slug}`}>
                        {entry.horse.name}
                      </Link>
                    </td>
                    <td className={s.num}>{Math.round(ratingOf(entry.horse, race.distanceM))}</td>
                    <td className={s.num}>
                      <span className={s.odds}>{formatOdds(entry.oddsX100)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
