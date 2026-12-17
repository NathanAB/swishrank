// Version 9 candidate: builds on version 8 (scripts/candidates/v8.ts) with three empirically validated improvements:
//  1) Zero home-court intercept on neutral-site play-by-play stints (src/lib/box-weights.ts plusMinus).
//  2) Postseason-only rotation tightening (`phaseMinutes: true` in src/lib/roster-lineups.ts) with an Empirical-Bayes
//     phase-scaled injury prior, leaving regular-season lineups identical to V8 while tightening playoff rotations.
//  3) Disjoint probit scale calibration (scripts/v9-search.ts fitV9ScalesFor) on actual roster lineups: SIGMA fitted
//     strictly on k >= 5 games, `widen0` fitted strictly on both-teams-at-0 opening games (kMax === 0), and `widen`
//     fitted strictly on remaining early games (k < 5, including asymmetric 0-vs-1 matchups).
// Keeps V8's `(a, onCourt)` rating-weight search (`chooseV8Ratings`), since full exact-shortlist re-selection
// (`createV9Searcher`) flipped on-court half-life from 365 to 730 on a 0.00002 in-sample margin and scored worse
// out-of-sample on both 2019–26 and unseen 2026–27. Every setting is chosen strictly from earlier seasons (ADR 0002).
import { readFileSync } from "node:fs";
import { fitV7BoxWeights, V8_BOX, type V7BoxWeights, type WeightSeason } from "../../src/lib/box-weights.ts";
import type { DraftFile } from "../../src/lib/draft.ts";
import type { FitRule } from "../../src/lib/elo.ts";
import type { RosterRule } from "../../src/lib/roster-lineups.ts";
import { V4 } from "../../src/lib/v4.ts";
import { V9 } from "../../src/lib/v9.ts";
import type { Candidate, Chosen, Season } from "../past-seasons.ts";
import { fillChooserFor, pricedWith, withRoster } from "../roster-candidates.ts";
import { describeV9Settings, fitV9ScalesFor, v9Priced, type V9Settings } from "../v9-search.ts";
import { V7_MISSED_MAX, V7_ROOKIE, V7_SEED_DROP } from "./v7.ts";
import { chooseV8Ratings, V8_LABEL } from "./v8.ts";

const draft = JSON.parse(readFileSync(new URL("../../src/data/draft.json", import.meta.url), "utf8")) as DraftFile;

const same = (x: WeightSeason, y: WeightSeason) => x.data === y.data && x.box === y.box && x.stints === y.stints;
const fittedWeights: { seasons: readonly WeightSeason[]; weights: V7BoxWeights }[] = [];
function weightsFrom(seasons: readonly WeightSeason[]): V7BoxWeights {
  const hit = fittedWeights.find((f) => f.seasons.length === seasons.length && f.seasons.every((s, i) => same(s, seasons[i])));
  if (hit) return hit.weights;
  const weights = fitV7BoxWeights(seasons, V8_BOX);
  fittedWeights.push({ seasons: [...seasons], weights });
  return weights;
}

const v9Rule = (base: FitRule): FitRule => ({
  ...base,
  seedDrop: V7_SEED_DROP,
  players: base.players ? { ...base.players, ...V7_ROOKIE } : base.players,
});

const v9Config = { draft, boxSpec: V8_BOX, ruleOf: v9Rule, splitOpening: true, weightsFrom };
const chooseFillV9 = fillChooserFor({ regularMissedMax: V7_MISSED_MAX, phaseMinutes: true });

export const priced = (earlier: readonly Season[], settings: V9Settings, roster: RosterRule): Chosen =>
  v9Priced(v9Config, V8_LABEL, earlier, settings, roster);

const scaleCache: { earlier: readonly Season[]; fill: number; settings: V9Settings }[] = [];
function settingsOf(earlier: readonly Season[], roster: RosterRule): V9Settings {
  const ordered = [...earlier].sort((a, b) => a.data.season.localeCompare(b.data.season));
  const hit = scaleCache.find(
    (c) => c.fill === roster.fill && c.earlier.length === ordered.length && c.earlier.every((s, i) => s === ordered[i]),
  );
  if (hit) return hit.settings;
  const ratings = chooseV8Ratings(ordered);
  const scales = fitV9ScalesFor(v9Config, ordered, ratings, roster);
  const settings: V9Settings = {
    a: ratings.a,
    onCourt: ratings.onCourt,
    sigma: scales.sigma,
    widen: scales.widen,
    ...(scales.widen0 !== undefined ? { widen0: scales.widen0 } : {}),
  };
  scaleCache.push({ earlier: ordered, fill: roster.fill, settings });
  return settings;
}

/** Candidate files this one is also scored against (scripts/backtest-v5.ts): baseline V4 plus V8. */
export const against: string[] = ["v8"];

/** The settings src/lib/v9.ts holds for the site, as this candidate's. */
export const ON_FILE: V9Settings = { a: V9.box.a, onCourt: V9.onCourt, sigma: V9.sigma, widen: V9.widen, widen0: V9.widen0 };

/** The settings string of ON_FILE, which `npm run backtest -- v9` checks against the one chosen from every finished season. */
export const frozen = withRoster(describeV9Settings(ON_FILE, V8_LABEL), V9.roster);

const version9: Candidate = {
  name: "Version 9",
  choose: (earlier) => {
    const roster: RosterRule = { fill: chooseFillV9(earlier), regularMissedMax: V7_MISSED_MAX, phaseMinutes: true };
    if (!earlier.length) {
      return pricedWith(earlier, {
        settings: withRoster(`no on-court rating; SIGMA ${V4.sigma}, early widening ${V4.widen}`, roster),
        roster,
        sigma: V4.sigma,
        widen: V4.widen,
      });
    }
    const s = settingsOf(earlier, roster);
    return priced(earlier, { ...s, onCourt: { ...s.onCourt, refitEvery: 1 } }, roster);
  },
};

export default version9;
