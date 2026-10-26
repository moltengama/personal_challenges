import { jsonOk, withSession } from "@/lib/api";
import { db } from "@/lib/db";
import { toParticipantDto } from "@/lib/races/dto";
import { requestRaceAdvance } from "@/lib/races/lifecycle";
import { listHorseRecords, listHorses } from "@/lib/races/repo";

export const dynamic = "force-dynamic";

// Participantes (caballos) con sus estadísticas y su historial de victorias.
export const GET = withSession(async () => {
  await requestRaceAdvance();
  const [horses, records] = await Promise.all([listHorses(db), listHorseRecords(db)]);
  return jsonOk({ participants: horses.map((horse) => toParticipantDto(horse, records.get(horse.id))) });
});
