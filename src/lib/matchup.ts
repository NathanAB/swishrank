// Pre-game matchup breakdown and client-side "What if he plays?" lineup simulator for upcoming games.
// Every figure comes from the exact same arithmetic as compute() (src/lib/elo.ts) and rosterAvailability()
// (src/lib/roster-lineups.ts), so with no overrides the simulator reproduces model.gaps[game.id] and winProb().
import {
  EARLY,
  ELO_PER_SIGMA,
  PARAMS,
  phi,
  played,
  START,
  type Abbr,
  type Game,
  type ModelInputs,
  type Season,
} from "./elo.ts";
import type { GameReport } from "./nba-report.ts";
import type { Athlete } from "./players.ts";
import {
  priceProspects,
  type PricedProspect,
  type Status,
} from "./roster-lineups.ts";
import { SITE } from "./site.ts";

const SCALE = ELO_PER_SIGMA / PARAMS.sigma;
const BLOCK_FLOOR = 0.24;

export type Override = "in" | "out";

export type SimPlayer = {
  id: Athlete;
  name: string;
  link?: string;
  status: Status;
  missed: number;
  usual: number;
  /** Learned chance of playing, 0 to 1. */
  plays: number;
  minMult: number;
  /** Expected minutes of 240 under the model's current report. */
  expected: number;
  /** Fitted player value per 48 minutes, on the Elo scale (used for lineup math). */
  value: number;
  /** Unified player rating (points a game over replacement), or null when unranked. */
  rating?: number | null;
  regular: boolean;
};

export type SimSide = {
  abbr: Abbr;
  short: string;
  covered: boolean;
  /** The side's shown-rating player part, on the Elo scale. */
  shownPart: number;
  players: SimPlayer[];
};

/** Everything the browser needs to recompute an upcoming game's chances when the reader toggles players in or out. */
export type MatchupSim = {
  ratingsGap: number;
  homeEdge: number;
  b2bEdge: number;
  baseGap: number;
  fillScale: number;
  earlyWiden: number;
  away: SimSide;
  home: SimSide;
};

export type Factor = {
  key: "ratings" | "home" | "b2b" | "lineups";
  label: string;
  value: number;
};

export type MatchupResult = {
  factors: Factor[];
  lineupsEdge: number;
  homeShift: number;
  awayShift: number;
  totalGap: number;
  pHome: number;
  pAway: number;
  homeShare: number;
  awayShare: number;
  expected: { away: Map<Athlete, number>; home: Map<Athlete, number> };
  missing: { away: number; home: number };
};

export type MatchupPreview = {
  sim: MatchupSim;
  result: MatchupResult;
  /** US Eastern "YYYY-MM-DDTHH:MM" when the NBA injury report covering this game was published, or null. */
  reportPublished: string | null;
};

/** A player's effective play chance under an optional reader override. */
export const effectivePlays = (
  p: Pick<SimPlayer, "plays">,
  override?: Override,
) => (override === "in" ? 1 : override === "out" ? 0 : p.plays);

function evalSide(
  side: SimSide,
  overrides: Readonly<Record<number, Override>>,
  fillScale: number,
) {
  const priced = priceProspects(
    side.players.map((p) => ({
      athlete: p.id,
      usual: p.usual,
      plays: effectivePlays(p, overrides[p.id]),
      minMult: p.minMult,
      regular: p.regular,
    })),
  );
  const byId = new Map(side.players.map((p) => [p.id, p.value]));
  let part = 0;
  for (const slot of priced.lineup)
    part += slot.share * (byId.get(slot.athlete) ?? 0);
  const fill = fillScale * priced.missing;
  const total = part + fill;
  return {
    total,
    shift: total - side.shownPart,
    expected: priced.expected,
    missing: priced.missing,
  };
}

