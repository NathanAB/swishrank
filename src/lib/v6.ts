// Version 6's settings: version 5 with a box rating whose stat weights are fitted to plus-minus
// (src/lib/box-weights.ts), the way Box Plus/Minus is fitted to RAPM, in place of Game Score's, each season's weights
// fitted on the seasons before it. scripts/candidates/v6.ts chooses them from every finished season on file, all but
// how often the on-court rating is refitted: after every game day, where the search refits it after every 7th, as
// version 5's is. `npm run backtest:v5` fails when they differ from what that candidate chooses. src/lib/site.ts says
// which version the site runs.
import type { LearnedBox, OnCourt } from "./inputs.ts";
import type { RosterRule } from "./roster-lineups.ts";

export const V6 = {
  /** What a player's centre counts of his box rating, fitted to plus-minus, where version 5 counts Game Score's at PARAMS.players.a. */
  box: { a: 0.24 } satisfies LearnedBox,
  /** The on-court rating's ridge, half-life in days, box prior and game days between refits, and what the fit's player centre counts of it. */
  onCourt: {
    ridge: 3000,
    halfLife: 365,
    boxPrior: 2,
    refitEvery: 1,
    weight: 0.14,
  } satisfies OnCourt,
  sigma: 3.198,
  widen: 1.21,
  /** Roster-based lineups (src/lib/roster-lineups.ts) at the fill scripts/roster-candidates.ts chooseFill() chooses from every finished season. */
  roster: { fill: -0.45 } satisfies RosterRule,
};
