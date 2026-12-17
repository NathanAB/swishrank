// Shared zero-look-ahead hyperparameter search helper for version 9+ candidates (docs/adr/0002).
// Lives outside scripts/candidates/ (like scripts/roster-candidates.ts) so candidate loaders do not treat it as a
// standalone Candidate. Fixes three search-harness flaws in scripts/candidates/v8.ts:
//  1) Runs the search on actual roster lineups (`modelInputs(earlier, draft, undefined, roster)`), not V4 lineups.
//  2) Replaces pure linear-superposition selection (which distorts nonlinear `seedDrop` and `gapValue`) with coarse
//     screening followed by exact `modelRows()` re-evaluation on the shortlisted `(rule, a, weight)` candidates.
//  3) Fits `sigma` strictly on regular games (`k >= EARLY.games`, default 5) instead of all games, and supports
//     separate opening-game (`kMax === 0`, both teams at 0 games) vs. early-season (`k < EARLY.games`, at least one team > 0) widening scales.
import { fitV7BoxWeights, v7BoxRatings, type V7BoxSpec, type V7BoxWeights, type WeightSeason } from "../src/lib/box-weights.ts";
import type { DraftFile } from "../src/lib/draft.ts";
import { EARLY, earlyWiden, expected, fitSeason, PARAMS, phi, seasonRule, seedCentres, type Abbr, type FitDay, type FitRule, type ModelInputs, type SeasonData, type SeasonInputs } from "../src/lib/elo.ts";
import { mixed, modelInputs, scaled, type OnCourt } from "../src/lib/inputs.ts";
import { onCourtRatings, onCourtWalk, type OnCourtRule, type OnCourtWalk } from "../src/lib/on-court.ts";
import { parseBox, type BoxRatings, type SeasonBox } from "../src/lib/players.ts";
import { parsePreseason, type Preseason } from "../src/lib/preseason.ts";
import type { RosterRule } from "../src/lib/roster-lineups.ts";
import { parseStints, type SeasonStints } from "../src/lib/stints.ts";
import { loss, type Row, type Scored } from "./evaluate.ts";
import type { Call, Calls, Chosen, Season } from "./past-seasons.ts";
import { withRoster } from "./roster-candidates.ts";

/** Search grid over on-court rules, box weights `a`, and on-court residual weights. */
export type V9Search = {
  rules: readonly OnCourtRule[];
  as: readonly number[];
  weights: readonly number[];
};

/** Fitted probit scales: `sigma` for `k >= earlyGames`, `widen` for early games, and optional `widen0` when both teams have 0 played games (`kMax === 0`). */
export type V9Scales = {
  sigma: number;
  widen: number;
  widen0?: number;
};

/** Full chosen model settings for version 9+ candidates. */
export type V9Settings = V9Scales & {
  a: number;
  onCourt: OnCourt;
};

/** Configuration for createV9Searcher() and v9Priced(). */
export type V9SearchConfig = {
  draft: Readonly<DraftFile>;
  boxSpec: V7BoxSpec;
  search: V9Search;
  /** Transforms `seasonRule(own)` with candidate-specific fit tweaks (e.g. rookieNp, rookieTeamSoft, seedDrop). */
  ruleOf: (base: FitRule) => FitRule;
  /** Top coarse-screened `(rule, a, weight)` candidates re-evaluated with exact `modelRows()` (default 24; `Infinity` evaluates the entire grid exactly). */
  shortlist?: number;
  /** Fit separate widening scales for both-0 opening games (`kMax === 0`, `widen0`) and remaining early games (`k < earlyGames`, `widen`). */
  splitOpening?: boolean;
  /** Early-season game threshold (defaults to `EARLY.games = 5`). */
  earlyGames?: number;
  /** Optional custom box-weight fitter (defaults to memoized `fitV7BoxWeights` under `boxSpec`). */
  weightsFrom?: (seasons: readonly WeightSeason[]) => V7BoxWeights;
};

export type V9SearchResult = {
  settings: V9Settings;
  loss: number;
  screened: number;
  evaluatedExact: number;
};

const A0 = 0.16;
const PROBE = 0.1;
const SQRT_2PI = Math.sqrt(2 * Math.PI);
const INV_SQRT_2PI = 1 / SQRT_2PI;
const MIN_SCALE = 0.01;
const MAX_SCALE = 1000;

