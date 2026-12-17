import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { V8_BOX, v7BoxRatings } from "../src/lib/box-weights.ts";
import type { DraftFile } from "../src/lib/draft.ts";
import { compute, dayKey, phi, seasonRule, type Fit, type FitDay, type FitRule, type Game, type SeasonData } from "../src/lib/elo.ts";
import { mixed, modelInputs } from "../src/lib/inputs.ts";
import { onCourtRatings } from "../src/lib/on-court.ts";
import { parseBox } from "../src/lib/players.ts";
import type { RosterRule } from "../src/lib/roster-lineups.ts";
import { parseStints } from "../src/lib/stints.ts";
import { SITE } from "../src/lib/site.ts";
import { V8 } from "../src/lib/v8.ts";
import { V7_ROOKIE, V7_SEED_DROP } from "./candidates/v7.ts";
import { loss, modelRows, price } from "./evaluate.ts";
import { callsOf, changedByLaterResults, type Candidate, type Season } from "./past-seasons.ts";
import { callsOfV9, createV9Searcher, fitScales, fitV9ScalesFor, priceRowsV9, scaleByLikelihood, v9Priced, type V9SearchConfig } from "./v9-search.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string): unknown => {
  try {
    return JSON.parse(readFileSync(resolve(root, path), "utf8"));
  } catch {
    return undefined;
  }
};

function shortened(id: string, end: string): Season {
  const full = read(`src/data/games/${id}.json`) as SeasonData;
  const games = full.games.filter((g) => dayKey(g.t) < end);
  const ids = new Set(games.map((g) => g.id));
  const cut = (raw: unknown) =>
    typeof raw === "object" && raw !== null && "games" in raw && typeof raw.games === "object" && raw.games !== null
      ? { season: id, games: Object.fromEntries(Object.entries(raw.games).filter(([g]) => ids.has(g))) }
      : undefined;
  return {
    data: { ...full, games },
    box: cut(read(`src/data/box/${id}.json`)),
    preseason: read(`src/data/preseason/${id}.json`),
    injuries: read(`src/data/injuries/${id}.json`),
    nbaReports: read(`scripts/nba-reports-at-tip/${id}.json`),
    stints: cut(read(`scripts/stints/${id}.json`)),
  };
}

/** Deterministic Box-Muller standard normal generator for synthetic probit MLE tests. */
function makeRng(seed: number) {
  let s = seed >>> 0;
  const u = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s + 0.5) / 4294967296;
  };
  const norm = () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
  return { u, norm };
}

