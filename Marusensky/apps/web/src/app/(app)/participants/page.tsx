import Link from "next/link";
import type { Metadata } from "next";
import { db } from "@/lib/db";
import { initialsOf, slugTone } from "@/lib/races/format";
import { requestRaceAdvance } from "@/lib/races/lifecycle";
import { listHorseRecords, listHorses } from "@/lib/races/repo";
import { requireSession } from "@/lib/session";
import { StatBars } from "./StatBars";
import s from "./participants.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Participantes" };

const TONE_CLASS = [s.tone0, s.tone1, s.tone2, s.tone3, s.tone4, s.tone5];

export default async function ParticipantsPage() {
  await requireSession();
  // Garantiza que el roster esté sembrado aunque aún no se haya visitado ninguna carrera.
  await requestRaceAdvance();
  const [horses, records] = await Promise.all([listHorses(db), listHorseRecords(db)]);

  return (
    <div className={s.page}>
      <header className={s.header}>
        <h1 className={s.title}>Participantes</h1>
        <p className={s.lead}>Conoce las estadísticas de cada corredora antes de decidir tu apuesta.</p>
      </header>

      {horses.length === 0 ? (
        <p className={s.empty}>Todavía no hay participantes registradas.</p>
      ) : (
        <ul className={s.grid}>
          {horses.map((horse) => {
            const record = records.get(horse.id) ?? { runs: 0, wins: 0 };
            return (
              <li key={horse.id}>
                <Link className={s.card} href={`/participants/${horse.slug}`}>
                  <div className={s.identity}>
                    <span className={`${s.avatar} ${TONE_CLASS[slugTone(horse.slug)] ?? ""}`} aria-hidden="true">
                      {initialsOf(horse.name)}
                    </span>
                    <div>
                      <h2 className={s.name}>{horse.name}</h2>
                      <p className={s.record}>
                        {record.wins} {record.wins === 1 ? "victoria" : "victorias"} en {record.runs}{" "}
                        {record.runs === 1 ? "carrera" : "carreras"}
                      </p>
                    </div>
                  </div>
                  <StatBars horse={horse} />
                  <p className={s.blurb}>{horse.blurb}</p>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
