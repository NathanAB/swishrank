// Version 9's settings: version 8 plus three empirically validated improvements from the V8 audit:
//  1) Zero home-court intercept on neutral-site play-by-play stints (src/lib/box-weights.ts plusMinus).
//  2) Postseason-only rotation tightening (`phaseMinutes: true` in src/lib/roster-lineups.ts) with an Empirical-Bayes
//     phase-scaled injury prior, leaving regular-season lineups untouched while cutting playoff misplaced minutes.
//  3) Disjoint probit scale calibration (scripts/v9-search.ts fitV9ScalesFor): SIGMA fitted strictly on regular games
//     (k >= 5), `widen0` fitted strictly on both-teams-at-0 opening games (where both predicted lineups are empty), and
//     `widen` fitted strictly on the remaining early games (k < 5, including asymmetric 0-vs-1 matchups).
// scripts/candidates/v9.ts chooses the tuned settings from every finished season on file, all but how often the
// on-court rating is refitted (every game day vs. every 7th in search). `npm run backtest -- v9` fails when they
// differ from what that candidate chooses. src/lib/site.ts says which version the site runs.
import type { V7BoxSpec } from "./box-weights.ts";
import type { RookieRule, SeedDropRule } from "./elo.ts";
import type { LearnedBox, OnCourt } from "./inputs.ts";
import type { RosterRule } from "./roster-lineups.ts";

export const V9 = {
  /** Per-100 era-centered pos+role box rating with single-pass career-age curve (rookie & years past 9), counted at 0.24 in a player's centre. */
  box: { a: 0.24, v7: { posRidge: 200_000, useRole: true, halfLife: 240, pseudoMinutes: 500, ageCurve: { vetFrom: 9, ridge: 50_000 } } satisfies V7BoxSpec } satisfies LearnedBox,
  /** The on-court rating's ridge, half-life in days, empirical 1.5x box prior and game days between refits, and its weight in a player's centre. */
  onCourt: { ridge: 3000, halfLife: 365, boxPrior: 1.5, refitEvery: 1, weight: 0.14 } satisfies OnCourt,
  /** Veteran-strength rookie prior pull paired with rookie-share-aware team prior softening in the ridge fit. */
  rookie: { rookieNp: 320, rookieTeamSoft: 6 } satisfies RookieRule,
  /** Preseason team-seed adjustment when recent lineups drop sharply below the opening 3-game roster. */
  seedDrop: { open: 3, window: 5, threshold: 0.6, shift: 0.7, soft: 2 } satisfies SeedDropRule,
  sigma: 3.332,
  widen: 1.31,
  widen0: 0.62,
  /** Roster-based lineups (src/lib/roster-lineups.ts) with postseason rotation tightening (`phaseMinutes: true`). */
  roster: { fill: -0.45, regularMissedMax: 10, phaseMinutes: true } satisfies RosterRule,
};
