// Version 6: scripts/candidates/v5-bpm.ts, box weights fitted to plus-minus, with its search widened where v5-bpm's
// choices sat at the grid's edge. v5-bpm chose a box prior of 1.5, its largest, in every season, and a ridge of 6000,
// its largest, in five of seven, so the box prior runs to 3 and the ridge to 12000. A box prior of 0.5, which v5-bpm
// never chose, is left out, and what a player's centre counts of his box rating runs to 0.40, past v5-bpm's 0.24.
import type { Candidate } from "../past-seasons.ts";
import { LEARNED, SEARCH, versionBpm, type Search } from "./v5-bpm.ts";

export const SEARCH6: Search = {
  rules: [1500, 3000, 6000, 12000].flatMap((ridge) => [365, 730, 1460].flatMap((halfLife) => [1, 1.5, 2, 3].map((boxPrior) => ({ ridge, halfLife, boxPrior, refitEvery: 7 })))),
  as: Array.from({ length: 9 }, (_, i) => Number((0.08 + 0.04 * i).toFixed(2))),
  weights: SEARCH.weights,
};

/** Candidate files this one is also scored against (scripts/backtest-v5.ts): the site's. */
export const against = ["v5-daily"];

const version6: Candidate = versionBpm(SEARCH6, { ...LEARNED, name: "Version 6" });
export default version6;