const round = (x: number, places: number) => Number(x.toFixed(places));
const chronological = (seasons: readonly Season[]): Season[] => [...seasons].sort((a, b) => a.data.season.localeCompare(b.data.season));
const dayIndex = (first: string) => (day: string) => Math.round((Date.parse(day) - Date.parse(first)) / 86_400_000);

type PreseasonInfo = { abbrs: string[]; totals: Preseason | null; everyTotal: boolean };

function preseasonInfo(season: Season): PreseasonInfo {
  const abbrs = Object.keys(season.data.teams);
  const totals = season.preseason === undefined ? null : parsePreseason(season.preseason, season.data.season);
  const everyTotal = totals !== null && abbrs.every((a) => a in totals.totals);
  return { abbrs, totals, everyTotal };
}

function centresFor(info: PreseasonInfo, ownCentres: Record<Abbr, number> | undefined, prevLast: Record<Abbr, number> | undefined): Record<Abbr, number> | undefined {
  return prevLast && !info.everyTotal ? seedCentres(PARAMS.seed, info.abbrs, { preseason: info.totals, last: prevLast }) : ownCentres;
}

/** Runs `fitSeason()` once and returns both `modelRows()`-identical rows and the season's ending team parts for carry-over seeding. */
function rowsAndLast(data: SeasonData, rule: FitRule, inputs: SeasonInputs): { rows: Row[]; last: Record<Abbr, number> } {
  const days = fitSeason(data, rule, inputs);
  const last = days.at(-1)?.after.r ?? inputs.centres ?? {};
  if (!days.length) return { rows: [], last };
  const finalFit = days[days.length - 1].after;
  const index = dayIndex(days[0].day);
  const played: Record<string, number> = Object.fromEntries(Object.keys(data.teams).map((a) => [a, 0]));
  const rows: Row[] = [];
  for (const { day, games, before } of days) {
    for (const pg of games) {
      const g = pg.game;
      rows.push({
        id: g.id,
        season: data.season,
        day: index(day),
        y: g.hs > g.as ? 1 : 0,
        e: expected(before, pg),
        hind: expected(finalFit, pg),
        k: Math.min(played[g.home], played[g.away]),
        kMax: Math.max(played[g.home], played[g.away]),
      });
    }
    for (const { game: g } of games) {
      played[g.home]++;
      played[g.away]++;
    }
  }
  return { rows, last };
}

const parsedBox = new WeakMap<Season, SeasonBox>();
const boxOf = (s: Season): SeasonBox =>
  parsedBox.get(s) ?? parsedBox.set(s, s.box === undefined ? { season: s.data.season, games: {} } : parseBox(s.box, s.data.season)).get(s)!;

const parsedStints = new WeakMap<Season, SeasonStints | null>();
const stintsOf = (s: Season): SeasonStints | undefined => {
  if (!parsedStints.has(s)) parsedStints.set(s, s.stints === undefined ? null : parseStints(s.stints, s.data.season));
  return parsedStints.get(s) ?? undefined;
};

/** Inverse Mills ratio phi(z) / Phi(z), using the asymptotic continued fraction for deep negative tails. */
function inverseMills(z: number): number {
  if (z < -7) {
    const a = -z;
    return a + 1 / (a + 2 / (a + 3 / a));
  }
  const p = Math.max(1e-15, phi(z));
  return (INV_SQRT_2PI * Math.exp(-0.5 * z * z)) / p;
}

/** Exact unclamped probit negative log-likelihood `-log Phi(z)`, smooth and strictly unimodal in `log(s)` across all tails. */
function probitNll(z: number): number {
  if (z < -25) {
    const inv2 = 1 / (z * z);
    return 0.5 * z * z + Math.log(-z * SQRT_2PI) - Math.log(1 - inv2 + 3 * inv2 * inv2);
  }
  return z > 0 ? -Math.log1p(-phi(-z)) : -Math.log(Math.max(1e-300, phi(z)));
}

/** Golden-section fallback for minimizing exact unclamped 1D probit log-loss over `s = unit * exp(ls)`. */
function scaleGolden(e: Float64Array, y: Uint8Array, idxs: Int32Array | null, unit: number): number {
  const n = idxs ? idxs.length : e.length;
  const f = (ls: number) => {
    const invS = 1 / (unit * Math.exp(ls));
    let t = 0;
    if (idxs) {
      for (let j = 0; j < n; j++) {
        const i = idxs[j];
        t += probitNll((y[i] ? 1 : -1) * e[i] * invS);
      }
    } else {
      for (let i = 0; i < n; i++) t += probitNll((y[i] ? 1 : -1) * e[i] * invS);
    }
    return t;
  };
  let a = Math.log(MIN_SCALE), b = Math.log(MAX_SCALE);
  const gr = (Math.sqrt(5) - 1) / 2;
  let c = b - gr * (b - a), d = a + gr * (b - a), fc = f(c), fd = f(d);
  for (let it = 0; it < 80; it++) {
    if (fc <= fd) { b = d; d = c; fd = fc; c = b - gr * (b - a); fc = f(c); }
    else { a = c; c = d; fc = fd; d = a + gr * (b - a); fd = f(d); }
  }
  return Math.exp((a + b) / 2);
}

