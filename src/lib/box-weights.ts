// A box rating whose stat weights are fitted to plus-minus, the way Basketball-Reference's Box Plus/Minus is fitted to
// regularized adjusted plus-minus (https://www.basketball-reference.com/about/bpm2.html): version 6's, which
// src/lib/inputs.ts modelInputs() reads when given a learned-box setting, and scripts/candidates/v5-bpm.ts scores.
// Version 5's box rating (src/lib/players.ts boxRatings) weighs a player's box score by Hollinger's Game Score; this
// one weighs the same 12 columns by a regression of each player's plus-minus rating on his per-36 box-score rates.
// Each season's weights come from the seasons before it alone; the first season on file, which is never scored, from
// itself (learnedBoxRatings).
import { finalDays, PARAMS, type SeasonData } from "./elo.ts";
import { topPick, yearsSinceDraft, type DraftFile } from "./draft.ts";
import { SECONDS_PER_POSSESSION } from "./on-court.ts";
import { PSEUDO_MINUTES, type Athlete, type BoxFallback, type BoxLine, type BoxRatings, type BoxVeteran, type SeasonBox } from "./players.ts";
import type { SeasonStints } from "./stints.ts";
import { V4 } from "./v4.ts";

/** The 12 columns a BoxLine holds after the athlete and his minutes, in its order. */
export const STATS = ["PTS", "FGM", "FGA", "FTM", "FTA", "OREB", "DREB", "AST", "STL", "BLK", "TO", "PF"] as const;
const K = STATS.length;
/** Game Score's weights in STATS order (src/lib/players.ts gameScore). */
export const GAME_SCORE = [1, 0.4, -0.7, 0.4, -0.4, 0.7, 0.3, 0.7, 1, 0.7, -1, -0.4];

/** The plus-minus fit the weights are regressed on: possessions of evidence pulling each player toward 0. */
export const TARGET_RIDGE = 3000;
/** Minutes a player needs over the seasons fitted to count in the regression, and in a season to count for the replacement level. */
export const MIN_MINUTES = 500;
/** The replacement level's percentile among player-seasons with MIN_MINUTES, as Game Score's REPLACEMENT is. */
const REPLACEMENT_PERCENTILE = 0.2;

/**
 * Weights fitted to plus-minus: `weights` per box-score count in STATS order, so a player's per-36 score is 36 times
 * his weighted counts over his minutes, in points per 100 possessions; `replacement`, the per-36 score a player with no
 * appearances starts from; `perGameScore`, how many of these units one per-36 point of Game Score is worth, by the
 * minutes-weighted regression of the score on Game Score, for version 4's top-three start. The rest describe the fit.
 */
export type BoxWeights = {
  weights: number[];
  intercept: number;
  replacement: number;
  perGameScore: number;
  /** Players in the regression, and their minutes-weighted R^2 against the plus-minus, with these weights and with Game Score's. */
  players: number;
  r2: number;
  gameScoreR2: number;
  /** The slope of plus-minus on per-36 Game Score in the same regression. */
  gameScoreSlope: number;
};

/** One season as the weights read it: games, box scores and play-by-play, parsed. */
export type WeightSeason = { data: SeasonData; box: SeasonBox; stints?: SeasonStints };

const usable = (s: SeasonStints["games"][string][number]) => s[0].length === 5 && s[1].length === 5 && s[2] > 0;

/**
 * Each player's plus-minus rating over `seasons`' final games: a ridge regression of every stint's margin per 100
 * possessions on the ten players and the home side (0 for neutral-site games), each stint weighted by its possessions,
 * every player pulled toward 0 with `ridge` possessions, no stint older than another counting less, and points as
 * scored. It is the regularized adjusted plus-minus Box Plus/Minus is fitted to, over the seasons given.
 */
export function plusMinus(seasons: readonly WeightSeason[], ridge = TARGET_RIDGE): Map<Athlete, { value: number; possessions: number }> {
  const index = new Map<Athlete, number>();
  const col = (a: Athlete) => index.get(a) ?? (index.set(a, index.size + 1), index.size);
  const cols: number[] = [], w: number[] = [], y: number[] = [], home: number[] = [];
  for (const { data, stints } of seasons) {
    if (!stints) continue;
    for (const { games } of finalDays(data)) for (const g of games) for (const s of stints.games[g.id] ?? []) {
      if (!usable(s)) continue;
      const poss = s[2] / SECONDS_PER_POSSESSION;
      for (const a of s[0]) cols.push(col(a));
      for (const a of s[1]) cols.push(col(a));
      w.push(poss);
      y.push((100 * (s[3] - s[4])) / poss);
      home.push(g.neutral ? 0 : 1);
    }
  }
  const m = w.length;
  const colsArr = Int32Array.from(cols);
  const wArr = Float64Array.from(w);
  const homeArr = Uint8Array.from(home);
  const n = index.size + 1;
  const diag = new Float64Array(n), rhs = new Float64Array(n), possessions = new Float64Array(n);
  for (let i = 0; i < m; i++) {
    const wi = wArr[i], wy = wi * y[i], o = 10 * i;
    if (homeArr[i]) { diag[0] += wi; rhs[0] += wy; }
    for (let p = 0; p < 5; p++) {
      const c = colsArr[o + p];
      diag[c] += wi; possessions[c] += wi; rhs[c] += wy;
    }
    for (let p = 5; p < 10; p++) {
      const c = colsArr[o + p];
      diag[c] += wi; possessions[c] += wi; rhs[c] -= wy;
    }
  }
  const lambda = (k: number) => (k === 0 ? 1e-3 : ridge);
  for (let k = 0; k < n; k++) diag[k] += lambda(k);
  const matvec = (v: Float64Array, out: Float64Array) => {
    out[0] = 1e-3 * v[0];
    for (let k = 1; k < n; k++) out[k] = ridge * v[k];
    for (let i = 0; i < m; i++) {
      const o = 10 * i, hi = homeArr[i];
      const c0 = colsArr[o], c1 = colsArr[o + 1], c2 = colsArr[o + 2], c3 = colsArr[o + 3], c4 = colsArr[o + 4];
      const c5 = colsArr[o + 5], c6 = colsArr[o + 6], c7 = colsArr[o + 7], c8 = colsArr[o + 8], c9 = colsArr[o + 9];
      const z = ((hi ? v[0] : 0) + v[c0] + v[c1] + v[c2] + v[c3] + v[c4] - v[c5] - v[c6] - v[c7] - v[c8] - v[c9]) * wArr[i];
      if (hi) out[0] += z;
      out[c0] += z; out[c1] += z; out[c2] += z; out[c3] += z; out[c4] += z;
      out[c5] -= z; out[c6] -= z; out[c7] -= z; out[c8] -= z; out[c9] -= z;
    }
  };
  const x = conjugateGradients(matvec, rhs, diag);
  return new Map([...index].map(([a, c]) => [a, { value: x[c], possessions: possessions[c] }]));
}

