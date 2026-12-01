// The control for scripts/candidates/v5-bpm.ts: the same candidate and search with version 5's own box rating, Game
// Score's, in place of the weights fitted to plus-minus. Scored against v5-bpm.ts, it says how much of that candidate's
// gain is the box weights, and how much is its wider search of the box weight and box prior. Game Score's ratings are
// halved so the search's grid means about the same in both: one Game Score point is worth about 0.49 of the fitted
// rating's (src/lib/box-weights.ts perGameScore).
import { readFileSync } from "node:fs";
import type { DraftFile } from "../../src/lib/draft.ts";
import { modelInputs, scaled } from "../../src/lib/inputs.ts";
import { SEARCH, versionBpm } from "./v5-bpm.ts";

const draft = JSON.parse(readFileSync(new URL("../../src/data/draft.json", import.meta.url), "utf8")) as DraftFile;

/** Candidate files this one is also scored against (scripts/backtest-v5.ts). */
export const against = ["v5-bpm"];

export default versionBpm(SEARCH, {
  name: "Version 5 with Game Score's box rating and v5-bpm's search",
  label: "Game Score's box rating, halved",
  of: (seasons) => new Map([...modelInputs(seasons, draft)].map(([id, inputs]) => [id, scaled(inputs.players!.ratings, 0.5)])),
});