/**
 * Minimizes 1D probit log-loss over `s = unit * exp(ls)` on `idxs` (or all rows when `idxs === null`)
 * via damped Newton-Raphson with automatic golden-section fallback (exact to `< 1e-8`).
 */
export function scaleByLikelihood(e: Float64Array, y: Uint8Array, idxs: Int32Array | null, unit: number, init: number): number {
  const n = idxs ? idxs.length : e.length;
  if (n === 0) return init;
  let anyNonZero = false;
  if (idxs) {
    for (let j = 0; j < n; j++) {
      if (e[idxs[j]] !== 0) { anyNonZero = true; break; }
    }
  } else {
    for (let i = 0; i < n; i++) {
      if (e[i] !== 0) { anyNonZero = true; break; }
    }
  }
  if (!anyNonZero) return init;
  const lo = Math.log(MIN_SCALE), hi = Math.log(MAX_SCALE);
  let ls = Math.max(lo, Math.min(hi, Math.log(Math.max(MIN_SCALE, init))));
  let converged = false;
  for (let it = 0; it < 20; it++) {
    const invS = 1 / (unit * Math.exp(ls));
    let g = 0, h = 0;
    if (idxs) {
      for (let j = 0; j < n; j++) {
        const i = idxs[j], z = (y[i] ? 1 : -1) * e[i] * invS;
        const r = inverseMills(z);
        g += r * z;
        h += r * z * (z * (z + r) - 1);
      }
    } else {
      for (let i = 0; i < n; i++) {
        const z = (y[i] ? 1 : -1) * e[i] * invS;
        const r = inverseMills(z);
        g += r * z;
        h += r * z * (z * (z + r) - 1);
      }
    }
    if (!Number.isFinite(h) || h <= 1e-12) break;
    const rawStep = g / h;
    if (Math.abs(g) < 1e-8 && Math.abs(rawStep) < 1e-8) { converged = true; break; }
    const step = Math.max(-0.5, Math.min(0.5, rawStep));
    const next = Math.max(lo, Math.min(hi, ls - step));
    if (Math.abs(next - ls) < 1e-9) {
      ls = next;
      converged = (Math.abs(g) < 1e-6 && Math.abs(rawStep) < 1e-6) || ls === lo || ls === hi;
      break;
    }
    ls = next;
  }
  return converged ? Math.exp(ls) : scaleGolden(e, y, idxs, unit);
}

type ScaleBuckets = {
  regularIdxs: Int32Array | null;
  earlyIdxs: Int32Array | null;
  openIdxs: Int32Array | null;
  kMax?: Int32Array;
  earlyGames: number;
  splitOpening: boolean;
};

function buildScaleBuckets(k: Int32Array, earlyGames: number, splitOpening: boolean, kMax?: Int32Array): ScaleBuckets {
  const regList: number[] = [];
  const earlyList: number[] = [];
  const openList: number[] = [];
  for (let i = 0; i < k.length; i++) {
    if (k[i] >= earlyGames) regList.push(i);
    else if (splitOpening && (kMax ? kMax[i] === 0 : k[i] === 0)) openList.push(i);
    else earlyList.push(i);
  }
  return {
    regularIdxs: regList.length ? Int32Array.from(regList) : null,
    earlyIdxs: earlyList.length ? Int32Array.from(earlyList) : null,
    openIdxs: openList.length ? Int32Array.from(openList) : null,
    kMax,
    earlyGames,
    splitOpening,
  };
}