test("fitScales fits sigma strictly on k >= 5 (zero contamination from k < 5) and recovers separate k = 0 vs k = 1..4 widening", () => {
  const rng = makeRng(20261217);
  const nReg = 2500, nEarly = 600, nOpen = 300;
  const total = nReg + nEarly + nOpen;
  const e = new Float64Array(total);
  const y = new Uint8Array(total);
  const k = new Int32Array(total);

  // True data-generating scales: sigma = 3.0 for k >= 5, widen = 1.25 for k = 1..4, widen0 = 2.0 for k = 0.
  const trueSigma = 3.0, trueWiden = 1.25, trueWiden0 = 2.0;
  let at = 0;
  const push = (count: number, kVal: number, scale: number) => {
    for (let i = 0; i < count; i++, at++) {
      const margin = rng.norm() * 2.5;
      e[at] = margin;
      y[at] = margin + rng.norm() * scale > 0 ? 1 : 0;
      k[at] = kVal;
    }
  };
  push(nReg, 10, trueSigma);
  push(nEarly, 2, trueSigma * trueWiden);
  push(nOpen, 0, trueSigma * trueWiden0);

  const regIdxs = Int32Array.from({ length: nReg }, (_, i) => i);
  const early14Idxs = Int32Array.from({ length: nEarly }, (_, i) => nReg + i);
  const openIdxs = Int32Array.from({ length: nOpen }, (_, i) => nReg + nEarly + i);
  const allEarlyIdxs = Int32Array.from({ length: nEarly + nOpen }, (_, i) => nReg + i);

  const pooled = fitScales(e, y, k, { splitOpening: false, roundScales: false });
  const split = fitScales(e, y, k, { splitOpening: true, roundScales: false });

  const exactRegSigma = scaleByLikelihood(e, y, regIdxs, 1, 3.3);
  const biasedAllSigma = scaleByLikelihood(e, y, null, 1, 3.3);

  // 1. Both modes fit sigma strictly on k >= 5, matching exactRegSigma and differing from the biased all-games sigma.
  assert.ok(Math.abs(pooled.sigma - exactRegSigma) < 1e-12);
  assert.ok(Math.abs(split.sigma - exactRegSigma) < 1e-12);
  assert.ok(Math.abs(pooled.sigma - trueSigma) < 0.2, `regular sigma ${pooled.sigma} should be near ${trueSigma}`);
  assert.ok(biasedAllSigma > pooled.sigma + 0.1, `biased all-games sigma (${biasedAllSigma}) should exceed regular-only sigma (${pooled.sigma})`);

  // 2. Exact bucket isolation: flipping every k < 5 outcome must not change sigma by a single bit.
  const yMutEarly = y.slice();
  for (let i = nReg; i < total; i++) yMutEarly[i] = yMutEarly[i] ? 0 : 1;
  const mutEarlyFit = fitScales(e, yMutEarly, k, { splitOpening: true, roundScales: false });
  assert.equal(mutEarlyFit.sigma, split.sigma, "k < 5 outcomes must never affect fitted sigma");

  // 3. Exact k = 0 vs k = 1..4 isolation and recovery.
  assert.ok(Math.abs(pooled.widen - scaleByLikelihood(e, y, allEarlyIdxs, pooled.sigma, 1.2)) < 1e-12);
  assert.ok(Math.abs(split.widen - scaleByLikelihood(e, y, early14Idxs, split.sigma, 1.2)) < 1e-12);
  assert.ok(Math.abs(split.widen0! - scaleByLikelihood(e, y, openIdxs, split.sigma, split.widen)) < 1e-12);
  assert.ok(split.widen0! > split.widen + 0.3, `widen0 (${split.widen0}) should exceed widen (${split.widen})`);
  assert.ok(split.loss < pooled.loss, `split opening loss (${split.loss}) should beat pooled early loss (${pooled.loss})`);

  // Flipping k = 0 outcomes must not change sigma or k = 1..4 widen.
  const yMutOpen = y.slice();
  for (let i = nReg + nEarly; i < total; i++) yMutOpen[i] = yMutOpen[i] ? 0 : 1;
  const mutOpenFit = fitScales(e, yMutOpen, k, { splitOpening: true, roundScales: false });
  assert.equal(mutOpenFit.sigma, split.sigma, "k = 0 outcomes must not change sigma");
  assert.equal(mutOpenFit.widen, split.widen, "k = 0 outcomes must not change k = 1..4 widen");
  assert.notEqual(mutOpenFit.widen0, split.widen0, "k = 0 outcomes must change widen0");
});

test("scaleByLikelihood handles extreme upsets without clamping distortion", () => {
  // Include an extreme upset (e = +25, y = 0 => z = -8.33 at init s = 3) with positive net signed margin so a finite interior MLE exists.
  const e = Float64Array.from([25, ...Array(20).fill(3), ...Array(20).fill(-3)]);
  const y = Uint8Array.from([0, ...Array(20).fill(1), ...Array(20).fill(0)]);
  const s = scaleByLikelihood(e, y, null, 1, 3.0);
  const evalLoss = (scale: number) => {
    let t = 0;
    for (let i = 0; i < e.length; i++) t += loss(phi(e[i] / scale), y[i] as 0 | 1);
    return t;
  };
  assert.ok(Number.isFinite(s) && s > 5 && s < 20, `extreme upset should push interior MLE near ~9.6, got ${s}`);
  assert.ok(evalLoss(s) <= evalLoss(s * 1.001) + 1e-12 && evalLoss(s) <= evalLoss(s * 0.999) + 1e-12, "found true global minimum");
});

