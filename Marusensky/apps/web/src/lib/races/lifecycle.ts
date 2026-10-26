// Ciclo de vida de las carreras: open -> closed -> finished, con liquidación de apuestas.
// advanceRaces() es idempotente y segura con varias instancias: bloqueo en Redis + guardas SQL.
import { randomUUID } from "node:crypto";
import { simulateRace } from "@marusensky/shared";
import { db } from "@/lib/db";
import { deliverCtfFlagIfWon } from "@/lib/ctf/flag";
import { ensureCtfVictimSeeded } from "@/lib/ctf/npc";
import { settleRace } from "@/lib/payments-client";
import { redis } from "@/lib/redis";
import { planRaceSteps } from "./rules";
import { seedRacesIfEmpty } from "./seed";
import { topUpSchedule } from "./schedule";
import { fetchDueRaces, fetchRaceToSettle, markClosed, markFinished } from "./seed-store";

const LOCK_KEY = "lock:races:advance";
const LOCK_TTL_MS = 30_000;
/** Evita ejecutar el avance en cada petición cuando hay mucho tráfico. */
const MIN_INTERVAL_MS = 2_000;
/**
 * Presupuesto de reloj de una pasada: no se empieza otra carrera pasado este tiempo (el resto queda
 * para la siguiente llamada). Con el tope de 5 s por liquidación, una pasada dura como mucho ~25 s,
 * menos que el TTL del bloqueo, que además se renueva antes de cada carrera.
 */
export const ADVANCE_BUDGET_MS = 20_000;
/** Espera máxima de una petición de usuario al avance; el avance sigue en segundo plano. */
export const REQUEST_ADVANCE_WAIT_MS = 1_000;

export interface AdvanceReport {
  /** false si otra instancia tenía el bloqueo y no se hizo nada. */
  ran: boolean;
  closed: number;
  finished: number;
  /** Carreras cuya liquidación falló; seguirán "closed" y se reintentan en la siguiente llamada. */
  settleFailures: number;
  scheduled: number;
  /** true si se agotó el presupuesto de tiempo o se perdió el bloqueo y quedaron carreras para la próxima pasada. */
  truncated: boolean;
}

const EMPTY_REPORT: AdvanceReport = {
  ran: false,
  closed: 0,
  finished: 0,
  settleFailures: 0,
  scheduled: 0,
  truncated: false,
};

/** ¿Queda presupuesto de tiempo para empezar otra carrera? */
export function withinAdvanceBudget(startedAtMs: number, nowMs: number, budgetMs: number = ADVANCE_BUDGET_MS): boolean {
  return nowMs - startedAtMs < budgetMs;
}

// Solo borra el bloqueo si sigue siendo nuestro.
const RELEASE_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