function fitScalesWithBuckets(e: Float64Array, y: Uint8Array, k: Int32Array, buckets: ScaleBuckets, roundScales: boolean): V9Scales & { loss: number } {
  const { regularIdxs, earlyIdxs, openIdxs, kMax, earlyGames, splitOpening } = buckets;
  const len = e.length;
  const sigmaRaw = regularIdxs ? scaleByLikelihood(e, y, regularIdxs, 1, 3.3) : 3.3;
  const sigma = roundScales ? round(sigmaRaw, 3) : sigmaRaw;
  const widenRaw = earlyIdxs ? scaleByLikelihood(e, y, earlyIdxs, sigma, 1.2) : 1;
  const widen = roundScales ? round(widenRaw, 2) : widenRaw;
  let widen0: number | undefined;
  if (splitOpening) {
    const widen0Raw = openIdxs ? scaleByLikelihood(e, y, openIdxs, sigma, widen) : widen;
    widen0 = roundScales ? round(widen0Raw, 2) : widen0Raw;
  }

  const invS = 1 / sigma;
  const invSw = 1 / (sigma * widen);
  const invS0 = widen0 !== undefined ? 1 / (sigma * widen0) : invSw;
  let total = 0;
  for (let i = 0; i < len; i++) {
    const isOpen = splitOpening && (kMax ? kMax[i] === 0 : k[i] === 0);
    const inv = k[i] >= earlyGames ? invS : isOpen ? invS0 : invSw;
    total += loss(phi(e[i] * inv), y[i] as 0 | 1);
  }
  return {
    sigma,
    widen,
    ...(widen0 !== undefined ? { widen0 } : {}),
    loss: len ? total / len : 0,
  };
}

/**
 * Fits probit scales by exact maximum likelihood on disjoint game-experience buckets:
 *  - `sigma` strictly on regular games `k >= earlyGames` (never polluted by `k < earlyGames`),
 *  - when `splitOpening` is false: `widen` strictly on `0 <= k < earlyGames`,
 *  - when `splitOpening` is true: `widen0` strictly on both-0 opening games (`kMax === 0` when `kMax` is provided,
 *    or `k === 0` otherwise) and `widen` strictly on the remaining `k < earlyGames` games (including asymmetric 0-vs-1).
 * Returns the fitted scales and the exact mean log loss over all rows under those scales.
 */
export function fitScales(
  e: Float64Array,
  y: Uint8Array,
  k: Int32Array,
  opts: { earlyGames?: number; splitOpening?: boolean; roundScales?: boolean; kMax?: Int32Array } = {},
): V9Scales & { loss: number } {
  const earlyGames = opts.earlyGames ?? EARLY.games;
  const splitOpening = opts.splitOpening ?? false;
  const roundScales = opts.roundScales ?? true;
  return fitScalesWithBuckets(e, y, k, buildScaleBuckets(k, earlyGames, splitOpening, opts.kMax), roundScales);
}

/** Prices rows using `earlyWiden`: `sigma` for `k >= earlyGames`, optional `widen0` only when both sides are at 0 (`kMax === 0`), and `widen` for remaining early games. */
export function priceRowsV9(rows: readonly Row[], sigma: number, widen = 1, widen0?: number, earlyGames = EARLY.games): Scored[] {
  const early = { games: earlyGames, widen, widen0 };
  return rows.map(({ e, hind, kMax, ...rest }) => {
    const mult = earlyWiden([rest.k, kMax ?? rest.k], early);
    return { ...rest, p: phi(e / (sigma * mult)), ph: phi(hind / sigma) };
  });
}

/**
 * Walk-forward calls for a fitted season supporting separate both-0 (`widen0`) vs. remaining early (`k < earlyGames`, `widen`)
 * widening, matching `earlyWiden(playedPair(log, game))` in `src/lib/elo.ts`. Identical to `callsOf()` when `widen0` is omitted or equals `widen`.
 */
export function callsOfV9(data: SeasonData, days: readonly FitDay[], sigma: number, widen = 1, widen0?: number, earlyGames = EARLY.games): Calls {
  const played = new Map<string, number>(Object.keys(data.teams).map((a) => [a, 0]));
  const count = (a: string) => played.get(a) ?? 0;
  const early = { games: earlyGames, widen, widen0 };
  const out = new Map<string, Call>();
  for (const { games, before } of days) {
    for (const pg of games) {
      const mult = earlyWiden([count(pg.game.home), count(pg.game.away)], early);
      out.set(pg.game.id, { p: phi(expected(before, pg) / (sigma * mult)), lineup: pg.lineup, values: before.v });
    }
    for (const { game: g } of games) {
      played.set(g.home, count(g.home) + 1);
      played.set(g.away, count(g.away) + 1);
    }
  }
  return out;
}