test("callsOfV9 and priceRowsV9 apply distinct k = 0, k = 1..4, and k >= 5 widening scales", () => {
  const TEAM = { name: "T", short: "T", color: "000000", alternateColor: "ffffff" };
  const fit: Fit = { r: { H: 2, A: 0 }, home: 1, v: new Map() };
  const games: Game[] = [0, 1, 2, 3, 4, 5].map((i) => ({
    id: `g${i}`, t: `2025-11-0${i + 1}T23:00:00Z`, home: "H", away: "A", hs: 100, as: 90, final: true, neutral: false, note: null,
  }));
  const data: SeasonData = { season: "2025-26", teams: { H: TEAM, A: TEAM }, games };
  const days: FitDay[] = games.map((g) => ({
    day: dayKey(g.t),
    games: [{ game: { ...g, hs: 100, as: 90 }, b2b: 0, lineup: { home: [], away: [] } }],
    before: fit,
    after: fit,
  }));
  // Expected margin = 3, sigma = 3, widen = 1.5, widen0 = 2.0:
  // g0 (k=0) -> Phi(3 / 6) = Phi(0.5); g1..g4 (k=1..4) -> Phi(3 / 4.5) = Phi(2/3); g5 (k=5) -> Phi(3 / 3) = Phi(1).
  const calls = callsOfV9(data, days, 3, 1.5, 2.0);
  assert.ok(Math.abs(calls.get("g0")!.p - phi(0.5)) < 1e-12);
  assert.ok(Math.abs(calls.get("g1")!.p - phi(2 / 3)) < 1e-12);
  assert.ok(Math.abs(calls.get("g4")!.p - phi(2 / 3)) < 1e-12);
  assert.ok(Math.abs(calls.get("g5")!.p - phi(1)) < 1e-12);

  // Without widen0, matches callsOf() and evaluate.ts price() identically.
  const plainV9 = callsOfV9(data, days, 3, 1.5);
  const plainOld = callsOf(data, days, 3, 1.5);
  for (const g of games) assert.equal(plainV9.get(g.id)!.p, plainOld.get(g.id)!.p, g.id);

  const rows = games.map((g, k) => ({ id: g.id, season: "2025-26", day: k, y: 1 as const, e: 3, hind: 3, k }));
  const scoredPlain = priceRowsV9(rows, 3, 1.5);
  const scoredOld = price(rows, 3, 1.5);
  assert.deepEqual(scoredPlain, scoredOld);
  const scoredSplit = priceRowsV9(rows, 3, 1.5, 2.0);
  assert.ok(Math.abs(scoredSplit[0].p - phi(0.5)) < 1e-12);
  assert.ok(Math.abs(scoredSplit[1].p - phi(2 / 3)) < 1e-12);
  assert.ok(Math.abs(scoredSplit[5].p - phi(1)) < 1e-12);
});

test("createV9Searcher evaluates actual roster lineups, exact shortlisted modelRows under seedDrop, and has zero look-ahead", () => {
  const draft = read("src/data/draft.json") as DraftFile;
  const early = shortened("2022-23", "2022-11-15");
  const small = shortened("2023-24", "2023-12-01");
  const roster: RosterRule = { fill: -0.45, regularMissedMax: 10 };
  const ruleOf = (base: FitRule): FitRule => ({
    ...base,
    seedDrop: V7_SEED_DROP,
    players: base.players ? { ...base.players, ...V7_ROOKIE } : base.players,
  });

  const config: V9SearchConfig = {
    draft,
    boxSpec: V8_BOX,
    ruleOf,
    shortlist: 3,
    splitOpening: true,
    search: {
      rules: [
        { ridge: 3000, halfLife: 365, boxPrior: 1.5, refitEvery: 7 },
        { ridge: 6000, halfLife: 365, boxPrior: 1.0, refitEvery: 7 },
      ],
      as: [0.16, 0.24],
      weights: [0, 0.14],
    },
  };

  const searcher = createV9Searcher(config);
  const withRosterRes = searcher.choose([early, small], roster);
  const withoutRosterRes = searcher.choose([early, small], undefined);

  // Coarse screening ran across all 2*2*2 = 8 grid entries, and exact modelRows evaluated <= shortlist (3).
  assert.equal(withRosterRes.screened, 8);
  assert.ok(withRosterRes.evaluatedExact >= 1 && withRosterRes.evaluatedExact <= 3, `expected <= 3 exact evals, got ${withRosterRes.evaluatedExact}`);
  assert.ok(withRosterRes.settings.widen0 !== undefined, "splitOpening fits separate widen0");

  // Roster lineups genuinely change the search objective vs V4 lineups.
  assert.notEqual(withRosterRes.loss, withoutRosterRes.loss, "roster lineups must produce distinct search loss from V4 lineups");

  // Reported winning loss must match a fresh, exact modelRows() evaluation under the winning settings + roster lineups.
  const s = withRosterRes.settings;
  const earlier = [early, small];
  const inputs = modelInputs(earlier, draft, undefined, roster);
  const boxes = v7BoxRatings(
    earlier.map((x) => ({
      data: x.data,
      box: parseBox(x.box, x.data.season),
      stints: x.stints ? parseStints(x.stints, x.data.season) : undefined,
    })),
    draft,
    V8_BOX,
  );
  const residuals = s.onCourt.weight
    ? onCourtRatings(
        earlier.map((x) => ({ data: x.data, stints: x.stints ? parseStints(x.stints, x.data.season) : undefined })),
        boxes,
        s.onCourt,
      )
    : undefined;
  const exactRows = earlier.flatMap((x) => {
    const id = x.data.season;
    const own = inputs.get(id)!;
    const ratings = mixed(boxes.get(id)!, residuals?.get(id), s.a, s.onCourt.weight).ratings;
    return modelRows(x.data, ruleOf(seasonRule(own)), { ...own, players: { ...own.players!, ratings } });
  });
  const directFit = fitScales(
    Float64Array.from(exactRows, (r) => r.e),
    Uint8Array.from(exactRows, (r) => r.y),
    Int32Array.from(exactRows, (r) => r.k),
    { splitOpening: true, roundScales: true, kMax: Int32Array.from(exactRows, (r) => r.kMax ?? r.k) },
  );
  assert.equal(s.sigma, directFit.sigma);
  assert.equal(s.widen, directFit.widen);
  assert.equal(s.widen0, directFit.widen0);
  assert.ok(Math.abs(withRosterRes.loss - directFit.loss) < 1e-12, `exact loss mismatch: ${withRosterRes.loss} vs ${directFit.loss}`);

  // Zero look-ahead when pricing the next season with v9Priced() and split opening widening.
  const cand: Candidate = {
    name: "V9 Search Helper Test Candidate",
    choose: (prev) => {
      const chosen = searcher.choose(prev, roster).settings;
      return v9Priced(config, "v9-test", prev, { ...chosen, onCourt: { ...chosen.onCourt, refitEvery: 1 } }, roster);
    },
  };
  assert.deepEqual(changedByLaterResults({ candidate: cand, earlier: [early], season: small, day: "2023-11-22" }), []);
});