/** Recomputes a game's gap, factor breakdown, win chances and block widths for any set of player overrides. */
export function recomputeMatchup(
  sim: MatchupSim,
  overrides: Readonly<Record<number, Override>> = {},
): MatchupResult {
  const away = evalSide(sim.away, overrides, sim.fillScale);
  const home = evalSide(sim.home, overrides, sim.fillScale);
  const lineupsEdge = home.shift - away.shift;
  const totalGap = sim.baseGap + home.total - away.total;
  const pHome = phi(totalGap / (ELO_PER_SIGMA * sim.earlyWiden));
  const pAway = 1 - pHome;
  const clamp = (p: number) =>
    Math.min(1 - BLOCK_FLOOR, Math.max(BLOCK_FLOOR, p));
  return {
    factors: [
      { key: "ratings", label: "Team ratings", value: sim.ratingsGap },
      { key: "home", label: "Home court", value: sim.homeEdge },
      { key: "b2b", label: "Rest advantage", value: sim.b2bEdge },
      { key: "lineups", label: "Lineups & injuries", value: lineupsEdge },
    ],
    lineupsEdge,
    homeShift: home.shift,
    awayShift: away.shift,
    totalGap,
    pHome,
    pAway,
    homeShare: clamp(pHome),
    awayShare: clamp(pAway),
    expected: { away: away.expected, home: home.expected },
    missing: { away: away.missing, home: home.missing },
  };
}

/** Formats an NBA injury report published timestamp ("2026-12-02T17:30") as "5:30 PM ET". */
export function reportClock(published: string): string {
  const m = /T(\d\d):(\d\d)/.exec(published);
  if (!m) return published;
  const h = Number(m[1]),
    min = m[2];
  return `${h % 12 || 12}:${min} ${h >= 12 ? "PM" : "AM"} ET`;
}

/** Builds the pre-game matchup breakdown and simulator data for an upcoming game, or null if roster prospects are absent. */
export function matchupPreview(
  model: Season,
  inputs: ModelInputs | undefined,
  report: GameReport | undefined,
  game: Game,
  opts: {
    nameOf: (id: Athlete) => string;
    linkOf: (id: Athlete) => string | undefined;
    ratingOf?: (id: Athlete) => number | null;
  },
): MatchupPreview | null {
  if (game.final) return null;
  const both = inputs?.players?.prospects?.get(game.id);
  if (!both) return null;
  const fillScale = (SITE.roster?.fill ?? 0) * SCALE;
  const ratingsGap = model.r[game.home] - model.r[game.away];
  const homeEdge = game.neutral ? 0 : model.home;
  const b2bEdge = model.b2b[game.id] ?? 0;
  const baseGap =
    (model.fit.r[game.home] - model.fit.r[game.away]) * SCALE +
    homeEdge +
    b2bEdge;
  const earlyWiden = played(model.log, game) < EARLY.games ? EARLY.widen : 1;

  const buildSide = (
    abbr: Abbr,
    raw: readonly PricedProspect[],
    covered: boolean,
  ): SimSide => ({
    abbr,
    short: model.data.teams[abbr].short,
    covered,
    shownPart: model.r[abbr] - START - model.fit.r[abbr] * SCALE,
    players: [...raw]
      .map((p): SimPlayer => ({
        id: p.athlete,
        name: opts.nameOf(p.athlete),
        link: opts.linkOf(p.athlete),
        status: p.status,
        missed: p.missed,
        usual: Math.round(p.usual * 10) / 10,
        plays: Math.round(p.plays * 1000) / 1000,
        minMult: Math.round(p.minMult * 1000) / 1000,
        expected: Math.round(p.expected * 10) / 10,
        value: Math.round((model.fit.v.get(p.athlete) ?? 0) * SCALE * 10) / 10,
        ...(opts.ratingOf ? { rating: opts.ratingOf(p.athlete) } : {}),
        regular: p.regular,
      }))
      .sort((a, b) => b.expected - a.expected || b.usual - a.usual),
  });

  const sim: MatchupSim = {
    ratingsGap,
    homeEdge,
    b2bEdge,
    baseGap,
    fillScale,
    earlyWiden,
    away: buildSide(
      game.away,
      both.away,
      report?.away !== null && report?.away !== undefined,
    ),
    home: buildSide(
      game.home,
      both.home,
      report?.home !== null && report?.home !== undefined,
    ),
  };

  return {
    sim,
    result: recomputeMatchup(sim),
    reportPublished: report?.published ?? null,
  };
}