/** Human-readable settings string for tables and frozen checks. */
export function describeV9Settings({ a, onCourt, sigma, widen, widen0 }: V9Settings, boxLabel: string): string {
  const earlyDesc = widen0 !== undefined ? `opening widening ${widen0}, early widening ${widen}` : `early widening ${widen}`;
  return `${boxLabel}, counted at ${a.toFixed(2)}; on-court rating with ridge ${onCourt.ridge}, half-life ${onCourt.halfLife} days and box prior ${onCourt.boxPrior}, refitted every ${onCourt.refitEvery === 1 ? "game day" : `${onCourt.refitEvery} game days`}, at weight ${onCourt.weight.toFixed(2)}; SIGMA ${sigma}, ${earlyDesc}`;
}

const sameWeightSeason = (x: WeightSeason, y: WeightSeason) => x.data === y.data && x.box === y.box && x.stints === y.stints;

function memoWeights(spec: V7BoxSpec): (seasons: readonly WeightSeason[]) => V7BoxWeights {
  const cache: { seasons: readonly WeightSeason[]; weights: V7BoxWeights }[] = [];
  return (seasons) => {
    const hit = cache.find((f) => f.seasons.length === seasons.length && f.seasons.every((s, i) => sameWeightSeason(s, seasons[i])));
    if (hit) return hit.weights;
    const weights = fitV7BoxWeights(seasons, spec);
    cache.push({ seasons: [...seasons], weights });
    return weights;
  };
}

function rosterKey(roster: RosterRule | undefined): string {
  if (!roster) return "none";
  const fromKey = roster.from === undefined ? "*" : `[${roster.from.join(",")}]`;
  return `${roster.fill}|${roster.regularMissedMax ?? ""}|${roster.phaseMinutes ? "phase" : ""}|${fromKey}`;
}

type SeasonMeta = {
  data: SeasonData;
  own: ModelInputs;
  rule: FitRule;
  box: BoxRatings;
  preseason: PreseasonInfo;
};

type ExactEntry = { rows: Row[]; last: Record<Abbr, number> };

type CachedBucket = {
  seasons: Season[];
  meta: SeasonMeta[];
  zero: Row[][];
  zeroLast: Record<Abbr, number> | undefined;
  base: Row[][];
  baseLast: Record<Abbr, number> | undefined;
  rules: { walk: OnCourtWalk; residuals: BoxRatings[]; probe: Row[][]; probeLast: Record<Abbr, number> | undefined }[];
  /** Per-season exact modelRows + ending team parts cache keyed by `${seasonIdx}|${ruleOrZero}|${a}|${weight}`. */
  exactRows: Map<string, ExactEntry>;
};

/**
 * Builds a stateful, zero-look-ahead hyperparameter searcher for version 9+ candidates:
 *  - Prices search seasons with the actual `roster` lineups (`modelInputs(earlier, draft, undefined, roster)`).
 *  - Coarsely screens the `(rule, a, weight)` grid when larger than `shortlist`, then re-evaluates exact `modelRows()`
 *    on the shortlisted candidates (avoiding linear-superposition errors across nonlinear `seedDrop` and `gapValue`).
 *  - Fits `sigma` strictly on `k >= earlyGames` and optionally splits opening-game (`k === 0`) vs. early (`1..4`) widening.
 */
