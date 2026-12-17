import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { V8_BOX, v7BoxRatings } from "../src/lib/box-weights.ts";
import type { DraftFile } from "../src/lib/draft.ts";
import { dayKey, phi, seasonRule, type Fit, type FitDay, type FitRule, type Game, type SeasonData } from "../src/lib/elo.ts";
import { mixed, modelInputs } from "../src/lib/inputs.ts";
import { onCourtRatings } from "../src/lib/on-court.ts";
import { parseBox } from "../src/lib/players.ts";
import type { RosterRule } from "../src/lib/roster-lineups.ts";
import { parseStints } from "../src/lib/stints.ts";
import { V7_ROOKIE, V7_SEED_DROP } from "./candidates/v7.ts";
import { loss, modelRows, price } from "./evaluate.ts";
import { callsOf, changedByLaterResults, type Candidate, type Season } from "./past-seasons.ts";
import { callsOfV9, createV9Searcher, fitScales, priceRowsV9, scaleByLikelihood, v9Priced, type V9SearchConfig } from "./v9-search.ts";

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
    { splitOpening: true, roundScales: true },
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