test("F5: fitScales defaults sigma to 3.3 when zero rows have k >= earlyGames (zero early-game contamination)", () => {
  const e = Float64Array.from([2, -2, 2, -2, 2, -2]);
  const y = Uint8Array.from([1, 0, 1, 0, 0, 1]);
  const k = Int32Array.from([0, 1, 2, 3, 4, 2]);
  const allIdxs = Int32Array.from([0, 1, 2, 3, 4, 5]);
  const early14Idxs = Int32Array.from([1, 2, 3, 4, 5]);
  const openIdxs = Int32Array.from([0]);

  const pooled = fitScales(e, y, k, { splitOpening: false, roundScales: false });
  const split = fitScales(e, y, k, { splitOpening: true, roundScales: false });
  assert.equal(pooled.sigma, 3.3, "pooled mode must default sigma to 3.3 when regularIdxs is empty");
  assert.equal(split.sigma, 3.3, "splitOpening mode must default sigma to 3.3 when regularIdxs is empty");
  assert.ok(Math.abs(pooled.widen - scaleByLikelihood(e, y, allIdxs, 3.3, 1.2)) < 1e-12);
  assert.ok(Math.abs(split.widen - scaleByLikelihood(e, y, early14Idxs, 3.3, 1.2)) < 1e-12);
  assert.ok(Math.abs(split.widen0! - scaleByLikelihood(e, y, openIdxs, 3.3, split.widen)) < 1e-12);

  // Flipping every early outcome must never contaminate sigma.
  const yFlipped = Uint8Array.from(y, (v) => (v ? 0 : 1));
  const flipped = fitScales(e, yFlipped, k, { splitOpening: true, roundScales: false });
  assert.equal(flipped.sigma, 3.3, "flipping k < earlyGames outcomes must leave default sigma untouched");
  assert.notEqual(flipped.widen, split.widen);

  // Empty inputs default cleanly to sigma = 3.3, widen = 1, widen0 = 1, loss = 0.
  const empty = fitScales(new Float64Array(0), new Uint8Array(0), new Int32Array(0), { splitOpening: true, roundScales: false });
  assert.deepEqual(empty, { sigma: 3.3, widen: 1, widen0: 1, loss: 0 });
});

test("F6a: scaleByLikelihood and fitScales recover true unclamped MLE (~0.4708) without clamped scaleGolden collapse", () => {
  const e = Float64Array.from([3.5, ...Array(200).fill(0.3)]);
  const y = Uint8Array.from([0, ...Array(200).fill(1)]);
  const k = Int32Array.from(Array(201).fill(10));
  const idxs = Int32Array.from({ length: e.length }, (_, i) => i);

  const sNull = scaleByLikelihood(e, y, null, 1, 3.3);
  const sIdxs = scaleByLikelihood(e, y, idxs, 1, 3.3);
  const sUnit = scaleByLikelihood(e, y, null, 3.3, 1.0);
  const fit = fitScales(e, y, k, { roundScales: false });

  assert.equal(sNull, sIdxs);
  assert.equal(fit.sigma, sNull);
  assert.ok(Math.abs(sNull - 0.4708) < 1e-4, `expected true unclamped MLE ~0.4708, got ${sNull}`);
  assert.ok(Math.abs(sUnit * 3.3 - sNull) < 1e-6, `unit scaling mismatch: ${sUnit * 3.3} vs ${sNull}`);

  // Confirm sNull is the genuine local/global minimum of unclamped probit NLL, strictly beating collapsed 0.0385.
  const unclampedNll = (scale: number) => {
    let t = 0;
    for (let i = 0; i < e.length; i++) {
      const z = (y[i] ? 1 : -1) * (e[i] / scale);
      t += z < -25 ? 0.5 * z * z + Math.log(-z * Math.sqrt(2 * Math.PI)) : -Math.log(Math.max(1e-300, phi(z)));
    }
    return t;
  };
  assert.ok(unclampedNll(sNull) <= unclampedNll(sNull * 1.001) + 1e-12);
  assert.ok(unclampedNll(sNull) <= unclampedNll(sNull * 0.999) + 1e-12);
  assert.ok(unclampedNll(sNull) < unclampedNll(0.0385) - 100, "true MLE must massively beat clamped-collapse value 0.0385");
});

