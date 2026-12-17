// Version 7 candidate: combines the four core model upgrades validated in ablations:
//  1) Era-centered, per-100 team-possession box weights with BPM 2.0-style continuous position and offensive-role
//     interactions (src/lib/box-weights.ts v7BoxRatings), fixing multi-year era drift and stale replacement anchors.
//  2) Rookie-share-aware team prior softening (rookieTeamSoft = 6) with veteran-strength rookieNp = 320, removing
//     +/-30-50 Elo team-record distortions from individual rookies while preserving rookie-heavy team flexibility.
//  3) Roster lineups counting all regulars in the 10-game window toward missing-minutes fill (regularMissedMax = 10),
//     instead of dropping the backup penalty after 2 missed games.
//  4) Opening-roster talent-loss guard on preseason team seeds (seedDrop), dialing back and softening the preseason
//     head start when recent lineups drop sharply below the healthy opening roster and restoring it on return.
// Every setting (box weight `a`, on-court ridge/half-life/box-prior/weight, SIGMA, early widening, and fill) is chosen
// strictly from the seasons before each scored season (docs/adr/0002).
import { readFileSync } from "node:fs";
import type { DraftFile } from "../../src/lib/draft.ts";
import { fitV7BoxWeights, v7BoxRatings, V7_BOX, type V7BoxWeights, type WeightSeason } from "../../src/lib/box-weights.ts";
import { EARLY, fitSeason, phi, seasonRule, type FitRule, type SeedDropRule } from "../../src/lib/elo.ts";
import { onCourtRatings, onCourtWalk, type OnCourtRule, type OnCourtWalk } from "../../src/lib/on-court.ts";
import { mixed, modelInputs, scaled, type OnCourt } from "../../src/lib/inputs.ts";
import { parseBox, type BoxRatings, type SeasonBox } from "../../src/lib/players.ts";
import type { RosterRule } from "../../src/lib/roster-lineups.ts";
import { parseStints, type SeasonStints } from "../../src/lib/stints.ts";
import { V4 } from "../../src/lib/v4.ts";
import { V7 } from "../../src/lib/v7.ts";
import { loss, modelRows, type Row } from "../evaluate.ts";
import { callsOf, type Candidate, type Chosen, type Season } from "../past-seasons.ts";
import { fillChooserFor, pricedWith, withRoster } from "../roster-candidates.ts";

/** The settings: box weight, on-court rating rule/weight, SIGMA, and early widening. */
export type Settings = { a: number; onCourt: OnCourt; sigma: number; widen: number };
export type Search = { rules: readonly OnCourtRule[]; as: readonly number[]; weights: readonly number[] };

const describe = ({ a, onCourt, sigma, widen }: Settings, box = "box weights fitted to plus-minus") =>
  `${box}, counted at ${a.toFixed(2)}; on-court rating with ridge ${onCourt.ridge}, half-life ${onCourt.halfLife} days and box prior ${onCourt.boxPrior}, refitted every ${onCourt.refitEvery === 1 ? "game day" : `${onCourt.refitEvery} game days`}, at weight ${onCourt.weight.toFixed(2)}; SIGMA ${sigma}, early widening ${widen}`;

const SEARCH6: Search = {
  rules: [1500, 3000, 6000, 12000].flatMap((ridge) => [365, 730, 1460].flatMap((halfLife) => [1, 1.5, 2, 3].map((boxPrior) => ({ ridge, halfLife, boxPrior, refitEvery: 7 })))),
  as: Array.from({ length: 9 }, (_, i) => Number((0.08 + 0.04 * i).toFixed(2))),
  weights: Array.from({ length: 16 }, (_, i) => i / 50),
};

const draft = JSON.parse(readFileSync(new URL("../../src/data/draft.json", import.meta.url), "utf8")) as DraftFile;