export function createV9Searcher(config: V9SearchConfig): {
  choose(earlier: readonly Season[], roster?: RosterRule): V9SearchResult;
  clear(): void;
} {
  const shortlistLimit = config.shortlist ?? 24;
  const splitOpening = config.splitOpening ?? false;
  const earlyGames = config.earlyGames ?? EARLY.games;
  const weightsFrom = config.weightsFrom ?? memoWeights(config.boxSpec);
  const buckets = new Map<string, CachedBucket>();

  const freshBucket = (): CachedBucket => ({
    seasons: [],
    meta: [],
    zero: [],
    zeroLast: undefined,
    base: [],
    baseLast: undefined,
    rules: config.search.rules.map((rule) => ({ walk: onCourtWalk(rule), residuals: [], probe: [], probeLast: undefined })),
    exactRows: new Map(),
  });

  const gridSize = config.search.rules.length * config.search.as.length * config.search.weights.length;
  const useScreen = gridSize > shortlistLimit;

  function ensureBucket(earlier: readonly Season[], roster: RosterRule | undefined): CachedBucket {
    const ordered = chronological(earlier);
    const key = rosterKey(roster);
    const existing = buckets.get(key);
    let kept = existing && ordered.every((s, i) => i >= existing.seasons.length || s === existing.seasons[i]) ? existing : undefined;
    if (!kept) {
      kept = freshBucket();
      buckets.set(key, kept);
    }
    if (kept.seasons.length >= ordered.length) return kept;

    // Strictly causal: `ordered` contains only seasons before the scored season, in chronological order, using actual `roster` lineups.
    const inputs = modelInputs(ordered, config.draft, undefined, roster);
    const boxes = v7BoxRatings(
      ordered.map((s) => ({ data: s.data, box: boxOf(s), stints: stintsOf(s) })),
      config.draft,
      config.boxSpec,
      weightsFrom,
    );
    for (const season of ordered.slice(kept.seasons.length)) {
      const { data } = season;
      const own = inputs.get(data.season);
      if (!own?.players) throw new Error(`v9-search: season ${data.season} has no model inputs`);
      const { players } = own;
      const rule = config.ruleOf(seasonRule(own));
      const box = boxes.get(data.season)!;
      const pre = preseasonInfo(season);
      kept.meta.push({ data, own, rule, box, preseason: pre });
      const run = (ratings: BoxRatings, prevLast: Record<Abbr, number> | undefined) =>
        rowsAndLast(data, rule, { ...own, centres: centresFor(pre, own.centres, prevLast), players: { ...players, ratings } });
      if (useScreen) {
        const z = run(scaled(box, 0), kept.zeroLast);
        kept.zero.push(z.rows);
        kept.zeroLast = z.last;
        const b = run(mixed(box, undefined, A0, 0).ratings, kept.baseLast);
        kept.base.push(b.rows);
        kept.baseLast = b.last;
      }
      const st = stintsOf(season);
      for (const r of kept.rules) {
        const residual = r.walk.next({ data, stints: st }, box);
        r.residuals.push(residual);
        if (useScreen) {
          const p = run(mixed(box, residual, A0, PROBE).ratings, r.probeLast);
          r.probe.push(p.rows);
          r.probeLast = p.last;
        }
      }
      kept.seasons.push(season);
    }
    return kept;
  }

  function exactRowsFor(kept: CachedBucket, n: number, ruleIdx: number, a: number, weight: number): Row[] {
    const out: Row[] = [];
    const rTag = weight === 0 ? "none" : String(ruleIdx);
    let prevLast: Record<Abbr, number> | undefined;
    for (let si = 0; si < n; si++) {
      const key = `${si}|${rTag}|${a}|${weight}`;
      let entry = kept.exactRows.get(key);
      if (!entry) {
        const { data, own, rule, box, preseason } = kept.meta[si];
        const residual = weight ? kept.rules[ruleIdx].residuals[si] : undefined;
        const ratings = mixed(box, residual, a, weight).ratings;
        entry = rowsAndLast(data, rule, {
          ...own,
          centres: centresFor(preseason, own.centres, prevLast),
          players: { ...own.players!, ratings },
        });
        kept.exactRows.set(key, entry);
      }
      prevLast = entry.last;
      for (let i = 0; i < entry.rows.length; i++) out.push(entry.rows[i]);
    }
    return out;
  }

  return {
    clear() {
      buckets.clear();
    },
    choose(earlier, roster) {
      if (!earlier.length) throw new Error("v9-search: choose() requires at least one earlier season");
      const ordered = chronological(earlier);
      const kept = ensureBucket(ordered, roster);
      const n = ordered.length;

      type Cand = { ruleIdx: number; a: number; weight: number; coarseLoss: number };
      let shortlist: Cand[];
      let screened = 0;

      if (!useScreen) {
        shortlist = [];
        for (let at = 0; at < config.search.rules.length; at++) {
          for (const a of config.search.as) for (const weight of config.search.weights) {
            shortlist.push({ ruleIdx: at, a, weight, coarseLoss: 0 });
          }
        }
        screened = shortlist.length;
      } else {
        const zero = kept.zero.slice(0, n).flat();
        const base = kept.base.slice(0, n).flat();
        const len = zero.length;
        const zE = Float64Array.from(zero, (r) => r.e);
        const dbE = Float64Array.from(zero, (r, i) => (base[i].e - r.e) / A0);
        const y = Uint8Array.from(zero, (r) => r.y);
        const kArr = Int32Array.from(zero, (r) => r.k);
        const kMaxArr = Int32Array.from(zero, (r) => r.kMax ?? r.k);
        const scaleBuckets = buildScaleBuckets(kArr, earlyGames, splitOpening, kMaxArr);
        const eBuf = new Float64Array(len);
        const dpE = new Float64Array(len);
        const all: Cand[] = [];
        const bestByRule: Cand[] = [];

        for (let at = 0; at < kept.rules.length; at++) {
          const probed = kept.rules[at].probe.slice(0, n).flat();
          for (let i = 0; i < len; i++) dpE[i] = (probed[i].e - base[i].e) / PROBE;
          let ruleBest: Cand | null = null;
          for (const a of config.search.as) for (const weight of config.search.weights) {
            for (let i = 0; i < len; i++) eBuf[i] = zE[i] + a * dbE[i] + weight * dpE[i];
            const fit = fitScalesWithBuckets(eBuf, y, kArr, scaleBuckets, true);
            const cand: Cand = { ruleIdx: at, a, weight, coarseLoss: fit.loss };
            all.push(cand);
            if (!ruleBest || cand.coarseLoss < ruleBest.coarseLoss) ruleBest = cand;
            screened++;
          }
          if (ruleBest) bestByRule.push(ruleBest);
        }
        all.sort((x, y) => x.coarseLoss - y.coarseLoss);
        bestByRule.sort((x, y) => x.coarseLoss - y.coarseLoss);

        // Keep top overall candidates plus top distinct-rule winners so nonlinear seedDrop cannot hide a rule's optimum.
        const picked = new Map<string, Cand>();
        const keyOf = (c: Cand) => `${c.weight === 0 ? -1 : c.ruleIdx}|${c.a}|${c.weight}`;
        const diverseCap = shortlistLimit >= 4 ? Math.min(Math.floor(shortlistLimit / 2), bestByRule.length) : 0;
        for (let i = 0; i < diverseCap; i++) {
          const c = bestByRule[i];
          const ck = keyOf(c);
          if (!picked.has(ck)) picked.set(ck, c);
        }
        for (const c of all) {
          if (picked.size >= shortlistLimit) break;
          const ck = keyOf(c);
          if (!picked.has(ck)) picked.set(ck, c);
        }
        shortlist = [...picked.values()];
      }

      let best: { settings: V9Settings; loss: number } | null = null;
      let evaluatedExact = 0;
      const seenExact = new Set<string>();
      for (const c of shortlist) {
        const ek = `${c.weight === 0 ? -1 : c.ruleIdx}|${c.a}|${c.weight}`;
        if (seenExact.has(ek)) continue;
        seenExact.add(ek);
        const rows = exactRowsFor(kept, n, c.ruleIdx, c.a, c.weight);
        const e = Float64Array.from(rows, (r) => r.e);
        const y = Uint8Array.from(rows, (r) => r.y);
        const kArr = Int32Array.from(rows, (r) => r.k);
        const kMaxArr = Int32Array.from(rows, (r) => r.kMax ?? r.k);
        const fit = fitScales(e, y, kArr, { earlyGames, splitOpening, roundScales: true, kMax: kMaxArr });
        evaluatedExact++;
        const settings: V9Settings = {
          a: c.a,
          onCourt: { ...config.search.rules[c.ruleIdx], weight: c.weight },
          sigma: fit.sigma,
          widen: fit.widen,
          ...(fit.widen0 !== undefined ? { widen0: fit.widen0 } : {}),
        };
        if (!best || fit.loss < best.loss) best = { settings, loss: fit.loss };
      }

      return { settings: best!.settings, loss: best!.loss, screened, evaluatedExact };
    },
  };
}