test("F6b: scaleByLikelihood drives large-margin separable buckets to MIN_SCALE (~0.01) instead of flat-tail Newton stop", () => {
  const e = Float64Array.from([21, -21, 21, -21]);
  const y = Uint8Array.from([1, 0, 1, 0]);
  const idxs = Int32Array.from([0, 1, 2, 3]);

  const sNull = scaleByLikelihood(e, y, null, 1, 3.3);
  const sIdxs = scaleByLikelihood(e, y, idxs, 1, 3.3);
  const sHuge = scaleByLikelihood(Float64Array.from([100, -100]), Uint8Array.from([1, 0]), null, 1, 3.3);
  assert.ok(Math.abs(sNull - 0.01) < 1e-6, `expected separable bucket to converge to MIN_SCALE ~0.01, got ${sNull}`);
  assert.equal(sNull, sIdxs);
  assert.ok(Math.abs(sHuge - 0.01) < 1e-6, `expected huge-margin separable bucket to converge to ~0.01, got ${sHuge}`);

  // All-wrong bucket drives cleanly to MAX_SCALE (1000), and all-zero margins keep init.
  const sWrong = scaleByLikelihood(Float64Array.from([-21, 21]), Uint8Array.from([1, 0]), null, 1, 3.3);
  assert.ok(Math.abs(sWrong - 1000) < 1e-4, `expected all-wrong bucket to converge to MAX_SCALE 1000, got ${sWrong}`);
  const sZero = scaleByLikelihood(Float64Array.from([0, 0, 0, 0]), Uint8Array.from([1, 0, 1, 0]), null, 1, 3.3);
  assert.equal(sZero, 3.3);
});

test("F7: unsorted earlier seasons produce bit-for-bit identical choose() and v9Priced() results", () => {
  const draft = read("src/data/draft.json") as DraftFile;
  const s22 = shortened("2022-23", "2022-11-15");
  const s23 = shortened("2023-24", "2023-12-01");
  const s24 = shortened("2024-25", "2024-11-15");
  const ruleOf = (base: FitRule): FitRule => ({
    ...base,
    seedDrop: V8.seedDrop,
    players: base.players ? { ...base.players, ...V8.rookie } : base.players,
  });
  const baseConfig: V9SearchConfig = {
    draft,
    boxSpec: V8_BOX,
    ruleOf,
    shortlist: 2,
    search: {
      rules: [
        { ridge: 3000, halfLife: 365, boxPrior: 1.5, refitEvery: 7 },
        { ridge: 6000, halfLife: 365, boxPrior: 1.0, refitEvery: 7 },
      ],
      as: [0.16, 0.24],
      weights: [0.14],
    },
  };

  // Fresh searchers with screening (gridSize 4 > shortlist 2): reversed input matches chronological bit-for-bit.
  const revInput = [s23, s22];
  const fwd = createV9Searcher(baseConfig).choose([s22, s23], V8.roster);
  const rev = createV9Searcher(baseConfig).choose(revInput, V8.roster);
  assert.deepEqual(rev, fwd, "reversed earlier seasons must match chronological settings and loss bit-for-bit");
  assert.deepEqual(revInput, [s23, s22], "choose() must not mutate caller's input array");

  // Exact-only mode (gridSize <= shortlist) and shared searcher cache reuse.
  const exactConfig: V9SearchConfig = { ...baseConfig, shortlist: Infinity };
  const shared = createV9Searcher(exactConfig);
  const sharedRev = shared.choose([s23, s22], V8.roster);
  const sharedFwd = shared.choose([s22, s23], V8.roster);
  const freshFwd = createV9Searcher(exactConfig).choose([s22, s23], V8.roster);
  assert.deepEqual(sharedRev, freshFwd);
  assert.deepEqual(sharedFwd, freshFwd);

  // v9Priced() with unsorted earlier seasons produces bit-for-bit identical game probabilities.
  const settings = { a: V8.box.a, onCourt: V8.onCourt, sigma: V8.sigma, widen: V8.widen };
  const callsFwd = v9Priced(baseConfig, "v9-test", [s22, s23], settings, V8.roster).price(s24);
  const callsRev = v9Priced(baseConfig, "v9-test", [s23, s22], settings, V8.roster).price(s24);
  assert.equal(callsRev.size, callsFwd.size);
  for (const [id, call] of callsFwd) assert.equal(callsRev.get(id)?.p, call.p, id);
});