/** Version 7's player-fit rule tweaks: veteran-level rookieNp with rookie-share-aware team prior softening. */
export const V7_ROOKIE = { rookieNp: 320, rookieTeamSoft: 6 } as const;
/** Version 7's preseason team-seed guard when recent lineups drop sharply below the opening 3-game roster. */
export const V7_SEED_DROP: SeedDropRule = { open: 3, window: 5, threshold: 0.6, shift: 0.7, soft: 2 };
/** Version 7's roster-lineup regular window: keep missing-minutes fill across all 10 games. */
export const V7_MISSED_MAX = 10;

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
  const weights = fitV7BoxWeights(seasons, V7_BOX);
  fittedWeights.push({ seasons: [...seasons], weights });
  return weights;
}

const v7Boxes = (seasons: readonly Season[]): Map<string, BoxRatings> =>
  v7BoxRatings(seasons.map((s) => ({ data: s.data, box: boxOf(s), stints: stintsOf(s) })), draft, V7_BOX, weightsFrom);

const v7Rule = (base: FitRule): FitRule => ({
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
    const boxes = v7Boxes(earlier);
    for (const season of earlier.slice(kept.seasons.length)) {
      const { data } = season;
      const own = inputs.get(data.season);
      if (!own?.players) throw new Error(`v7: season ${data.season} has no model inputs`);
      const { players } = own;
      const rule = v7Rule(seasonRule(own));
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

const LABEL = `per-100 era-centered pos+role box weights (ridge ${V7_BOX.posRidge}, hl ${V7_BOX.halfLife}, pseudo ${V7_BOX.pseudoMinutes}), rookieNp ${V7_ROOKIE.rookieNp}, rookieTeamSoft ${V7_ROOKIE.rookieTeamSoft}, seedDrop (${V7_SEED_DROP.open}/${V7_SEED_DROP.window}/${V7_SEED_DROP.threshold}/${V7_SEED_DROP.shift}/${V7_SEED_DROP.soft})`;
const chooseFillV7 = fillChooserFor(V7_MISSED_MAX);

export const priced = (earlier: readonly Season[], settings: Settings, roster: RosterRule): Chosen => ({
  settings: withRoster(describe(settings, LABEL), roster),
  price: (season) => {
    const all = [...earlier, season];
    const id = season.data.season;
    const own = modelInputs(all, draft, undefined, roster).get(id)!;
    const boxes = v7Boxes(all);
    const residual = settings.onCourt.weight ? onCourtRatings(all.map((s) => ({ data: s.data, stints: stintsOf(s) })), boxes, settings.onCourt).get(id) : undefined;
    const players = { ...own.players!, ...mixed(boxes.get(id)!, residual, settings.a, settings.onCourt.weight) };
    return callsOf(season.data, fitSeason(season.data, v7Rule(seasonRule(own)), { ...own, players }), settings.sigma, settings.widen);
  },
});

const fitted = searcher(SEARCH6);
const chosen: { earlier: readonly Season[]; settings: Settings }[] = [];
const settingsOf = (earlier: readonly Season[]): Settings => {
  const hit = chosen.find((c) => c.earlier.length === earlier.length && c.earlier.every((s, i) => s === earlier[i]));
  if (hit) return hit.settings;
  const found = chooseSettings(SEARCH6, fitted(earlier), earlier.length);
  chosen.push({ earlier: [...earlier], settings: found });
  return found;
};

/** Candidate files this one is also scored against (scripts/backtest-v5.ts): baseline V4 only. */
export const against: string[] = [];

/** The settings src/lib/v7.ts holds for the site, as this candidate's. */
export const ON_FILE: Settings = { a: V7.box.a, onCourt: V7.onCourt, sigma: V7.sigma, widen: V7.widen };

/** The settings string of ON_FILE, which `npm run backtest:v5` checks against the one chosen from every finished season. */
export const frozen = withRoster(describe(ON_FILE, LABEL), V7.roster);

const version7: Candidate = {
  name: "Version 7",
  choose: (earlier) => {
    const roster: RosterRule = { fill: chooseFillV7(earlier), regularMissedMax: V7_MISSED_MAX };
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

export default version7;
