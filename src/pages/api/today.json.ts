// Public open-data JSON feed: today's (or next scheduled day's) NBA win probabilities, lineup shifts,
// playoff stakes, and per-player injury report swings.
import type { APIRoute } from "astro";
import { BUILT_AT, currentSeason } from "../../lib/season.ts";
import { todaySlate } from "../../lib/season-odds.ts";

export const GET: APIRoute = () => {
  const season = currentSeason();
  const slate = todaySlate();
  const payload = {
    source: "SwishRank",
    url: "https://swishrank.com/today/",
    season: season.id,
    updatedAt: BUILT_AT.toISOString(),
    day: slate.day,
    isToday: slate.isToday,
    latestInjuryReportET: slate.latestReport,
    games: slate.games.map((g) => ({
      id: g.game.id,
      tipOff: g.game.t,
      neutral: g.game.neutral,
      away: {
        abbr: g.game.away,
        name: g.awayName,
        rank: g.awayRank,
        rating: Math.round(g.awayRating * 10) / 10,
        winProb: Math.round(g.fixture.lines[0].chance * 1000) / 1000,
      },
      home: {
        abbr: g.game.home,
        name: g.homeName,
        rank: g.homeRank,
        rating: Math.round(g.homeRating * 10) / 10,
        winProb: Math.round(g.fixture.lines[1].chance * 1000) / 1000,
      },
      expectedEloGap: Math.round(g.gap * 10) / 10,
      lineupsEloEdge: Math.round(g.lineupsEdge * 10) / 10,
      b2bEloEdge: Math.round(g.b2bEdge * 10) / 10,
      maxStakeSwingPct: g.maxSwing,
      url: `https://swishrank.com${g.gameHref}`,
    })),
    injuries: slate.injuries.map((inj) => ({
      id: inj.id,
      name: inj.name,
      team: inj.team,
      opponent: inj.opp,
      status: inj.status,
      winSwingPct: inj.winSwingPct,
      eloSwing: inj.eloSwing,
      teamWinProbIfIn: Math.round(inj.winIfIn * 1000) / 1000,
      teamWinProbIfOut: Math.round(inj.winIfOut * 1000) / 1000,
      gameUrl: `https://swishrank.com${inj.gameHref}`,
    })),
  };
  return new Response(JSON.stringify(payload, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
    },
  });
};
