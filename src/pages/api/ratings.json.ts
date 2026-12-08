// Public open-data JSON feed: current NBA Elo ratings, ranks, records, and 7-day changes for all 30 teams.
import type { APIRoute } from "astro";
import { weekChange } from "../../lib/facts.ts";
import { BUILT_AT, currentSeason, TODAY } from "../../lib/season.ts";
import { conferenceOf, standingsRecord } from "../../lib/teams.ts";

export const GET: APIRoute = () => {
  const season = currentSeason();
  const m = season.model;
  const week = weekChange(m, TODAY);
  const payload = {
    source: "SwishRank",
    url: "https://swishrank.com/",
    season: season.id,
    updatedAt: BUILT_AT.toISOString(),
    homeCourtElo: Math.round(m.home * 10) / 10,
    teams: m.order.map((abbr) => {
      const [wins, losses] = standingsRecord(m, abbr);
      return {
        abbr,
        name: m.data.teams[abbr].name,
        short: m.data.teams[abbr].short,
        conference: conferenceOf(abbr),
        rank: m.rank[abbr],
        rating: Math.round(m.r[abbr] * 10) / 10,
        weekChange: week ? week.change[abbr] : 0,
        wins,
        losses,
        seasonHigh: Math.round(m.stats[abbr].hi * 10) / 10,
        seasonLow: Math.round(m.stats[abbr].lo * 10) / 10,
        url: `https://swishrank.com/teams/${abbr.toLowerCase()}/`,
      };
    }),
  };
  return new Response(JSON.stringify(payload, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
    },
  });
};
