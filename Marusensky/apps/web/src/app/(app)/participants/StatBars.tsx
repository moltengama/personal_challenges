import { STAT_LABELS } from "@/lib/races/format";
import type { Horse } from "@/lib/races/types";
import s from "./participants.module.css";

const FILL_CLASS = {
  speed: s.fillSpeed,
  stamina: s.fillStamina,
  power: s.fillPower,
  guts: s.fillGuts,
  wisdom: s.fillWisdom,
} as const;

/** Barras de estadísticas en SVG: el ancho va como atributo, sin estilos en línea (compatible con CSP). */
export function StatBars({ horse }: { horse: Pick<Horse, "speed" | "stamina" | "power" | "guts" | "wisdom"> }) {
  return (
    <dl className={s.stats}>
      {STAT_LABELS.map(({ key, label }) => {
        const value = Math.min(100, Math.max(0, Math.round(horse[key])));
        return (
          <div className={s.stat} key={key}>
            <dt className={s.statLabel}>{label}</dt>
            <dd className={s.statBar}>
              <svg
                className={s.bar}
                viewBox="0 0 100 6"
                preserveAspectRatio="none"
                role="img"
                aria-label={`${label}: ${value} de 100`}
              >
                <rect className={s.barTrack} x="0" y="0" width="100" height="6" />
                <rect className={FILL_CLASS[key]} x="0" y="0" width={value} height="6" />
              </svg>
            </dd>
            <dd className={s.statValue}>{value}</dd>
          </div>
        );
      })}
    </dl>
  );
}