/**
 * Fits disjoint probit scales (`sigma` on `k >= earlyGames`, optional `widen0` on both-0 opening games `kMax === 0`,
 * and `widen` on remaining `k < earlyGames` games) for fixed `(a, onCourt)` settings on `earlier` seasons using
 * actual `roster` lineups, chronological ordering, and exact carry-over `centres` when preseason totals are missing.
 */
export function fitV9ScalesFor(
  config: Pick<V9SearchConfig, "draft" | "boxSpec" | "ruleOf" | "weightsFrom" | "earlyGames" | "splitOpening">,
  earlier: readonly Season[],
  ratings: { a: number; onCourt: OnCourt },
  roster: RosterRule | undefined,
): V9Scales & { loss: number } {
  const ordered = chronological(earlier);
  const earlyGames = config.earlyGames ?? EARLY.games;
  const splitOpening = config.splitOpening ?? false;
  if (!ordered.length) {
    return { sigma: 3.3, widen: 1, ...(splitOpening ? { widen0: 1 } : {}), loss: 0 };
  }
  const weightsFrom = config.weightsFrom ?? memoWeights(config.boxSpec);
  const baseInputs = modelInputs(ordered, config.draft, undefined, roster);
  const boxes = v7BoxRatings(
    ordered.map((s) => ({ data: s.data, box: boxOf(s), stints: stintsOf(s) })),
    config.draft,
    config.boxSpec,
    weightsFrom,
  );
  const residuals = ratings.onCourt.weight
    ? onCourtRatings(ordered.map((s) => ({ data: s.data, stints: stintsOf(s) })), boxes, ratings.onCourt)
    : undefined;
  const rows: Row[] = [];
  let prevLast: Record<Abbr, number> | undefined;
  for (const s of ordered) {
    const sid = s.data.season;
    const own = baseInputs.get(sid);
    if (!own?.players) throw new Error(`v9-search: season ${sid} has no model inputs`);
    const pre = preseasonInfo(s);
    const players = { ...own.players, ...mixed(boxes.get(sid)!, residuals?.get(sid), ratings.a, ratings.onCourt.weight) };
    const { rows: seasonRows, last } = rowsAndLast(s.data, config.ruleOf(seasonRule(own)), {
      ...own,
      centres: centresFor(pre, own.centres, prevLast),
      players,
    });
    prevLast = last;
    for (let i = 0; i < seasonRows.length; i++) rows.push(seasonRows[i]);
  }
  const e = Float64Array.from(rows, (r) => r.e);
  const y = Uint8Array.from(rows, (r) => r.y);
  const kArr = Int32Array.from(rows, (r) => r.k);
  const kMaxArr = Int32Array.from(rows, (r) => r.kMax ?? r.k);
  return fitScales(e, y, kArr, { earlyGames, splitOpening, roundScales: true, kMax: kMaxArr });
}

