// Version 8's settings (docs/model-v8.md): version 7 plus a zero-look-ahead two-parameter career-age adjustment for
// draft-year rookies and veterans past year nine (src/lib/box-weights.ts V8_BOX), and an on-court box prior capped at
// the empirical 1.5x stint slope (eliminating V7's 2.0x superstar-teammate tax and restoring direct box weight in a
// player's centre). scripts/candidates/v8.ts chooses the tuned settings from every finished season on file, all but how
// often the on-court rating is refitted: after every game day, where the search refits it after every 7th.
// `npm run backtest -- v8` fails when they differ from what that candidate chooses. src/lib/site.ts says which version
// the site runs.
import type { V7BoxSpec } from "./box-weights.ts";
import type { RookieRule, SeedDropRule } from "./elo.ts";
import type { LearnedBox, OnCourt } from "./inputs.ts";
import type { RosterRule } from "./roster-lineups.ts";

export const V8 = {
  /** Per-100 era-centered pos+role box rating with single-pass career-age curve (rookie & years past 9), counted at 0.24 in a player's centre. */
  box: { a: 0.24, v7: { posRidge: 200_000, useRole: true, halfLife: 240, pseudoMinutes: 500, ageCurve: { vetFrom: 9, ridge: 50_000 } } satisfies V7BoxSpec } satisfies LearnedBox,
  /** The on-court rating's ridge, half-life in days, empirical 1.5x box prior and game days between refits, and its weight in a player's centre. */
  onCourt: { ridge: 3000, halfLife: 365, boxPrior: 1.5, refitEvery: 1, weight: 0.14 } satisfies OnCourt,
  /** Veteran-strength rookie prior pull paired with rookie-share-aware team prior softening in the ridge fit. */
  rookie: { rookieNp: 320, rookieTeamSoft: 6 } satisfies RookieRule,
  /** Preseason team-seed adjustment when recent lineups drop sharply below the opening 3-game roster. */
  seedDrop: { open: 3, window: 5, threshold: 0.6, shift: 0.7, soft: 2 } satisfies SeedDropRule,
  sigma: 3.381,
  widen: 1.23,
  /** Roster-based lineups (src/lib/roster-lineups.ts) keeping missing-minutes fill across all 10 recent games. */
  roster: { fill: -0.45, regularMissedMax: 10 } satisfies RosterRule,
};
