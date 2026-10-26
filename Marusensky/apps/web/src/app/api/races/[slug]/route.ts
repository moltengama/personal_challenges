import { jsonError, jsonOk, withSession } from "@/lib/api";
import { db } from "@/lib/db";
import { toEntryDto, toRaceDto, toResultDto } from "@/lib/races/dto";
import { loadRaceDetail } from "@/lib/races/detail";
import { requestRaceAdvance } from "@/lib/races/lifecycle";
import { isValidSlug } from "@/lib/races/rules";

export const dynamic = "force-dynamic";

// Detalle de una carrera. El ganador y la clasificación solo aparecen cuando está terminada.
export const GET = withSession(async (_req, { params }) => {
  const slug: unknown = (params as { slug?: unknown } | undefined)?.slug;
  if (!isValidSlug(slug)) return jsonError(404, "race_not_found");

  await requestRaceAdvance();
  const detail = await loadRaceDetail(db, slug);
  if (!detail) return jsonError(404, "race_not_found");

  return jsonOk({
    now: new Date().toISOString(),
    race: toRaceDto(detail.race),
    entries: detail.entries.map(toEntryDto),
    result: toResultDto(detail.race, detail.result),
  });
});