test("F8: v9Priced() and createV9Searcher() match compute(modelInputs(...)) with maxPDiff === 0 when preseason totals are missing", () => {
  const draft = read("src/data/draft.json") as DraftFile;
  const s22 = shortened("2022-23", "2022-11-15");
  const s23NoPre: Season = { ...shortened("2023-24", "2023-12-01"), preseason: undefined };
  const s24NoPre: Season = { ...shortened("2024-25", "2024-11-15"), preseason: undefined };
  const ruleOf = (base: FitRule): FitRule => ({
    ...base,
    seedDrop: V8.seedDrop,
    players: base.players ? { ...base.players, ...V8.rookie } : base.players,
  });
  const config: V9SearchConfig = {
    draft,
    boxSpec: V8_BOX,
    ruleOf,
    shortlist: 2,
    search: {
      rules: [
        { ridge: 3000, halfLife: 365, boxPrior: 1.5, refitEvery: 7 },
        { ridge: 6000, halfLife: 365, boxPrior: 1.0, refitEvery: 7 },
      ],
      as: [0.16, 0.24],
      weights: [0.14],
    },
  };
  const siteSettings = {
    a: SITE.box!.a,
    onCourt: SITE.onCourt!,
    sigma: SITE.sigma,
    widen: SITE.widen,
    ...(SITE.widen0 !== undefined ? { widen0: SITE.widen0 } : {}),
  };
  const siteRoster = SITE.roster!;

  // 1. Non-vacuous check: V4 carry-over centres actually differ from live SITE carry-over centres on s23NoPre.
  const ref23 = modelInputs([s22, s23NoPre], draft, SITE.onCourt, siteRoster, SITE.box, SITE.rookie, SITE.seedDrop).get("2023-24")!;
  const v4Carry23 = modelInputs([s22, s23NoPre], draft, undefined, siteRoster).get("2023-24")!;
  const maxCentreDiff = Math.max(...Object.keys(s23NoPre.data.teams).map((a) => Math.abs((ref23.centres?.[a] ?? 0) - (v4Carry23.centres?.[a] ?? 0))));
  assert.ok(maxCentreDiff > 0.05, `expected non-trivial V4 vs SITE carry-over centre difference, got ${maxCentreDiff}`);

  // 2. Single missing preseason: v9Priced() matches compute(modelInputs(...)) with maxPDiff === 0.
  const refSite23 = compute(s23NoPre.data, ref23);
  const v9Calls23 = v9Priced(config, "site", [s22], siteSettings, siteRoster).price(s23NoPre);
  assert.equal(v9Calls23.size, refSite23.results.length);
  let maxPDiff23 = 0;
  for (const r of refSite23.results) maxPDiff23 = Math.max(maxPDiff23, Math.abs(r.p - v9Calls23.get(r.game.id)!.p));
  assert.equal(maxPDiff23, 0, `expected maxPDiff === 0 on s23NoPre, got ${maxPDiff23}`);

  // 3. Chained missing preseason across two consecutive seasons (s22 -> s23NoPre -> s24NoPre): maxPDiff === 0.
  const ref24 = modelInputs([s22, s23NoPre, s24NoPre], draft, SITE.onCourt, siteRoster, SITE.box, SITE.rookie, SITE.seedDrop).get("2024-25")!;
  const refSite24 = compute(s24NoPre.data, ref24);
  const v9Calls24 = v9Priced(config, "site", [s23NoPre, s22], siteSettings, siteRoster).price(s24NoPre);
  assert.equal(v9Calls24.size, refSite24.results.length);
  let maxPDiff24 = 0;
  for (const r of refSite24.results) maxPDiff24 = Math.max(maxPDiff24, Math.abs(r.p - v9Calls24.get(r.game.id)!.p));
  assert.equal(maxPDiff24, 0, `expected maxPDiff === 0 on chained s24NoPre, got ${maxPDiff24}`);

  // 4. createV9Searcher() on [s22, s23NoPre] matches direct modelRows() under full modelInputs() carry-over.
  const chosen = createV9Searcher(config).choose([s22, s23NoPre], siteRoster);
  const s = chosen.settings;
  const fullInputs = modelInputs([s22, s23NoPre], draft, s.onCourt, siteRoster, { a: s.a, v7: V8_BOX }, SITE.rookie, SITE.seedDrop);
  const directRows = [s22, s23NoPre].flatMap((season) => {
    const own = fullInputs.get(season.data.season)!;
    return modelRows(season.data, seasonRule(own), own);
  });
  const directFit = fitScales(
    Float64Array.from(directRows, (r) => r.e),
    Uint8Array.from(directRows, (r) => r.y),
    Int32Array.from(directRows, (r) => r.k),
    { roundScales: true },
  );
  assert.equal(s.sigma, directFit.sigma);
  assert.equal(s.widen, directFit.widen);
  assert.ok(Math.abs(chosen.loss - directFit.loss) < 1e-12, `searcher loss mismatch with missing preseason: ${chosen.loss} vs ${directFit.loss}`);
});

