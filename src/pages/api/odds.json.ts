// Public open-data JSON feed: SwishRank's 20,000-season simulated NBA playoff, Finals, title, and draft lottery odds.
import type { APIRoute } from "astro";
import { BUILT_AT, currentSeason } from "../../lib/season.ts";
import { currentOdds } from "../../lib/season-odds.ts";
import { conferenceOf } from "../../lib/teams.ts";

export const GET: APIRoute = () => {
  const season = currentSeason();
  const odds = currentOdds();
  const payload = {
    source: "SwishRank",
    url: "https://swishrank.com/odds/",
    season: season.id,
    updatedAt: BUILT_AT.toISOString(),
    asOfDay: odds?.day ?? null,
    cutoffs: odds?.cuts ?? null,
    matchups: odds?.matchups ?? null,
    teams: odds
      ? season.model.order.map((abbr) => ({
          abbr,
          name: season.model.data.teams[abbr].name,
          conference: conferenceOf(abbr),
          ...odds.teams[abbr],
        }))
      : [],
  };
  return new Response(JSON.stringify(payload, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
    },
  });
};