/** Prices the next season using version 9+ settings, actual roster lineups, and optional split opening widening. */
export function v9Priced(
  config: Pick<V9SearchConfig, "draft" | "boxSpec" | "ruleOf" | "weightsFrom" | "earlyGames">,
  boxLabel: string,
  earlier: readonly Season[],
  settings: V9Settings,
  roster: RosterRule,
): Chosen {
  const weightsFrom = config.weightsFrom ?? memoWeights(config.boxSpec);
  const earlyGames = config.earlyGames ?? EARLY.games;
  const orderedEarlier = chronological(earlier);
  return {
    settings: withRoster(describeV9Settings(settings, boxLabel), roster),
    price: (season) => {
      const all = chronological([...orderedEarlier, season]);
      const baseInputs = modelInputs(all, config.draft, undefined, roster);
      const boxes = v7BoxRatings(
        all.map((s) => ({ data: s.data, box: boxOf(s), stints: stintsOf(s) })),
        config.draft,
        config.boxSpec,
        weightsFrom,
      );
      const residuals = settings.onCourt.weight
        ? onCourtRatings(all.map((s) => ({ data: s.data, stints: stintsOf(s) })), boxes, settings.onCourt)
        : undefined;
      const targetIdx = all.indexOf(season);
      const preByIdx = new Map<number, PreseasonInfo>();
      const preOf = (idx: number) => {
        let info = preByIdx.get(idx);
        if (!info) {
          info = preseasonInfo(all[idx]);
          preByIdx.set(idx, info);
        }
        return info;
      };

      // Walk back only as far as carry-over seeding is needed (stops immediately at `targetIdx` when preseason totals are complete).
      let startIdx = targetIdx;
      while (startIdx > 0 && !preOf(startIdx).everyTotal) startIdx--;

      let prevLast: Record<Abbr, number> | undefined;
      let targetDays: FitDay[] = [];
      for (let idx = startIdx; idx <= targetIdx; idx++) {
        const s = all[idx];
        const sid = s.data.season;
        const own = baseInputs.get(sid)!;
        const players = { ...own.players!, ...mixed(boxes.get(sid)!, residuals?.get(sid), settings.a, settings.onCourt.weight) };
        const centres = centresFor(preOf(idx), own.centres, prevLast);
        const days = fitSeason(s.data, config.ruleOf(seasonRule(own)), { ...own, centres, players });
        if (idx === targetIdx) targetDays = days;
        else prevLast = days.at(-1)?.after.r ?? centres ?? {};
      }
      return callsOfV9(season.data, targetDays, settings.sigma, settings.widen, settings.widen0, earlyGames);
    },
  };
}