test("F9: rosterKey separates from: undefined from from: [] without cache collision", () => {
  const draft = read("src/data/draft.json") as DraftFile;
  const s22 = shortened("2022-23", "2022-11-15");
  const s23 = shortened("2023-24", "2023-12-01");
  const ruleOf = (base: FitRule): FitRule => ({
    ...base,
    seedDrop: V8.seedDrop,
    players: base.players ? { ...base.players, ...V8.rookie } : base.players,
  });
  const config: V9SearchConfig = {
    draft,
    boxSpec: V8_BOX,
    ruleOf,
    shortlist: 4,
    search: {
      rules: [{ ridge: 3000, halfLife: 365, boxPrior: 1.5, refitEvery: 7 }],
      as: [0.24],
      weights: [0.14],
    },
  };

  const rosterUndef: RosterRule = { fill: -0.45, regularMissedMax: 10 };
  const rosterEmpty: RosterRule = { fill: -0.45, regularMissedMax: 10, from: [] };

  const shared = createV9Searcher(config);
  const resUndef = shared.choose([s22, s23], rosterUndef);
  const resEmptyCached = shared.choose([s22, s23], rosterEmpty);
  const resEmptyFresh = createV9Searcher(config).choose([s22, s23], rosterEmpty);
  const resUndefAgain = shared.choose([s22, s23], rosterUndef);

  assert.notEqual(resUndef.loss, resEmptyFresh.loss, "from: undefined and from: [] must score distinctly");
  assert.deepEqual(resEmptyCached, resEmptyFresh, "from: [] must never collide with cached from: undefined bucket");
  assert.deepEqual(resUndefAgain, resUndef, "from: undefined bucket must remain intact after from: [] query");
});

