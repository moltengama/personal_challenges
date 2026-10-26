import Link from "next/link";
import type { Metadata } from "next";
import { db } from "@/lib/db";
import {
  formatDistance,
  formatOdds,
  formatStartsAt,
  statusLabel,
  surfaceLabel,
} from "@/lib/races/format";
import { requestRaceAdvance } from "@/lib/races/lifecycle";
import { listRaces } from "@/lib/races/repo";
import { CLOSED_TO_FINISHED_MS } from "@/lib/races/rules";
import type { RaceStatus, RaceWithFavorites } from "@/lib/races/types";
import { requireSession } from "@/lib/session";
import { Countdown } from "./Countdown";
import s from "./races.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Carreras" };

const BADGE_CLASS: Record<RaceStatus, string> = {
  open: s.badgeOpen ?? "",
  closed: s.badgeClosed ?? "",
  finished: s.badgeFinished ?? "",
};

function RaceCard({ race, nowIso }: { race: RaceWithFavorites; nowIso: string }) {
  const resultAtIso = new Date(Date.parse(race.startsAt) + CLOSED_TO_FINISHED_MS).toISOString();
  return (
    <li>
      <Link className={s.card} href={`/races/${race.slug}`}>
        <div className={s.cardHead}>
          <h3 className={s.cardTitle}>{race.name}</h3>
          <span className={`${s.badge} ${BADGE_CLASS[race.status]}`}>{statusLabel(race.status)}</span>
        </div>

        <ul className={s.meta}>
          <li className={s.chip}>{race.venue}</li>
          <li className={s.chip}>{formatDistance(race.distanceM)}</li>
          <li className={s.chip}>{surfaceLabel(race.surface)}</li>
        </ul>

        {race.status === "open" && (
          <Countdown
            className={s.countdown}
            targetIso={race.startsAt}
            serverNowIso={nowIso}
            prefix="Sale en"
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
        <p className={s.when}>{formatStartsAt(race.startsAt)}</p>

        {race.status === "finished" && race.winnerName && <p className={s.winner}>Ganó {race.winnerName}</p>}

        {race.favorites.length > 0 && (
          <>
            <h4 className={s.favoritesTitle}>Favoritos</h4>
            <ol className={s.favorites}>
              {race.favorites.map((favorite, index) => (
                <li className={s.favorite} key={favorite.horseId}>
                  <span className={s.rank}>{index + 1}</span>
                  <span className={s.favoriteName}>{favorite.name}</span>
                  <span className={s.odds}>{formatOdds(favorite.oddsX100)}</span>
                </li>
              ))}
            </ol>
          </>
        )}
      </Link>
    </li>
  );
}

function RaceGrid({ races, nowIso }: { races: RaceWithFavorites[]; nowIso: string }) {
  return (
    <ul className={s.grid}>
      {races.map((race) => (
        <RaceCard key={race.id} race={race} nowIso={nowIso} />
      ))}
    </ul>
  );
}

export default async function RacesPage() {
  await requireSession();
  await requestRaceAdvance();
  const { upcoming, recent } = await listRaces(db);
  const nowIso = new Date().toISOString();

  return (
    <div className={s.page}>
      <header className={s.header}>
        <h1 className={s.title}>Carreras</h1>
        <p className={s.lead}>Elige una carrera abierta y apuesta tus carrats antes de que suene la campana.</p>
      </header>

      <section aria-labelledby="proximas">
        <h2 className={s.sectionTitle} id="proximas">
          Próximas y en curso
        </h2>
        {upcoming.length > 0 ? (
          <RaceGrid races={upcoming} nowIso={nowIso} />
        ) : (
          <p className={s.empty}>No hay carreras programadas todavía. Vuelve en unos instantes.</p>
        )}
      </section>

      {recent.length > 0 && (
        <section aria-labelledby="recientes">
          <h2 className={s.sectionTitle} id="recientes">
            Resultados recientes
          </h2>
          <RaceGrid races={recent} nowIso={nowIso} />
        </section>
      )}
    </div>
  );
}
