// Version 8 candidate: builds on version 7 (scripts/candidates/v7.ts) with two empirically validated improvements:
//  1) Zero-look-ahead single-pass two-parameter career-age adjustment (`rookie: yr === 0` and `vet: max(0, yr - 9)`)
//     fitted strictly on earlier seasons' stints inside v7BoxRatings() (`V8_BOX`), centered minutes-weighted each day.
//  2) On-court `boxPrior` search capped at the empirical `1.5x` stint slope (`[1, 1.5]`), eliminating V7's `2.0x`
//     superstar-teammate tax and restoring direct box weight in a player's centre while still selecting ridge,
//     half-life, boxPrior, box weight `a`, on-court weight, SIGMA, early widening, and fill strictly from earlier
//     seasons (docs/adr/0002).
import { readFileSync } from "node:fs";
import { fitV7BoxWeights, V8_BOX, v7BoxRatings, type V7BoxWeights, type WeightSeason } from "../../src/lib/box-weights.ts";
import type { DraftFile } from "../../src/lib/draft.ts";
import { EARLY, fitSeason, phi, seasonRule, type FitRule } from "../../src/lib/elo.ts";
import { mixed, modelInputs, scaled } from "../../src/lib/inputs.ts";
import { onCourtRatings, onCourtWalk, type OnCourtWalk } from "../../src/lib/on-court.ts";
import { parseBox, type BoxRatings, type SeasonBox } from "../../src/lib/players.ts";
import type { RosterRule } from "../../src/lib/roster-lineups.ts";
import { parseStints, type SeasonStints } from "../../src/lib/stints.ts";
import { V4 } from "../../src/lib/v4.ts";
import { V8 } from "../../src/lib/v8.ts";
import { loss, modelRows, type Row } from "../evaluate.ts";
import { callsOf, type Candidate, type Chosen, type Season } from "../past-seasons.ts";
import { fillChooserFor, pricedWith, withRoster } from "../roster-candidates.ts";
import { V7_MISSED_MAX, V7_ROOKIE, V7_SEED_DROP, type Search, type Settings } from "./v7.ts";

const describe = ({ a, onCourt, sigma, widen }: Settings, box: string) =>
  `${box}, counted at ${a.toFixed(2)}; on-court rating with ridge ${onCourt.ridge}, half-life ${onCourt.halfLife} days and box prior ${onCourt.boxPrior}, refitted every ${onCourt.refitEvery === 1 ? "game day" : `${onCourt.refitEvery} game days`}, at weight ${onCourt.weight.toFixed(2)}; SIGMA ${sigma}, early widening ${widen}`;

const SEARCH8: Search = {
  rules: [1500, 3000, 6000, 12000].flatMap((ridge) => [365, 730, 1460].flatMap((halfLife) => [1, 1.5].map((boxPrior) => ({ ridge, halfLife, boxPrior, refitEvery: 7 })))),
  as: Array.from({ length: 9 }, (_, i) => Number((0.08 + 0.04 * i).toFixed(2))),
  weights: Array.from({ length: 16 }, (_, i) => i / 50),
};

const draft = JSON.parse(readFileSync(new URL("../../src/data/draft.json", import.meta.url), "utf8")) as DraftFile;

const A0 = 0.16;
const PROBE = 0.1;

const parsedBox = new WeakMap<Season, SeasonBox>();
const boxOf = (s: Season) => parsedBox.get(s) ?? parsedBox.set(s, s.box === undefined ? { season: s.data.season, games: {} } : parseBox(s.box, s.data.season)).get(s)!;
const parsedStints = new WeakMap<Season, SeasonStints | null>();
const stintsOf = (s: Season) => {
  if (!parsedStints.has(s)) parsedStints.set(s, s.stints === undefined ? null : parseStints(s.stints, s.data.season));
  return parsedStints.get(s) ?? undefined;
};

const same = (x: WeightSeason, y: WeightSeason) => x.data === y.data && x.box === y.box && x.stints === y.stints;
const fittedWeights: { seasons: readonly WeightSeason[]; weights: V7BoxWeights }[] = [];
function weightsFrom(seasons: readonly WeightSeason[]): V7BoxWeights {
  const hit = fittedWeights.find((f) => f.seasons.length === seasons.length && f.seasons.every((s, i) => same(s, seasons[i])));
  if (hit) return hit.weights;
  const weights = fitV7BoxWeights(seasons, V8_BOX);
  fittedWeights.push({ seasons: [...seasons], weights });
  return weights;
}

