import { jsonOk, withSession } from "@/lib/api";
import { db } from "@/lib/db";
import { toRaceListItemDto } from "@/lib/races/dto";
import { requestRaceAdvance } from "@/lib/races/lifecycle";
import { listRaces } from "@/lib/races/repo";

export const dynamic = "force-dynamic";

// Lista de carreras con sus favoritos. Nunca incluye la semilla.
export const GET = withSession(async () => {
  await requestRaceAdvance();
  const { upcoming, recent } = await listRaces(db);
  return jsonOk({
    now: new Date().toISOString(),
    upcoming: upcoming.map(toRaceListItemDto),
    recent: recent.map(toRaceListItemDto),
  });
});