// Prolonga el bloqueo solo si sigue siendo nuestro (0 = lo perdimos: otra instancia puede estar avanzando).
const RENEW_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('PEXPIRE', KEYS[1], ARGV[2])
end
return 0
`;

interface State {
  inFlight: Promise<AdvanceReport> | null;
  lastRunAt: number;
  lastReport: AdvanceReport;
  seeded: boolean;
  ticker: ReturnType<typeof setInterval> | null;
}

const globalState = globalThis as unknown as { __marusenskyRaces?: State };
const state: State = (globalState.__marusenskyRaces ??= {
  inFlight: null,
  lastRunAt: 0,
  lastReport: EMPTY_REPORT,
  seeded: false,
  ticker: null,
});

function logError(scope: string, error: unknown): void {
  // Solo el mensaje: nunca semillas, cuerpos ni cabeceras.
  console.error(`[races:${scope}]`, error instanceof Error ? error.message : "error desconocido");
}

/** Resuelve una carrera cerrada: calcula el ganador, liquida las apuestas y la marca terminada. */
async function finishRace(raceId: string): Promise<"finished" | "skipped" | "settle_failed"> {
  const race = await fetchRaceToSettle(db, raceId);
  if (!race) return "skipped"; // otra instancia ya la terminó
  if (race.horses.length < 2) {
    logError("finish", new Error(`carrera ${raceId} sin participantes suficientes`));
    return "skipped";
  }

  const { winnerHorseId } = simulateRace(race.horses, race.seed, race.distanceM);

  try {
    // Idempotente en el servicio de pagos. Si falla, la carrera sigue "closed" y se reintenta.
    await settleRace(race.id, winnerHorseId);
  } catch (error) {
    logError("settle", error);
    return "settle_failed";
  }

  try {
    // Comprueba si la liquidación hizo cruzar a la víctima del reto (CTF) el umbral de la flag.
    await deliverCtfFlagIfWon(db);
  } catch (error) {
    logError("ctf_flag", error);
  }

  // El ganador solo pasa a ser visible cuando las apuestas ya están liquidadas.
  return (await markFinished(db, race.id, winnerHorseId)) ? "finished" : "skipped";
}

async function runAdvance(): Promise<AdvanceReport> {
  const token = randomUUID();
  const acquired = await redis.set(LOCK_KEY, token, "PX", LOCK_TTL_MS, "NX");
  if (acquired !== "OK") return EMPTY_REPORT;

  const report: AdvanceReport = { ...EMPTY_REPORT, ran: true };
  const startedAt = Date.now();
  try {
    if (!state.seeded) {
      await seedRacesIfEmpty(db);
      try {
        // Cuenta NPC del reto (CTF): no debe impedir que arranquen las carreras si falla.
        await ensureCtfVictimSeeded(db);
      } catch (error) {
        logError("ctf_seed", error);
      }
      state.seeded = true;
    }

    const clock = await db.query<{ now: Date }>("SELECT now() AS now");
    const now = clock.rows[0]?.now ?? new Date();
    const nowMs = now.getTime();

    for (const race of await fetchDueRaces(db, now)) {
      if (!withinAdvanceBudget(startedAt, Date.now())) {
        report.truncated = true;
        break;
      }
      // Se renueva el bloqueo antes de cada carrera; si se perdió, se para para no solapar con otra instancia.
      const renewed = (await redis.eval(RENEW_SCRIPT, 1, LOCK_KEY, token, String(LOCK_TTL_MS))) as unknown;
      if (renewed !== 1) {
        logError("lock", new Error("bloqueo de avance perdido; se interrumpe la pasada"));
        report.truncated = true;
        return report;
      }
      const steps = planRaceSteps(race.status, race.startsAtMs, nowMs);
      if (steps.includes("close") && (await markClosed(db, race.id))) report.closed++;
      if (steps.includes("finish")) {
        const outcome = await finishRace(race.id);
        if (outcome === "finished") report.finished++;
        if (outcome === "settle_failed") report.settleFailures++;
      }
    }

    report.scheduled = await topUpSchedule(db, nowMs);
  } finally {
    try {
      await redis.eval(RELEASE_SCRIPT, 1, LOCK_KEY, token);
    } catch (error) {
      logError("unlock", error); // expira solo por TTL
    }
  }
  return report;
}

/**
 * Hace avanzar el estado de las carreras según la hora actual. Nunca lanza: los errores se
 * registran y la próxima llamada reintenta. Pensada para llamarse de forma perezosa desde
 * páginas y API de carreras (o desde instrumentación).
 */
export async function advanceRaces(): Promise<AdvanceReport> {
  if (state.inFlight) return state.inFlight;
  if (Date.now() - state.lastRunAt < MIN_INTERVAL_MS) return state.lastReport;

  const run = runAdvance()
    .catch((error: unknown) => {
      logError("advance", error);
      return EMPTY_REPORT;
    })
    .then((report) => {
      state.lastRunAt = Date.now();
      state.lastReport = report;
      return report;
    })
    .finally(() => {
      state.inFlight = null;
    });
  state.inFlight = run;
  return run;
}

/**
 * Pide el avance desde una petición de usuario sin atarla a él: espera como mucho `maxWaitMs` (lo normal
 * es que termine antes) y sigue en segundo plano. Así un `payments` lento o caído no bloquea páginas ni
 * API durante varias liquidaciones de 5 s. Nunca lanza. El motor real es `startRaceTicker`.
 */
export async function requestRaceAdvance(maxWaitMs: number = REQUEST_ADVANCE_WAIT_MS): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, maxWaitMs);
  });
  try {
    await Promise.race([advanceRaces().then(() => undefined), limit]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Avance periódico (para `instrumentation.ts`, solo runtime Node): garantiza que las carreras cierren y se
 * liquiden aunque nadie visite las páginas. Hace una primera pasada inmediata (calendario inicial) y es
 * idempotente.
 */
export function startRaceTicker(intervalMs = 15_000): void {
  if (state.ticker) return;
  void advanceRaces();
  const timer = setInterval(() => {
    void advanceRaces();
  }, intervalMs);
  timer.unref?.();
  state.ticker = timer;
}