test("F2a: fitScales, priceRowsV9, and callsOfV9 restrict widen0 to both-0 opening games (matching earlyWiden/playedPair)", () => {
  const TEAM = { name: "T", short: "T", color: "000000", alternateColor: "ffffff" };
  const fit: Fit = { r: { A: 2, B: 0, C: 0 }, home: 1, v: new Map() };
  // Game 0: A vs B (both at 0 played -> widen0).
  // Game 1: A vs C (A has 1, C has 0 -> asymmetric 1-vs-0 -> widen, NOT widen0).
  // Game 2: B vs C (both at 1 -> widen).
  const games: Game[] = [
    { id: "g0", t: "2025-11-01T23:00:00Z", home: "A", away: "B", hs: 100, as: 90, final: true, neutral: false, note: null },
    { id: "g1", t: "2025-11-02T23:00:00Z", home: "A", away: "C", hs: 100, as: 90, final: true, neutral: false, note: null },
    { id: "g2", t: "2025-11-03T23:00:00Z", home: "B", away: "C", hs: 100, as: 90, final: true, neutral: false, note: null },
  ];
  const data: SeasonData = { season: "2025-26", teams: { A: TEAM, B: TEAM, C: TEAM }, games };
  const days: FitDay[] = games.map((g) => ({
    day: dayKey(g.t),
    games: [{ game: { ...g, hs: 100, as: 90 }, b2b: 0, lineup: { home: [], away: [] } }],
    before: fit,
    after: fit,
  }));

  const calls = callsOfV9(data, days, 3, 1.5, 0.7);
  // g0 (A=0, B=0): expected = 3, mult = widen0 = 0.7 -> Phi(3 / 2.1)
  assert.ok(Math.abs(calls.get("g0")!.p - phi(3 / (3 * 0.7))) < 1e-12, "both-0 uses widen0");
  // g1 (A=1, C=0): expected = 3, mult = widen = 1.5 -> Phi(3 / 4.5)
  assert.ok(Math.abs(calls.get("g1")!.p - phi(3 / (3 * 1.5))) < 1e-12, "asymmetric 1-vs-0 uses widen, not widen0");
  // g2 (B=1, C=1): expected = 1, mult = widen = 1.5 -> Phi(1 / 4.5)
  assert.ok(Math.abs(calls.get("g2")!.p - phi(1 / (3 * 1.5))) < 1e-12, "both-1 uses widen");

  const rows = [
    { id: "g0", season: "2025-26", day: 0, y: 1 as const, e: 3, hind: 3, k: 0, kMax: 0 },
    { id: "g1", season: "2025-26", day: 1, y: 1 as const, e: 3, hind: 3, k: 0, kMax: 1 },
    { id: "g2", season: "2025-26", day: 2, y: 1 as const, e: 1, hind: 1, k: 1, kMax: 1 },
  ];
  const scored = priceRowsV9(rows, 3, 1.5, 0.7);
  assert.equal(scored[0].p, calls.get("g0")!.p);
  assert.equal(scored[1].p, calls.get("g1")!.p);
  assert.equal(scored[2].p, calls.get("g2")!.p);

  // fitScales with kMax isolates both-0 (kMax === 0) from asymmetric 0-vs-1 (k === 0, kMax === 1).
  const e = Float64Array.from([3, -3, 3, -3, 3, -3, 3, -3, 3, -3]);
  const y = Uint8Array.from([1, 0, 1, 0, 1, 0, 0, 1, 1, 0]);
  const k = Int32Array.from([0, 0, 0, 0, 1, 1, 2, 2, 5, 5]);
  const kMax = Int32Array.from([0, 0, 1, 1, 1, 1, 2, 2, 5, 5]);
  const fit1 = fitScales(e, y, k, { splitOpening: true, roundScales: false, kMax });
  // Flipping asymmetric 0-vs-1 row (index 2: 3 -> wrong) must affect widen, NEVER widen0 or sigma.
  const yFlipAsym = y.slice();
  yFlipAsym[2] = 0;
  const fit2 = fitScales(e, yFlipAsym, k, { splitOpening: true, roundScales: false, kMax });
  assert.equal(fit2.sigma, fit1.sigma, "asymmetric 0-vs-1 does not affect sigma");
  assert.equal(fit2.widen0, fit1.widen0, "asymmetric 0-vs-1 does not affect both-0 widen0");
  assert.notEqual(fit2.widen, fit1.widen, "asymmetric 0-vs-1 belongs to early widen bucket");
});

test("fitV9ScalesFor matches direct full modelInputs() carry-over and is invariant to season ordering", () => {
  const draft = read("src/data/draft.json") as DraftFile;
  const s22 = shortened("2022-23", "2022-11-15");
  const s23NoPre: Season = { ...shortened("2023-24", "2023-12-01"), preseason: undefined };
  const ruleOf = (base: FitRule): FitRule => ({
    ...base,
    seedDrop: V8.seedDrop,
    players: base.players ? { ...base.players, ...V8.rookie } : base.players,
  });
  const cfg = { draft, boxSpec: V8_BOX, ruleOf, splitOpening: true };
  const roster: RosterRule = { fill: -0.45, regularMissedMax: 10, phaseMinutes: true };
  const ratings = { a: V8.box.a, onCourt: { ...V8.onCourt, refitEvery: 7 } };

  const fwd = fitV9ScalesFor(cfg, [s22, s23NoPre], ratings, roster);
  const rev = fitV9ScalesFor(cfg, [s23NoPre, s22], ratings, roster);
  assert.deepEqual(rev, fwd, "fitV9ScalesFor must be invariant to season order");

  const fullInputs = modelInputs([s22, s23NoPre], draft, ratings.onCourt, roster, { a: ratings.a, v7: V8_BOX }, V8.rookie, V8.seedDrop);
  const directRows = [s22, s23NoPre].flatMap((s) => {
    const own = fullInputs.get(s.data.season)!;
    return modelRows(s.data, seasonRule(own), own);
  });
  const directFit = fitScales(
    Float64Array.from(directRows, (r) => r.e),
    Uint8Array.from(directRows, (r) => r.y),
    Int32Array.from(directRows, (r) => r.k),
    { splitOpening: true, roundScales: true, kMax: Int32Array.from(directRows, (r) => r.kMax ?? r.k) },
  );
  assert.equal(fwd.sigma, directFit.sigma);
  assert.equal(fwd.widen, directFit.widen);
  assert.equal(fwd.widen0, directFit.widen0);
  assert.ok(Math.abs(fwd.loss - directFit.loss) < 1e-12, `loss mismatch: ${fwd.loss} vs ${directFit.loss}`);
});
