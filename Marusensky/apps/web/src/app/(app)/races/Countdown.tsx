"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { formatCountdown } from "@/lib/races/format";

interface CountdownProps {
  /** Instante objetivo (ISO 8601 UTC). */
  targetIso: string;
  /** Hora del servidor al renderizar: evita desfases entre servidor y navegador. */
  serverNowIso: string;
  /** Texto previo a la cuenta atrás, p. ej. "Sale en". */
  prefix: string;
  /** Texto cuando llega a cero y se espera el cambio de estado. */
  doneText: string;
  className?: string;
}

function secondsLeft(targetMs: number, nowMs: number): number {
  return Math.max(0, Math.ceil((targetMs - nowMs) / 1000));
}

/**
 * Cuenta atrás. El primer render usa la hora del servidor (coincide con el HTML inicial) y
 * después avanza con el reloj del navegador. Al llegar a cero pide al servidor que refresque
 * la página, que es quien hace avanzar el estado de la carrera.
 */
export function Countdown({ targetIso, serverNowIso, prefix, doneText, className }: CountdownProps) {
  const router = useRouter();
  const targetMs = Date.parse(targetIso);
  const serverNowMs = Date.parse(serverNowIso);
  const [seconds, setSeconds] = useState(() => secondsLeft(targetMs, serverNowMs));

  useEffect(() => {
    const offset = Date.now() - serverNowMs;
    let zeroTicks = 0;
    const tick = () => {
      const left = secondsLeft(targetMs, Date.now() - offset);
      setSeconds(left);
      if (left > 0) {
        zeroTicks = 0;
        return;
      }
      zeroTicks++;
      // Primer intento inmediato y reintentos cada 4 s (máximo ~2 minutos).
      if ((zeroTicks === 1 || zeroTicks % 4 === 0) && zeroTicks <= 120) router.refresh();
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [targetMs, serverNowMs, router]);

  return (
    <time className={className} dateTime={targetIso}>
      {seconds > 0 ? `${prefix} ${formatCountdown(seconds)}` : doneText}
    </time>
  );
}
