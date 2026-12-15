// Version 7's settings (docs/model-v7.md): version 6 with per-100 team-possession, era-centered box weights using
// continuous BPM 2.0-style position and offensive-role interactions (src/lib/box-weights.ts v7BoxRatings) at a 240-day
// half-life and 500 pseudo-minutes, veteran-strength rookie prior pull (rookieNp 320) paired with rookie-share-aware
// team prior softening (rookieTeamSoft 6), opening-roster talent-loss guard on preseason team seeds (seedDrop), and
// roster lineups keeping missing-minutes fill across all regulars in the 10-game window (regularMissedMax 10).
// scripts/candidates/v7.ts chooses the tuned settings from every finished season on file, all but how often the
// on-court rating is refitted: after every game day, where the search refits it after every 7th.
// `npm run backtest:v5` fails when they differ from what that candidate chooses. src/lib/site.ts says which version
// the site runs.
import type { V7BoxSpec } from "./box-weights.ts";
import type { RookieRule, SeedDropRule } from "./elo.ts";
import type { LearnedBox, OnCourt } from "./inputs.ts";
import type { RosterRule } from "./roster-lineups.ts";

export const V7 = {
  /** Per-100 era-centered position+role box rating fitted to plus-minus (240-day half-life, 500 pseudo-minutes), counted at 0.28 in a player's centre. */
  box: { a: 0.28, v7: { posRidge: 200_000, useRole: true, halfLife: 240, pseudoMinutes: 500 } satisfies V7BoxSpec } satisfies LearnedBox,
  /** The on-court rating's ridge, half-life in days, box prior and game days between refits, and its weight in a player's centre. */
  onCourt: { ridge: 3000, halfLife: 365, boxPrior: 2, refitEvery: 1, weight: 0.14 } satisfies OnCourt,
  /** Veteran-strength rookie prior pull paired with rookie-share-aware team prior softening in the ridge fit. */
  rookie: { rookieNp: 320, rookieTeamSoft: 6 } satisfies RookieRule,
  /** Preseason team-seed adjustment when recent lineups drop sharply below the opening 3-game roster. */
  seedDrop: { open: 3, window: 5, threshold: 0.6, shift: 0.7, soft: 2 } satisfies SeedDropRule,
  sigma: 3.357,
  widen: 1.23,
  /** Roster-based lineups (src/lib/roster-lineups.ts) keeping missing-minutes fill across all 10 recent games. */
  roster: { fill: -0.45, regularMissedMax: 10 } satisfies RosterRule,
};