/** Solves M x = b for a symmetric positive definite M given by `matvec`, preconditioned by its diagonal. */
function conjugateGradients(matvec: (v: Float64Array, out: Float64Array) => void, b: Float64Array, diag: Float64Array): Float64Array {
  const n = b.length;
  const x = new Float64Array(n), r = Float64Array.from(b), z = new Float64Array(n), q = new Float64Array(n), Aq = new Float64Array(n);
  let bb = 0, rz = 0;
  for (let k = 0; k < n; k++) { bb += b[k] * b[k]; z[k] = r[k] / diag[k]; q[k] = z[k]; rz += r[k] * z[k]; }
  for (let it = 0; it < 5000; it++) {
    let rr = 0;
    for (let k = 0; k < n; k++) rr += r[k] * r[k];
    if (rr <= 1e-20 * bb) return x;
    matvec(q, Aq);
    let qa = 0;
    for (let k = 0; k < n; k++) qa += q[k] * Aq[k];
    const alpha = rz / qa;
    let rz2 = 0;
    for (let k = 0; k < n; k++) { x[k] += alpha * q[k]; r[k] -= alpha * Aq[k]; z[k] = r[k] / diag[k]; rz2 += r[k] * z[k]; }
    const beta = rz2 / rz;
    rz = rz2;
    for (let k = 0; k < n; k++) q[k] = z[k] + beta * q[k];
  }
  throw new Error("box-weights: the plus-minus fit did not converge");
}

/** Each season's players' minutes and summed counts in STATS order, one map a season of `seasons`. */
function totals(seasons: readonly WeightSeason[]): Map<Athlete, { minutes: number; counts: number[] }>[] {
  return seasons.map(({ box }) => {
    const out = new Map<Athlete, { minutes: number; counts: number[] }>();
    for (const sides of Object.values(box.games)) for (const lines of Object.values(sides)) for (const l of lines ?? []) {
      const t = out.get(l[0]) ?? out.set(l[0], { minutes: 0, counts: new Array<number>(K).fill(0) }).get(l[0])!;
      t.minutes += l[1];
      for (let k = 0; k < K; k++) t.counts[k] += l[k + 2];
    }
    return out;
  });
}

/** Weighted least squares with an intercept: the coefficients of `xs` and the intercept last, and the weighted R^2. */
function wls(xs: readonly number[][], ys: readonly number[], ws: readonly number[]): { beta: number[]; r2: number } {
  const p = xs[0].length + 1;
  const M = Array.from({ length: p }, () => new Array<number>(p).fill(0)), v = new Array<number>(p).fill(0);
  xs.forEach((row, i) => {
    const r = [...row, 1];
    for (let a = 0; a < p; a++) { v[a] += ws[i] * r[a] * ys[i]; for (let b = 0; b < p; b++) M[a][b] += ws[i] * r[a] * r[b]; }
  });
  const beta = solve(M, v);
  const sw = ws.reduce((t, x) => t + x, 0);
  const my = ys.reduce((t, y, i) => t + ws[i] * y, 0) / sw;
  let ssr = 0, sst = 0;
  xs.forEach((row, i) => {
    const fit = row.reduce((t, x, k) => t + x * beta[k], beta[p - 1]);
    ssr += ws[i] * (ys[i] - fit) ** 2;
    sst += ws[i] * (ys[i] - my) ** 2;
  });
  return { beta, r2: 1 - ssr / sst };
}

