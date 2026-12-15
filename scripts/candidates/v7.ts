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

function scaleByLikelihood(e: Float64Array, y: Uint8Array, keep: Uint8Array | null, unit: number): number {
  const f = (ls: number) => {
    const s = unit * Math.exp(ls);
    let t = 0;
    for (let i = 0; i < e.length; i++) if (!keep || keep[i]) t += loss(phi(e[i] / s), y[i] as 0 | 1);
    return t;
  };
  let a = Math.log(0.01), b = Math.log(1000);
  const g = (Math.sqrt(5) - 1) / 2;
  let c = b - g * (b - a), d = a + g * (b - a), fc = f(c), fd = f(d);
  for (let i = 0; i < 80; i++) {
    if (fc < fd) { b = d; d = c; fd = fc; c = b - g * (b - a); fc = f(c); }
    else { a = c; c = d; fc = fd; d = a + g * (b - a); fd = f(d); }
  }
  return Math.exp((a + b) / 2);
}

const round = (x: number, places: number) => Number(x.toFixed(places));

function chooseSettings(search: Search, searched: Searched, n: number): Settings {
  const zero = searched.zero.slice(0, n).flat(), base = searched.base.slice(0, n).flat();
  const y = Uint8Array.from(zero, (r) => r.y), early = Uint8Array.from(zero, (r) => Number(r.k < EARLY.games));
  let best: { settings: Settings; loss: number } | null = null;
  for (let at = 0; at < searched.rules.length; at++) {
    const probed = searched.rules[at].probe.slice(0, n).flat();
    for (const a of search.as) for (const weight of search.weights) {
      const e = Float64Array.from(zero, (r, i) => r.e + (a / A0) * (base[i].e - r.e) + (weight / PROBE) * (probed[i].e - base[i].e));
      const sigma = round(scaleByLikelihood(e, y, null, 1), 3);
      const widen = round(scaleByLikelihood(e, y, early, sigma), 2);
      let t = 0;
      for (let i = 0; i < e.length; i++) t += loss(phi(e[i] / (sigma * (early[i] ? widen : 1))), y[i] as 0 | 1);
      const cand = { settings: { a, onCourt: { ...search.rules[at], weight }, sigma, widen }, loss: t / e.length };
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
