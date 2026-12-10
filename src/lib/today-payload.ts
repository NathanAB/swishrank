// Shared serializer for /api/today.json used by both the static Astro route and the 30-minute KV publisher.
import type { SeasonView } from "./season.ts";
import type { TodaySlate } from "./today.ts";

export interface TodayApiPayload {
  source: "SwishRank";
  url: string;
  season: string;
  updatedAt: string;
  day: string | null;
  isToday: boolean;
  latestInjuryReportET: string | null;
  games: {
    id: string;
    tipOff: string;
    neutral: boolean;
    away: { abbr: string; name: string; rank: number; rating: number; winProb: number };
    home: { abbr: string; name: string; rank: number; rating: number; winProb: number };
    expectedEloGap: number;
    lineupsEloEdge: number;
    b2bEloEdge: number;
    maxStakeSwingPct: number;
    url: string;
  }[];
  injuries: {
    id: number;
    name: string;
    team: string;
    teamShort: string;
    opponent: string;
    gameLabel: string;
    status: string;
    winSwingPct: number;
    eloSwing: number;
    teamWinProbIfIn: number;
    teamWinProbIfOut: number;
    link: string | null;
    gameUrl: string;
  }[];
}

export function buildTodayPayload(season: SeasonView, slate: TodaySlate, updatedAt: string): TodayApiPayload {
  return {
    source: "SwishRank",
    url: "https://swishrank.com/today/",
    season: season.id,
    updatedAt,
    day: slate.day,
    isToday: slate.isToday,
    latestInjuryReportET: slate.latestReport,
    games: slate.games.map((g) => ({
      id: g.game.id,
      tipOff: g.game.t,
      neutral: g.game.neutral,
      away: { abbr: g.game.away, name: g.awayName, rank: g.awayRank, rating: Math.round(g.awayRating * 10) / 10, winProb: Math.round(g.fixture.lines[0].chance * 1000) / 1000 },
      home: { abbr: g.game.home, name: g.homeName, rank: g.homeRank, rating: Math.round(g.homeRating * 10) / 10, winProb: Math.round(g.fixture.lines[1].chance * 1000) / 1000 },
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
      teamShort: inj.teamShort,
      opponent: inj.opp,
      gameLabel: inj.gameLabel,
      status: inj.status,
      winSwingPct: inj.winSwingPct,
      eloSwing: inj.eloSwing,
      teamWinProbIfIn: Math.round(inj.winIfIn * 1000) / 1000,
      teamWinProbIfOut: Math.round(inj.winIfOut * 1000) / 1000,
      link: inj.link ?? null,
      gameUrl: `https://swishrank.com${inj.gameHref}`,
    })),
  };
}