const v8Boxes = (seasons: readonly Season[]): Map<string, BoxRatings> =>
  v7BoxRatings(seasons.map((s) => ({ data: s.data, box: boxOf(s), stints: stintsOf(s) })), draft, V8_BOX, weightsFrom);

const v8Rule = (base: FitRule): FitRule => ({
  ...base,
  seedDrop: V7_SEED_DROP,
  players: base.players ? { ...base.players, ...V7_ROOKIE } : base.players,
});

type Searched = { seasons: Season[]; zero: Row[][]; base: Row[][]; rules: { walk: OnCourtWalk; probe: Row[][] }[] };

function searcher(search: Search): (earlier: readonly Season[]) => Searched {
  const fresh = (): Searched => ({ seasons: [], zero: [], base: [], rules: search.rules.map((rule) => ({ walk: onCourtWalk(rule), probe: [] })) });
  let kept = fresh();
  return (earlier) => {
    if (!earlier.every((s, i) => i >= kept.seasons.length || s === kept.seasons[i])) kept = fresh();
    if (kept.seasons.length >= earlier.length) return kept;
    const inputs = modelInputs(earlier, draft);
    const boxes = v8Boxes(earlier);
    for (const season of earlier.slice(kept.seasons.length)) {
      const { data } = season;
      const own = inputs.get(data.season);
      if (!own?.players) throw new Error(`v8: season ${data.season} has no model inputs`);
      const { players } = own;
      const rule = v8Rule(seasonRule(own));
      const box = boxes.get(data.season)!;
      const rows = (ratings: BoxRatings) => modelRows(data, rule, { ...own, players: { ...players, ratings } });
      kept.zero.push(rows(scaled(box, 0)));
      kept.base.push(rows(mixed(box, undefined, A0, 0).ratings));
      for (const r of kept.rules) r.probe.push(rows(mixed(box, r.walk.next({ data, stints: stintsOf(season) }, box), A0, PROBE).ratings));
      kept.seasons.push(season);
    }
    return kept;
  };
}

const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI);

/** Minimizes 1D probit log-loss over `s = unit * exp(ls)` by damped Newton-Raphson (exact to <1e-8). */
function scaleByLikelihood(e: Float64Array, y: Uint8Array, idxs: Int32Array | null, unit: number, init: number): number {
  const n = idxs ? idxs.length : e.length;
  let ls = Math.log(init);
  const lo = Math.log(0.01), hi = Math.log(1000);
  for (let it = 0; it < 12; it++) {
    const invS = 1 / (unit * Math.exp(ls));
    let g = 0, h = 0;
    if (idxs) {
      for (let j = 0; j < n; j++) {
        const i = idxs[j], z = (y[i] ? 1 : -1) * e[i] * invS;
        const p = Math.max(1e-15, phi(z));
        const r = (INV_SQRT_2PI * Math.exp(-0.5 * z * z)) / p;
        g += r * z;
        h += r * z * (z * (z + r) - 1);
      }
    } else {
      for (let i = 0; i < n; i++) {
        const z = (y[i] ? 1 : -1) * e[i] * invS;
        const p = Math.max(1e-15, phi(z));
        const r = (INV_SQRT_2PI * Math.exp(-0.5 * z * z)) / p;
        g += r * z;
        h += r * z * (z * (z + r) - 1);
      }
    }
    if (Math.abs(g) < 1e-8 || h <= 1e-12) break;
    const step = Math.max(-0.5, Math.min(0.5, g / h));
    ls = Math.max(lo, Math.min(hi, ls - step));
    if (Math.abs(step) < 1e-8) break;
  }
  return Math.exp(ls);
}

const round = (x: number, places: number) => Number(x.toFixed(places));

function chooseSettings(search: Search, searched: Searched, n: number): Settings {
  const zero = searched.zero.slice(0, n).flat(), base = searched.base.slice(0, n).flat();
  const len = zero.length;
  const zE = Float64Array.from(zero, (r) => r.e);
  const dbE = Float64Array.from(zero, (r, i) => (base[i].e - r.e) / A0);
  const y = Uint8Array.from(zero, (r) => r.y);
  const early = Uint8Array.from(zero, (r) => Number(r.k < EARLY.games));
  const earlyIdxs = Int32Array.from(zero.flatMap((r, i) => (r.k < EARLY.games ? [i] : [])));
  const eBuf = new Float64Array(len), dpE = new Float64Array(len);
  let best: { settings: Settings; loss: number } | null = null;
  for (let at = 0; at < searched.rules.length; at++) {
    const probed = searched.rules[at].probe.slice(0, n).flat();
    for (let i = 0; i < len; i++) dpE[i] = (probed[i].e - base[i].e) / PROBE;
    for (const a of search.as) for (const weight of search.weights) {
      for (let i = 0; i < len; i++) eBuf[i] = zE[i] + a * dbE[i] + weight * dpE[i];
      const sigma = round(scaleByLikelihood(eBuf, y, null, 1, 3.3), 3);
      const widen = round(scaleByLikelihood(eBuf, y, earlyIdxs, sigma, 1.2), 2);
      const invS = 1 / sigma, invSw = 1 / (sigma * widen);
      let t = 0;
      for (let i = 0; i < len; i++) t += loss(phi(eBuf[i] * (early[i] ? invSw : invS)), y[i] as 0 | 1);
      const cand = { settings: { a, onCourt: { ...search.rules[at], weight }, sigma, widen }, loss: t / len };
      if (!best || cand.loss < best.loss) best = cand;
    }
  }
  return best!.settings;
}

