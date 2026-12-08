// Public open-data JSON feed: remaining and played NBA Strength of Schedule for all 30 teams.
import type { APIRoute } from "astro";
import { BUILT_AT, currentSeason, scheduleStrength } from "../../lib/season.ts";

export const GET: APIRoute = () => {
  const season = currentSeason();
  const sos = scheduleStrength();
  const payload = {
    source: "SwishRank",
    url: "https://swishrank.com/schedule/",
    season: season.id,
    updatedAt: BUILT_AT.toISOString(),
    teams: sos.rows.map((r) => ({
      abbr: r.abbr,
      name: season.model.data.teams[r.abbr].name,
      conference: r.conference,
      remainingRank: r.rank,
      playedRank: r.playedRank,
      playedGames: r.playedGames,
      playedOppElo:
        r.playedOppElo !== null ? Math.round(r.playedOppElo * 10) / 10 : null,
      remainingGames: r.remainingGames,
      remainingHome: r.remainingHome,
      remainingAway: r.remainingAway,
      remainingB2b: r.remainingB2b,
      remainingOppElo:
        r.remainingOppElo !== null
          ? Math.round(r.remainingOppElo * 10) / 10
          : null,
      remainingDifficultyElo:
        r.remainingDifficulty !== null
          ? Math.round(r.remainingDifficulty * 10) / 10
          : null,
      avgTeamExpectedWinPct:
        r.avgTeamWinPct !== null
          ? Math.round(r.avgTeamWinPct * 1000) / 1000
          : null,
      vsTop10: r.vsTop10,
      vsBottom10: r.vsBottom10,
    })),
  };
  return new Response(JSON.stringify(payload, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
    },
  });
};
