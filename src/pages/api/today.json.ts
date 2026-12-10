// Public open-data JSON feed: today's (or next scheduled day's) NBA win probabilities, lineup shifts,
// playoff stakes, and per-player injury report impact.
import type { APIRoute } from "astro";
import { BUILT_AT, currentSeason } from "../../lib/season.ts";
import { todaySlate } from "../../lib/season-odds.ts";
import { buildTodayPayload } from "../../lib/today-payload.ts";

export const GET: APIRoute = () => {
  const payload = buildTodayPayload(currentSeason(), todaySlate(), BUILT_AT.toISOString());
  return new Response(JSON.stringify(payload, null, 2), {
    headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" },
  });
};