const age = V8_BOX.ageCurve!;
export const V8_LABEL = `per-100 era-centered pos+role box weights (ridge ${V8_BOX.posRidge}, hl ${V8_BOX.halfLife}, pseudo ${V8_BOX.pseudoMinutes}, age vetFrom ${age.vetFrom} ridge ${age.ridge}), rookieNp ${V7_ROOKIE.rookieNp}, rookieTeamSoft ${V7_ROOKIE.rookieTeamSoft}, seedDrop (${V7_SEED_DROP.open}/${V7_SEED_DROP.window}/${V7_SEED_DROP.threshold}/${V7_SEED_DROP.shift}/${V7_SEED_DROP.soft})`;
const chooseFillV8 = fillChooserFor(V7_MISSED_MAX);

export const priced = (earlier: readonly Season[], settings: Settings, roster: RosterRule): Chosen => ({
  settings: withRoster(describe(settings, V8_LABEL), roster),
  price: (season) => {
    const all = [...earlier, season];
    const id = season.data.season;
    const own = modelInputs(all, draft, undefined, roster).get(id)!;
    const boxes = v8Boxes(all);
    const residual = settings.onCourt.weight ? onCourtRatings(all.map((s) => ({ data: s.data, stints: stintsOf(s) })), boxes, settings.onCourt).get(id) : undefined;
    const players = { ...own.players!, ...mixed(boxes.get(id)!, residual, settings.a, settings.onCourt.weight) };
    return callsOf(season.data, fitSeason(season.data, v8Rule(seasonRule(own)), { ...own, players }), settings.sigma, settings.widen);
  },
});

const fitted = searcher(SEARCH8);
const chosen: { earlier: readonly Season[]; settings: Settings }[] = [];
const settingsOf = (earlier: readonly Season[]): Settings => {
  const hit = chosen.find((c) => c.earlier.length === earlier.length && c.earlier.every((s, i) => s === earlier[i]));
  if (hit) return hit.settings;
  const found = chooseSettings(SEARCH8, fitted(earlier), earlier.length);
  chosen.push({ earlier: [...earlier], settings: found });
  return found;
};

/** Chooses V8's `(a, onCourt)` player-rating weights strictly from earlier seasons (sorted chronologically). */
export const chooseV8Ratings = (earlier: readonly Season[]): Pick<Settings, "a" | "onCourt"> => {
  const ordered = [...earlier].sort((a, b) => a.data.season.localeCompare(b.data.season));
  const { a, onCourt } = settingsOf(ordered);
  return { a, onCourt };
};

/** Candidate files this one is also scored against (scripts/backtest-v5.ts): baseline V4 plus V7. */
export const against: string[] = ["v7"];

/** The settings src/lib/v8.ts holds for the site, as this candidate's. */
export const ON_FILE: Settings = { a: V8.box.a, onCourt: V8.onCourt, sigma: V8.sigma, widen: V8.widen };

/** The settings string of ON_FILE, which `npm run backtest -- v8` checks against the one chosen from every finished season. */
export const frozen = withRoster(describe(ON_FILE, V8_LABEL), V8.roster);

const version8: Candidate = {
  name: "Version 8",
  choose: (earlier) => {
    const roster: RosterRule = { fill: chooseFillV8(earlier), regularMissedMax: V7_MISSED_MAX };
    if (!earlier.length) {
      return pricedWith(earlier, {
        settings: withRoster(`no on-court rating; SIGMA ${V4.sigma}, early widening ${V4.widen}`, roster),
        roster,
        sigma: V4.sigma,
        widen: V4.widen,
      });
    }
    const s = settingsOf(earlier);
    return priced(earlier, { ...s, onCourt: { ...s.onCourt, refitEvery: 1 } }, roster);
  },
};

export default version8;