/** Gaussian elimination with partial pivoting. */
function solve(M: number[][], v: number[]): number[] {
  const n = v.length, A = M.map((r, i) => [...r, v[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    [A[c], A[piv]] = [A[piv], A[c]];
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / A[c][c];
      for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) x[r] = (A[r][n] - A[r].slice(r + 1, n).reduce((t, a, k) => t + a * x[r + 1 + k], 0)) / A[r][r];
  return x;
}

const per36 = (weights: readonly number[], t: { minutes: number; counts: number[] }) => (36 * t.counts.reduce((s, c, k) => s + c * weights[k], 0)) / t.minutes;

/**
 * Weights fitted on `seasons`: each player with MIN_MINUTES over them, his plusMinus() over them regressed on his per-36
 * rates of the 12 counts over them, with an intercept, weighted by his minutes. Box Plus/Minus fits a long-run
 * plus-minus to the same players' box scores over the same years in this way, with more inputs than these 12.
 */
export function fitBoxWeights(seasons: readonly WeightSeason[]): BoxWeights {
  const pm = plusMinus(seasons);
  const bySeason = totals(seasons);
  const all = new Map<Athlete, { minutes: number; counts: number[] }>();
  for (const season of bySeason) for (const [a, t] of season) {
    const s = all.get(a) ?? all.set(a, { minutes: 0, counts: new Array<number>(K).fill(0) }).get(a)!;
    s.minutes += t.minutes;
    for (let k = 0; k < K; k++) s.counts[k] += t.counts[k];
  }
  const rows = [...all].filter(([a, t]) => t.minutes >= MIN_MINUTES && pm.has(a));
  const ys = rows.map(([a]) => pm.get(a)!.value), ws = rows.map(([, t]) => t.minutes);
  const fitted = wls(rows.map(([, t]) => t.counts.map((c) => (36 * c) / t.minutes)), ys, ws);
  const weights = fitted.beta.slice(0, K);
  const gs = wls(rows.map(([, t]) => [per36(GAME_SCORE, t)]), ys, ws);
  const onGs = wls(rows.map(([, t]) => [per36(GAME_SCORE, t)]), rows.map(([, t]) => per36(weights, t)), ws);
  const seasonScores = bySeason.flatMap((season) => [...season.values()].filter((t) => t.minutes >= MIN_MINUTES).map((t) => per36(weights, t))).sort((x, y) => x - y);
  return {
    weights, intercept: fitted.beta[K],
    replacement: seasonScores[Math.floor(REPLACEMENT_PERCENTILE * seasonScores.length)],
    perGameScore: onGs.beta[0],
    players: rows.length, r2: fitted.r2, gameScoreR2: gs.r2, gameScoreSlope: gs.beta[0],
  };
}

/** A line's weighted counts. */
export const scoreOf = (weights: readonly number[], line: BoxLine) => weights.reduce((t, w, k) => t + w * line[k + 2], 0);

const epochDay = (day: string) => Date.parse(day) / 86_400_000;

/** Weights fitted on a run of seasons, oldest first: fitBoxWeights(), or a caller's that keeps its fits. */
export type WeightsFrom = (seasons: readonly WeightSeason[]) => BoxWeights;

/**
 * Every season's box ratings, by season id, as src/lib/players.ts boxRatings() works them out for Game Score, with
 * the counts weighed by fitted weights in place of Game Score: 36 * (S . w + L * PSEUDO_MINUTES / 36) / (M +
 * PSEUDO_MINUTES), minus the minutes-weighted mean of every player seen so far, where S and M are a player's counts
 * and minutes over every earlier appearance, each weighted by 0.5^(days since / PARAMS.players.halfLife). Each
 * season's weights are `weightsFrom` the seasons before it, and the first season's from itself alone, so the first
 * two share one fit; a season's weights then read its own and every earlier appearance. L is the weights'
 * replacement level, or for a rookie (src/lib/rookies.ts) picked first to third in `draft`, the season before's
 * minutes-weighted mean score plus version 4's topThree in Game Score points times the weights' perGameScore. The
 * athletes come in boxRatings()'s order.
 */
export function learnedBoxRatings(seasons: readonly WeightSeason[], draft: Readonly<DraftFile>, weightsFrom: WeightsFrom = fitBoxWeights): Map<string, BoxRatings> {
  const sorted = [...seasons].sort((x, y) => x.data.season.localeCompare(y.data.season));
  const halfLife = PARAMS.players.halfLife;
  let first: BoxWeights | undefined;
  const index = new Map<Athlete, number>();
  const S: number[][] = [], M: number[] = [], last: number[] = [], top: (number | null)[] = [];
  /** Each season's league counts and minutes, for a top-three pick's start. */
  const league: { minutes: number; counts: number[] }[] = [];
  const out = new Map<string, BoxRatings>();
  sorted.forEach(({ data, box }, si) => {
    const bw = si <= 1 ? (first ??= weightsFrom(sorted.slice(0, 1))) : weightsFrom(sorted.slice(0, si));
    const w = bw.weights;
    const days = finalDays(data);
    const linesOf = (id: string): BoxLine[][] => Object.values(box.games[id] ?? {}).flatMap((lines) => (lines ? [lines] : []));
    const playersOf = (id: string) => linesOf(id).flatMap((lines) => lines.map((l) => l[0]));
    const athletes = [...new Set([...days.flatMap(({ games }) => games.flatMap((g) => playersOf(g.id))), ...Object.keys(box.games).flatMap(playersOf)])];
    const priorAthletes = new Set<Athlete>(index.keys());
    const athleteSet = new Set<Athlete>(athletes);
    /** The season before his first one, for an unseen top-three pick, else null (strictly causal). */
    const topOf = (a: Athlete): number | null =>
      si > 0 && !priorAthletes.has(a) && topPick(draft, a, data.season) ? si - 1 : null;
    const levelOf = (t: number | null) => {
      const prev = t === null ? undefined : league[t];
      return prev && prev.minutes ? per36(w, prev) + V4.topThree * bw.perGameScore : bw.replacement;
    };
    const veterans = new Map<Athlete, BoxVeteran>();
    for (const [a, i] of index) {
      if (athleteSet.has(a)) continue;
      let g = 0;
      for (let k = 0; k < K; k++) g += S[i][k] * w[k];
      veterans.set(a, { g, M: M[i], last: last[i], L: levelOf(top[i]), shift: 0 });
    }
    const topPicks = new Set<Athlete>();
    if (si > 0) {
      for (const key of Object.keys(draft)) {
        const a = Number(key);
        if (Number.isFinite(a) && !priorAthletes.has(a) && !athleteSet.has(a) && topPick(draft, a, data.season)) topPicks.add(a);
      }
    }
    const snapshot = (now: number) => {
      const rel = new Float64Array(S.length);
      let sw = 0, sr = 0;
      for (let i = 0; i < S.length; i++) {
        const f = 0.5 ** ((now - last[i]) / halfLife), m = f * M[i];
        let g = 0;
        for (let k = 0; k < K; k++) g += S[i][k] * w[k];
        rel[i] = (36 * (f * g + (levelOf(top[i]) * PSEUDO_MINUTES) / 36)) / (m + PSEUDO_MINUTES);
        sw += m; sr += m * rel[i];
      }
      const mean = sw ? sr / sw : bw.replacement;
      return {
        vec: Float64Array.from(athletes, (a) => {
          const i = index.get(a);
          return (i === undefined ? levelOf(topOf(a)) : rel[i]) - mean;
        }),
        center: mean,
      };
    };
    const center = new Map<string, number>();
    const fallback: BoxFallback = {
      center,
      replLevel: bw.replacement,
      ...(si > 0 && topPicks.size ? { topLevel: levelOf(si - 1), topPicks } : {}),
      halfLife,
      pseudo: PSEUDO_MINUTES,
      ...(veterans.size ? { veterans } : {}),
    };
    const ratings: BoxRatings = { athletes, start: snapshot(days.length ? epochDay(days[0].day) : 0).vec, after: new Map(), fallback };
    const own = { minutes: 0, counts: new Array<number>(K).fill(0) };
    for (const { day, games } of days) {
      const now = epochDay(day);
      for (const g of games) for (const lines of linesOf(g.id)) for (const l of lines) {
        let i = index.get(l[0]);
        if (i === undefined) { i = S.length; index.set(l[0], i); S.push(new Array<number>(K).fill(0)); M.push(0); last.push(now); top.push(topOf(l[0])); }
        const f = 0.5 ** ((now - last[i]) / halfLife);
        for (let k = 0; k < K; k++) S[i][k] = f * S[i][k] + l[k + 2];
        M[i] = f * M[i] + l[1]; last[i] = now;
      }
      const snap = snapshot(now);
      ratings.after.set(day, snap.vec);
      center.set(day, snap.center);
    }
    for (const sides of Object.values(box.games)) for (const lines of Object.values(sides)) for (const l of lines ?? []) {
      own.minutes += l[1];
      for (let k = 0; k < K; k++) own.counts[k] += l[k + 2];
    }
    league.push(own);
    out.set(data.season, ratings);
  });
  return out;
}

/** Career-age box adjustment fitted strictly on earlier seasons' stints (`rookie: yr === 0`, `vet: max(0, yr - vetFrom)`). */
export type AgeCurveSpec = {
  /** Seasons since draft after which veteran decline accrues linearly (`Math.max(0, yr - vetFrom)`). */
  vetFrom: number;
  /** Ridge penalty (in stint possessions) shrinking both age coefficients toward 0. */
  ridge: number;
};

/** Version 7/8's box-rating specification: per-100 team possessions, per-season era centering, continuous position/role weights, box decay/shrinkage, and optional career-age curve. */
export type V7BoxSpec = {
  /** Ridge penalty on position/role interaction coefficients so they shrink toward the shared base weights. */
  posRidge: number;
  /** Include offensive-role (creation vs. finishing) interaction weights alongside position. */
  useRole: boolean;
  /** Half-life in days for decaying box-score counts and minutes (defaults to PARAMS.players.halfLife). */
  halfLife?: number;
  /** Pseudo-minutes pulling box ratings toward the starting level (defaults to PSEUDO_MINUTES). */
  pseudoMinutes?: number;
  /** Optional single-pass career-age adjustment for draft-year rookies and veterans past `vetFrom` seasons since draft. */
  ageCurve?: AgeCurveSpec;
};

/** Default version 7 box-weight settings (BPM 2.0-style continuous position + offensive role, per-100 team possessions, era-centered, 240-day half-life, 500 pseudo-minutes). */
export const V7_BOX: V7BoxSpec = { posRidge: 200_000, useRole: true, halfLife: 240, pseudoMinutes: 500 };

/** Version 8 box-weight settings: V7_BOX plus the zero-look-ahead two-parameter career-age curve (`rookie` and `years past 9`). */
export const V8_BOX: V7BoxSpec = { ...V7_BOX, ageCurve: { vetFrom: 9, ridge: 50_000 } };

/** Fitted version 7 box weights: feature vector weights, training-era mean score, 20th-percentile replacement offset below mean, and Game Score slope. */
export type V7BoxWeights = {
  beta: number[];
  meanS: number;
  replacementDelta: number;
  perGameScore: number;
};

/** Continuous BPM 2.0 position proxy in [0, 1] (0 = point guard, 1 = center) from a player's shares of on-court team stats. */
export function posFromShares(trbSh: number, stlSh: number, pfSh: number, astSh: number, blkSh: number): number {
  const raw = 2.13 + 8.668 * trbSh - 2.486 * stlSh + 0.992 * pfSh - 3.536 * astSh + 1.667 * blkSh;
  return (Math.max(1, Math.min(5, raw)) - 1) / 4;
}

/** Continuous offensive-role proxy in [0, 1] (0 = off-ball finisher, 1 = primary creator) from on-court assist and usage shares. */
export function roleFromShares(astSh: number, usgSh: number): number {
  return Math.max(0, Math.min(1, (2.2 * astSh + 1.8 * usgSh - 0.35) / 0.7));
}

function wlsRidge(xs: readonly number[][], ys: readonly number[], ws: readonly number[], ridgeFrom?: { from: number; lambda: number }): number[] {
  const p = xs[0].length + 1;
  const M = Array.from({ length: p }, () => new Array<number>(p).fill(0)), v = new Array<number>(p).fill(0);
  xs.forEach((row, i) => {
    const r = [...row, 1], wi = ws[i];
    for (let a = 0; a < p; a++) { v[a] += wi * r[a] * ys[i]; for (let b = 0; b < p; b++) M[a][b] += wi * r[a] * r[b]; }
  });
  if (ridgeFrom) for (let k = ridgeFrom.from; k < xs[0].length; k++) M[k][k] += ridgeFrom.lambda;
  return solve(M, v);
}

type GameTeamTotals = { min: number; poss: number; counts: number[] };
type SeasonBoxAgg = {
  byPlayer: Map<Athlete, { min: number; poss: number; counts: number[]; teamCounts: number[] }>;
  lgPer100: number[];
  gt: Map<string, GameTeamTotals>;
};

function seasonAggOf(box: SeasonBox): SeasonBoxAgg {
  const gt = new Map<string, GameTeamTotals>();
  for (const [gid, sides] of Object.entries(box.games)) for (const [abbr, lines] of Object.entries(sides)) {
    if (!lines?.length) continue;
    let min = 0;
    const counts = new Array<number>(K).fill(0);
    for (const l of lines) { min += l[1]; for (let k = 0; k < K; k++) counts[k] += l[k + 2]; }
    // Standard team possession estimate: FGA + 0.44 * FTA - OREB + TO.
    gt.set(`${gid}|${abbr}`, { min, poss: Math.max(counts[2] + 0.44 * counts[4] - counts[5] + counts[10], 1), counts });
  }
  const byPlayer = new Map<Athlete, { min: number; poss: number; counts: number[]; teamCounts: number[] }>();
  let lgPoss = 0;
  const lgCounts = new Array<number>(K).fill(0);
  for (const [gid, sides] of Object.entries(box.games)) for (const [abbr, lines] of Object.entries(sides)) {
    if (!lines?.length) continue;
    const tot = gt.get(`${gid}|${abbr}`)!, fiveMin = tot.min / 5;
    for (const l of lines) {
      const a = l[0], m = l[1], frac = m / fiveMin, pPoss = tot.poss * frac;
      let ag = byPlayer.get(a);
      if (!ag) { ag = { min: 0, poss: 0, counts: new Array<number>(K).fill(0), teamCounts: new Array<number>(K).fill(0) }; byPlayer.set(a, ag); }
      ag.min += m; ag.poss += pPoss; lgPoss += pPoss;
      for (let k = 0; k < K; k++) { ag.counts[k] += l[k + 2]; ag.teamCounts[k] += tot.counts[k] * frac; lgCounts[k] += l[k + 2]; }
    }
  }
  return { byPlayer, lgPer100: lgPoss > 0 ? lgCounts.map((c) => (100 * c) / lgPoss) : new Array<number>(K).fill(0), gt };
}

const posOfAgg = (c: readonly number[], tc: readonly number[]) =>
  posFromShares((c[5] + c[6]) / Math.max(tc[5] + tc[6], 1), c[8] / Math.max(tc[8], 1), c[11] / Math.max(tc[11], 1), c[7] / Math.max(tc[7], 1), c[9] / Math.max(tc[9], 1));

const roleOfAgg = (c: readonly number[], tc: readonly number[]) =>
  roleFromShares(c[7] / Math.max(tc[7], 1), (c[2] + 0.44 * c[4] + c[10]) / Math.max(tc[2] + 0.44 * tc[4] + tc[10], 1));

const v7Feat = (rate: readonly number[], pos: number, role: number, useRole: boolean): number[] =>
  useRole ? [...rate, ...rate.map((x) => x * pos), pos, ...rate.map((x) => x * role), role] : [...rate, ...rate.map((x) => x * pos), pos];

/**
 * Fits version 7 box weights on `seasons`: each training season's per-100 team-possession counts are centered against
 * that season's league mean before pooling across seasons (eliminating multi-year era drift), with BPM 2.0-style
 * continuous position and optional offensive-role interactions shrunk toward shared weights by `spec.posRidge`.
 */
export function fitV7BoxWeights(seasons: readonly WeightSeason[], spec: V7BoxSpec = V7_BOX, aggs?: readonly SeasonBoxAgg[]): V7BoxWeights {
  const pm = plusMinus(seasons);
  const seasonAggs = aggs ?? seasons.map((s) => seasonAggOf(s.box));
  const acc = new Map<Athlete, { wSum: number; rateSum: number[]; counts: number[]; teamCounts: number[]; min: number }>();
  for (const sa of seasonAggs) {
    const lg = sa.lgPer100;
    for (const [a, ag] of sa.byPlayer) {
      const r = ag.counts.map((c, k) => (100 * c) / ag.poss - lg[k]);
      let cur = acc.get(a);
      if (!cur) { cur = { wSum: 0, rateSum: new Array<number>(K).fill(0), counts: new Array<number>(K).fill(0), teamCounts: new Array<number>(K).fill(0), min: 0 }; acc.set(a, cur); }
      cur.wSum += ag.min; cur.min += ag.min;
      for (let k = 0; k < K; k++) { cur.rateSum[k] += ag.min * r[k]; cur.counts[k] += ag.counts[k]; cur.teamCounts[k] += ag.teamCounts[k]; }
    }
  }
  const rows = [...acc].filter(([a, cur]) => cur.min >= MIN_MINUTES && pm.has(a));
  const xs = rows.map(([, cur]) => v7Feat(cur.rateSum.map((s) => s / cur.wSum), posOfAgg(cur.counts, cur.teamCounts), roleOfAgg(cur.counts, cur.teamCounts), spec.useRole));
  const ws = rows.map(([, cur]) => cur.min);
  const beta = wlsRidge(xs, rows.map(([a]) => pm.get(a)!.value), ws, { from: K, lambda: spec.posRidge }).slice(0, -1);
  const scoreFeat = (f: readonly number[]) => f.reduce((s, x, k) => s + x * beta[k], 0);
  const onGs = wlsRidge(
    rows.map(([, cur]) => [(36 * cur.counts.reduce((s, c, k) => s + c * GAME_SCORE[k], 0)) / cur.min]),
    xs.map(scoreFeat),
    ws,
  );
  const deltas: number[] = [];
  let lastMeanS = 0;
  for (const sa of seasonAggs) {
    const lg = sa.lgPer100;
    const scores: number[] = [];
    let sw = 0, sr = 0;
    for (const ag of sa.byPlayer.values()) {
      const s = scoreFeat(v7Feat(ag.counts.map((c, k) => (100 * c) / ag.poss - lg[k]), posOfAgg(ag.counts, ag.teamCounts), roleOfAgg(ag.counts, ag.teamCounts), spec.useRole));
      sw += ag.min; sr += ag.min * s;
      if (ag.min >= MIN_MINUTES) scores.push(s);
    }
    if (sw > 0) {
      lastMeanS = sr / sw;
      for (const x of scores) deltas.push(x - lastMeanS);
    }
  }
  deltas.sort((x, y) => x - y);
  return {
    beta,
    meanS: lastMeanS,
    replacementDelta: deltas.length ? deltas[Math.floor(REPLACEMENT_PERCENTILE * deltas.length)] : 0,
    perGameScore: onGs[0],
  };
}

/** Weights fitted on a run of seasons under version 7's box spec, oldest first. */
export type V7WeightsFrom = (seasons: readonly WeightSeason[], spec: V7BoxSpec, aggs?: readonly SeasonBoxAgg[]) => V7BoxWeights;

/** Serializable prefix state of v7BoxRatings() right after the finished seasons, for resuming on the current season. */
export type V7BoxPrefix = {
  ratings: Map<string, BoxRatings>;
  nextWeights: V7BoxWeights;
  nextAgeCoefs: [number, number];
  index: [Athlete, number][];
  S: number[][];
  C: number[][];
  T: number[][];
  P: number[];
  M: number[];
  last: number[];
  startMode: ("top" | "reg")[];
  prevLg: number[] | null;
  seasonCount: number;
};

type AgeNormalEq = { M: number[][]; rhs: number[] };

const emptyAgeEq = (): AgeNormalEq => ({ M: Array.from({ length: 4 }, () => [0, 0, 0, 0]), rhs: [0, 0, 0, 0] });

function ageShiftOf(draft: Readonly<DraftFile>, athlete: Athlete, season: string, ageCurve: AgeCurveSpec, coefs: readonly [number, number]): number {
  const yr = yearsSinceDraft(draft, athlete, season);
  if (yr === null) return 0;
  return (yr === 0 ? coefs[0] : 0) + Math.max(0, yr - ageCurve.vetFrom) * coefs[1];
}

/** Accumulates one finished season's usable stints against its unshifted pre-game box ratings into the 4x4 career-age normal equations. */
function accumulateAgeStints(
  eq: AgeNormalEq,
  season: WeightSeason,
  base: BoxRatings,
  draft: Readonly<DraftFile>,
  ageCurve: AgeCurveSpec,
): void {
  const { data, stints } = season;
  if (!stints) return;
  const athIdx = new Map<Athlete, number>(base.athletes.map((a, i) => [a, i]));
  const yrCache = new Map<Athlete, number | null>();
  const yrOf = (a: Athlete) => {
    let y = yrCache.get(a);
    if (y === undefined) { y = yearsSinceDraft(draft, a, data.season); yrCache.set(a, y); }
    return y;
  };
  let prev = base.start;
  const row = [1, 0, 0, 0];
  for (const { day, games } of finalDays(data)) {
    for (const g of games) {
      row[0] = g.neutral ? 0 : 1;
      for (const s of stints.games[g.id] ?? []) {
        if (!usable(s)) continue;
        const poss = s[2] / SECONDS_PER_POSSESSION;
        const y = (100 * (s[3] - s[4])) / poss;
        let db = 0, dr = 0, dv = 0;
        for (let k = 0; k < 5; k++) {
          const ph = s[0][k], pa = s[1][k];
          const ih = athIdx.get(ph), ia = athIdx.get(pa);
          db += (ih !== undefined ? prev[ih] : 0) - (ia !== undefined ? prev[ia] : 0);
          const yh = yrOf(ph), ya = yrOf(pa);
          if (yh === 0) dr += 1;
          if (ya === 0) dr -= 1;
          if (yh !== null && yh > ageCurve.vetFrom) dv += yh - ageCurve.vetFrom;
          if (ya !== null && ya > ageCurve.vetFrom) dv -= ya - ageCurve.vetFrom;
        }
        row[1] = db; row[2] = dr; row[3] = dv;
        for (let a = 0; a < 4; a++) {
          const wa = poss * row[a];
          if (!wa) continue;
          eq.rhs[a] += wa * y;
          for (let b = 0; b < 4; b++) eq.M[a][b] += wa * row[b];
        }
      }
    }
    prev = base.after.get(day) ?? prev;
  }
}

/** Solves ridge-penalized career-age box-unit shifts `[rookie, perVetYear]` from earlier seasons' accumulated normal equations. */
function solveAgeCoefs(eq: AgeNormalEq, ageCurve: AgeCurveSpec | undefined): [number, number] {
  if (!ageCurve || eq.M[0][0] <= 0 || eq.M[1][1] <= 1e-6) return [0, 0];
  const M = eq.M.map((r) => r.slice());
  M[2][2] += ageCurve.ridge;
  M[3][3] += ageCurve.ridge;
  const beta = solve(M, eq.rhs);
  if (!beta.every((x) => Number.isFinite(x)) || beta[1] <= 0.2) return [0, 0];
  return [beta[2] / beta[1], beta[3] / beta[1]];
}

function runV7Season(
  data: SeasonData,
  box: SeasonBox,
  si: number,
  model: V7BoxWeights,
  agg: SeasonBoxAgg,
  lgForGame: number[],
  draft: Readonly<DraftFile>,
  spec: V7BoxSpec,
  state: { index: Map<Athlete, number>; S: number[][]; C: number[][]; T: number[][]; P: number[]; M: number[]; last: number[]; startMode: ("top" | "reg")[] },
  ageCoefs: readonly [number, number] = [0, 0],
  keepBase = false,
): { ratings: BoxRatings; base?: BoxRatings } {
  const { index, S, C, T, P, M, last, startMode } = state;
  const halfLife = spec.halfLife ?? PARAMS.players.halfLife;
  const pseudo = spec.pseudoMinutes ?? PSEUDO_MINUTES;
  const beta = model.beta;
  const days = finalDays(data);
  const linesOf = (id: string): BoxLine[][] => Object.values(box.games[id] ?? {}).flatMap((ls) => (ls ? [ls] : []));
  const playersOf = (id: string) => linesOf(id).flatMap((ls) => ls.map((l) => l[0]));
  const athletes = [...new Set([...days.flatMap(({ games }) => games.flatMap((g) => playersOf(g.id))), ...Object.keys(box.games).flatMap(playersOf)])];
  const gt = agg.gt;
  const replLevel = model.meanS + model.replacementDelta;
  const topLevel = model.meanS + V4.topThree * model.perGameScore;
  // Strictly causal: depends only on athletes seen in earlier seasons (`priorAthletes`) and `draft`, never future box scores.
  const priorAthletes = new Set<Athlete>(index.keys());
  const athleteSet = new Set<Athlete>(athletes);
  const isTop = (a: Athlete) => si > 0 && !priorAthletes.has(a) && topPick(draft, a, data.season);
  const useRole = spec.useRole;
  const ageCurve = spec.ageCurve;
  const hasAge = Boolean(ageCurve && (ageCoefs[0] !== 0 || ageCoefs[1] !== 0));
  const shiftOf = (a: Athlete) => (hasAge && ageCurve ? ageShiftOf(draft, a, data.season, ageCurve, ageCoefs) : 0);
  const shiftOfIdx: number[] = hasAge ? new Array<number>(C.length).fill(0) : [];
  if (hasAge) for (const [a, idx] of index) shiftOfIdx[idx] = shiftOf(a);

  // Frozen start-of-season fallback data for players absent from `athletes` (e.g. stint-before-box or stint-only).
  const veterans = new Map<Athlete, BoxVeteran>();
  for (const [a, i] of index) {
    if (athleteSet.has(a)) continue;
    const L = startMode[i] === "top" ? topLevel : replLevel;
    let rawScore = L;
    if (P[i] > 0) {
      const pos = posOfAgg(C[i], T[i]);
      const role = useRole ? roleOfAgg(C[i], T[i]) : 0;
      const siRow = S[i];
      const invP = 100 / P[i];
      rawScore = pos * beta[24] + (useRole ? role * beta[37] : 0);
      for (let k = 0; k < K; k++) {
        const rk = siRow[k] * invP;
        rawScore += rk * (beta[k] + pos * beta[12 + k] + (useRole ? role * beta[25 + k] : 0));
      }
    }
    veterans.set(a, { rawScore, M: M[i], P: P[i], last: last[i], L, shift: hasAge ? shiftOfIdx[i] : 0 });
  }
  const topPicks = new Set<Athlete>();
  if (si > 0) {
    for (const key of Object.keys(draft)) {
      const a = Number(key);
      if (Number.isFinite(a) && !priorAthletes.has(a) && !athleteSet.has(a) && topPick(draft, a, data.season)) topPicks.add(a);
    }
  }
  let ageShifts: Map<Athlete, number> | undefined;
  if (hasAge && ageCurve) {
    ageShifts = new Map<Athlete, number>();
    for (const key of Object.keys(draft)) {
      const a = Number(key);
      if (!Number.isFinite(a) || athleteSet.has(a) || priorAthletes.has(a)) continue;
      const sh = ageShiftOf(draft, a, data.season, ageCurve, ageCoefs);
      if (sh !== 0) ageShifts.set(a, sh);
    }
  }

  const snapshot = (now: number): { shifted: Float64Array; base?: Float64Array; center: number } => {
    const rel = new Float64Array(C.length);
    let sw = 0, sr = 0, srAge = 0;
    for (let i = 0; i < C.length; i++) {
      const f = 0.5 ** ((now - last[i]) / halfLife), m = f * M[i], p = f * P[i];
      const L = startMode[i] === "top" ? topLevel : replLevel;
      let val = L;
      if (p > 0) {
        const pos = posOfAgg(C[i], T[i]);
        const role = useRole ? roleOfAgg(C[i], T[i]) : 0;
        const siRow = S[i];
        const invP = 100 / P[i];
        let rawScore = pos * beta[24] + (useRole ? role * beta[37] : 0);
        for (let k = 0; k < K; k++) {
          const rk = siRow[k] * invP;
          rawScore += rk * (beta[k] + pos * beta[12 + k] + (useRole ? role * beta[25 + k] : 0));
        }
        val = (m * rawScore + pseudo * L) / (m + pseudo);
      }
      rel[i] = val; sw += m; sr += m * val;
      if (hasAge) srAge += m * shiftOfIdx[i];
    }
    const mean = sw ? sr / sw : replLevel;
    const baseVec = !hasAge || keepBase
      ? Float64Array.from(athletes, (a) => {
          const i = index.get(a);
          return (i === undefined ? (isTop(a) ? topLevel : replLevel) : rel[i]) - mean;
        })
      : undefined;
    if (!hasAge) return { shifted: baseVec!, base: keepBase ? baseVec : undefined, center: mean };
    const meanAge = sw ? srAge / sw : 0;
    const center = mean + meanAge;
    const shifted = Float64Array.from(athletes, (a) => {
      const i = index.get(a);
      const baseVal = i === undefined ? (isTop(a) ? topLevel : replLevel) : rel[i];
      const sh = i === undefined ? shiftOf(a) : shiftOfIdx[i];
      return baseVal + sh - center;
    });
    return { shifted, base: baseVec, center };
  };

  const center = new Map<string, number>();
  const fallback: BoxFallback = {
    center,
    replLevel,
    ...(si > 0 && topPicks.size ? { topLevel, topPicks } : {}),
    ...(ageShifts?.size ? { ageShifts } : {}),
    halfLife,
    pseudo,
    ...(veterans.size ? { veterans } : {}),
  };
  const st0 = snapshot(days.length ? epochDay(days[0].day) : 0);
  const ratings: BoxRatings = { athletes, start: st0.shifted, after: new Map(), fallback };
  const base: BoxRatings | undefined = keepBase ? { athletes, start: st0.base!, after: new Map() } : undefined;
  for (const { day, games } of days) {
    const now = epochDay(day);
    for (const g of games) for (const [abbr, lines] of Object.entries(box.games[g.id] ?? {})) {
      if (!lines?.length) continue;
      const tot = gt.get(`${g.id}|${abbr}`)!, fiveMin = tot.min / 5;
      for (const l of lines) {
        let i = index.get(l[0]);
        if (i === undefined) {
          i = C.length; index.set(l[0], i);
          S.push(new Array<number>(K).fill(0)); C.push(new Array<number>(K).fill(0)); T.push(new Array<number>(K).fill(0));
          P.push(0); M.push(0); last.push(now); startMode.push(isTop(l[0]) ? "top" : "reg");
          if (hasAge) shiftOfIdx.push(shiftOf(l[0]));
        }
        const f = 0.5 ** ((now - last[i]) / halfLife), m = l[1], frac = m / fiveMin, pPoss = tot.poss * frac;
        for (let k = 0; k < K; k++) {
          S[i][k] = f * S[i][k] + (l[k + 2] - (lgForGame[k] * pPoss) / 100);
          C[i][k] = f * C[i][k] + l[k + 2];
          T[i][k] = f * T[i][k] + tot.counts[k] * frac;
        }
        P[i] = f * P[i] + pPoss; M[i] = f * M[i] + m; last[i] = now;
      }
    }
    const snap = snapshot(now);
    ratings.after.set(day, snap.shifted);
    center.set(day, snap.center);
    if (base) base.after.set(day, snap.base!);
  }
  return { ratings, base };
}

/** Runs v7BoxRatings() over finished seasons and snapshots the state + fitted weights (and career-age coefficients) for the next season. */
export function v7BoxRatingsPrefix(
  finished: readonly WeightSeason[],
  draft: Readonly<DraftFile>,
  spec: V7BoxSpec = V7_BOX,
  weightsFrom: V7WeightsFrom = fitV7BoxWeights,
): V7BoxPrefix {
  const sorted = [...finished].sort((x, y) => x.data.season.localeCompare(y.data.season));
  const aggs = sorted.map((s) => seasonAggOf(s.box));
  let first: V7BoxWeights | undefined;
  const state = {
    index: new Map<Athlete, number>(),
    S: [] as number[][], C: [] as number[][], T: [] as number[][],
    P: [] as number[], M: [] as number[], last: [] as number[], startMode: [] as ("top" | "reg")[],
  };
  const ratings = new Map<string, BoxRatings>();
  const ageEq = spec.ageCurve ? emptyAgeEq() : null;
  let prevLg: number[] | null = null;
  sorted.forEach((season, si) => {
    const { data, box } = season;
    const model = si <= 1 ? (first ??= weightsFrom(sorted.slice(0, 1), spec, aggs.slice(0, 1))) : weightsFrom(sorted.slice(0, si), spec, aggs.slice(0, si));
    const ageCoefs = ageEq ? solveAgeCoefs(ageEq, spec.ageCurve) : ([0, 0] as [number, number]);
    const res = runV7Season(data, box, si, model, aggs[si], prevLg ?? aggs[0].lgPer100, draft, spec, state, ageCoefs, Boolean(ageEq));
    ratings.set(data.season, res.ratings);
    if (ageEq && spec.ageCurve && res.base) accumulateAgeStints(ageEq, season, res.base, draft, spec.ageCurve);
    prevLg = aggs[si].lgPer100;
  });
  const nextWeights = sorted.length <= 1
    ? (first ?? weightsFrom(sorted.slice(0, 1), spec, aggs.slice(0, 1)))
    : weightsFrom(sorted, spec, aggs);
  const nextAgeCoefs = ageEq ? solveAgeCoefs(ageEq, spec.ageCurve) : ([0, 0] as [number, number]);
  return {
    ratings,
    nextWeights,
    nextAgeCoefs,
    index: [...state.index.entries()],
    S: state.S, C: state.C, T: state.T, P: state.P, M: state.M, last: state.last, startMode: state.startMode,
    prevLg,
    seasonCount: sorted.length,
  };
}

/** Continues v7BoxRatings() for a single current season from a cached finished-seasons prefix (zero RAPM fits). */
export function v7BoxRatingsContinue(
  prefix: V7BoxPrefix,
  current: WeightSeason,
  _currentRookies: ReadonlySet<Athlete> | undefined,
  draft: Readonly<DraftFile>,
  spec: V7BoxSpec = V7_BOX,
): BoxRatings {
  const state = {
    index: new Map<Athlete, number>(prefix.index),
    S: prefix.S.map((r) => r.slice()),
    C: prefix.C.map((r) => r.slice()),
    T: prefix.T.map((r) => r.slice()),
    P: prefix.P.slice(),
    M: prefix.M.slice(),
    last: prefix.last.slice(),
    startMode: prefix.startMode.slice(),
  };
  const agg = seasonAggOf(current.box);
  return runV7Season(current.data, current.box, prefix.seasonCount, prefix.nextWeights, agg, prefix.prevLg ?? agg.lgPer100, draft, spec, state, prefix.nextAgeCoefs, false).ratings;
}

/**
 * Version 7/8's box ratings by season id: per-100 team possessions, per-game era centering against the previous finished
 * season's league average (zero look-ahead), season-relative 20th-percentile replacement level, continuous position/role
 * weights fitted strictly on earlier seasons, and optional zero-look-ahead career-age adjustment.
 */
export function v7BoxRatings(
  seasons: readonly WeightSeason[],
  draft: Readonly<DraftFile>,
  spec: V7BoxSpec = V7_BOX,
  weightsFrom: V7WeightsFrom = fitV7BoxWeights,
): Map<string, BoxRatings> {
  const sorted = [...seasons].sort((x, y) => x.data.season.localeCompare(y.data.season));
  const aggs = sorted.map((s) => seasonAggOf(s.box));
  let first: V7BoxWeights | undefined;
  const state = {
    index: new Map<Athlete, number>(),
    S: [] as number[][], C: [] as number[][], T: [] as number[][],
    P: [] as number[], M: [] as number[], last: [] as number[], startMode: [] as ("top" | "reg")[],
  };
  const out = new Map<string, BoxRatings>();
  const ageEq = spec.ageCurve ? emptyAgeEq() : null;
  let prevLg: number[] | null = null;
  sorted.forEach((season, si) => {
    const { data, box } = season;
    const model = si <= 1 ? (first ??= weightsFrom(sorted.slice(0, 1), spec, aggs.slice(0, 1))) : weightsFrom(sorted.slice(0, si), spec, aggs.slice(0, si));
    const ageCoefs = ageEq ? solveAgeCoefs(ageEq, spec.ageCurve) : ([0, 0] as [number, number]);
    const keepBase = Boolean(ageEq && si < sorted.length - 1);
    const res = runV7Season(data, box, si, model, aggs[si], prevLg ?? aggs[0].lgPer100, draft, spec, state, ageCoefs, keepBase);
    out.set(data.season, res.ratings);
    if (ageEq && spec.ageCurve && res.base) accumulateAgeStints(ageEq, season, res.base, draft, spec.ageCurve);
    prevLg = aggs[si].lgPer100;
  });
  return out;
}

