// The on-court rating (GLOSSARY.md), version 5's addition to each player's value: how his team does on the
// scoreboard while he is on the floor, adjusted for the teammates and opponents out there with him. It is a ridge
// regression on every stint so far (src/lib/stints.ts), older stints counting less, refitted every `refitEvery` game
// days and walked forward through the seasons, so a rating never reads a later game. The fit is the version 5
// prototype's (branch prototype/model-v5, scripts/research/pbp2/apm2.py) with three-point luck taken out.
import { finalDays, type SeasonData } from "./elo.ts";
import type { Athlete, BoxFallback, BoxRatings } from "./players.ts";
import type { SeasonStints, Stint } from "./stints.ts";

/**
 * `ridge` is how many possessions of evidence pull each player toward his prior, `boxPrior` times his box rating;
 * `halfLife` is the days after which a stint counts half; `refitEvery` is the game days from one refit to the next,
 * a whole number, 1 for a refit after every game day.
 */
export type OnCourtRule = { ridge: number; halfLife: number; boxPrior: number; refitEvery: number };
/** A fixed pace: 100 possessions a side per 48 minutes. */
export const SECONDS_PER_POSSESSION = 28.8;
/** A season's games and its play-by-play record, undefined when none is on file. */
export type OnCourtSeason = { data: SeasonData; stints?: SeasonStints };
/** A walk through the seasons, oldest first. */
export type OnCourtWalk = {
  next(season: OnCourtSeason, box: BoxRatings): BoxRatings;
  /** Serializable state after the last season passed to next(), for resuming on later seasons. */
  snapshot(): OnCourtState;
};

export type OnCourtState = {
  size: number;
  scale: number;
  index: [Athlete, number][];
  A: Float64Array;
  b: Float64Array;
  x: Float64Array;
  prior: Float64Array;
  was: Uint8Array;
  lastT: number | null;
  latest: Float64Array | null;
  league: { attempted: number; made: number };
  open: Open | null;
};

/** The home term's own ridge, small enough to leave it fitted by the stints alone. */
const HOME_RIDGE = 1e-3;
/** Decayed possessions a player needs on record to be fitted; anyone with fewer keeps a residual of 0. */
const ACTIVE = 0.5;
/** The relative residual the conjugate gradients stop at. */
const TOLERANCE = 1e-10;
const MAX_ITERATIONS = 2000;

const epochDay = (day: string) => Date.parse(day) / 86_400_000;
const usable = (s: Stint) => s[0].length === 5 && s[1].length === 5 && s[2] > 0;
/** Where row i starts in the packed lower triangle. */
const tri = (i: number) => (i * (i + 1)) / 2;
function grown<T extends Float64Array | Uint8Array>(v: T, make: (length: number) => T, length: number): T {
  const out = make(length);
  out.set(v);
  return out;
}

const boxIndexCache = new WeakMap<BoxRatings, Map<Athlete, number>>();
function boxIndexOf(box: BoxRatings): Map<Athlete, number> {
  let map = boxIndexCache.get(box);
  if (!map || map.size !== box.athletes.length) {
    map = new Map<Athlete, number>();
    const athletes = box.athletes;
    for (let j = 0; j < athletes.length; j++) map.set(athletes[j], j);
    boxIndexCache.set(box, map);
  }
  return map;
}

/** Causal box rating on `day` (`now` = epochDay(day)) for a player absent from `box.athletes`. */
function fallbackRating(fb: BoxFallback, a: Athlete, day: string, now: number): number {
  const center = fb.center.get(day);
  if (center === undefined) throw new Error(`onCourtWalk: the box fallback has no ${day}`);
  const vet = fb.veterans?.get(a);
  if (vet !== undefined) {
    const f = 0.5 ** ((now - vet.last) / fb.halfLife);
    const m = f * vet.M;
    let val = vet.L;
    if (vet.g !== undefined) {
      val = (36 * (f * vet.g + (vet.L * fb.pseudo) / 36)) / (m + fb.pseudo);
    } else if (vet.P !== undefined && f * vet.P > 0 && vet.rawScore !== undefined) {
      val = (m * vet.rawScore + fb.pseudo * vet.L) / (m + fb.pseudo);
    }
    return vet.shift ? val + vet.shift - center : val - center;
  }
  const baseVal = fb.topLevel !== undefined && fb.topPicks?.has(a) ? fb.topLevel : fb.replLevel;
  const sh = fb.ageShifts?.get(a) ?? 0;
  return sh ? baseVal + sh - center : baseVal - center;
}

type Pending = { t: number; stint: Stint; neutral?: boolean };
/** The season whose last game day may still need its refit, with the stints since its last refit. */
type Open = { box: BoxRatings; day: string; refitted: boolean; pending: Pending[]; seen: ReadonlySet<Athlete>; rate: number | null; threes: [attempted: number, made: number] };

/**
 * A fresh walk. Each `next()` takes the next season, oldest first, with its box ratings (src/lib/players.ts
 * boxRatings), and returns, in the box ratings' `athletes` order, each player's on-court rating minus `boxPrior`
 * times his box rating: the part of the on-court rating the box rating does not explain, 0 for a player with no
 * stint on record yet. `start` is the walk's latest refit before the season; `after.get(day)` is the season's latest
 * refit on or before `day`, or `start`'s values before its first, and the days between two refits share one array.
 *
 * The walk keeps one set of weighted normal equations over every stint so far: a column per player, in order of
 * first appearance, and one for the home side. A stint counts when both sides have five players and it lasted, in
 * a final game, on its game's day: its row is +1 for each home player and the home column (0 on neutral-site games),
 * -1 for each away player,
 * its target 100 times the margin per possession, at SECONDS_PER_POSSESSION, and its weight its possessions times
 * 0.5^(days since / halfLife). Each side's points lose 3 times its threes made beyond the league's rate over the
 * seasons before, so a first season keeps its points as scored. A season refits after every `refitEvery`-th game
 * day, with that day's stints, and once more after its last game day, when that was not a refit already, as the walk
 * goes on to the next season: that refit is the next season's `start`, and the walk's last season never gets it.
 * A refit solves (A + ridge I) x = b + ridge * prior for the players with more than ACTIVE decayed possessions and
 * the home term, whose ridge is HOME_RIDGE and prior 0, by conjugate gradients from the refit before. A player's
 * prior is boxPrior times his box rating on the refit's day once he has a stint this season (reading `box.fallback`
 * when he has not yet logged a box score in the season, so future box scores never change an earlier refit). Until
 * then it stays where his last refit of an earlier season left it, so whether he plays later in the season changes nothing.
 */
export function onCourtWalk(rule: OnCourtRule, initial?: OnCourtState): OnCourtWalk {
  const every = rule.refitEvery;
  if (!Number.isInteger(every) || every < 1) throw new Error(`onCourtWalk: refitEvery is ${every}, not a whole number of game days`);
  const f = 0.5 ** (1 / rule.halfLife);
  const floats = (n: number) => new Float64Array(n), flags = (n: number) => new Uint8Array(n);
  const index = new Map<Athlete, number>(initial?.index);
  // Column 0 is the home term. The normal equations are a packed lower triangle, so a new player appends a row.
  let size = initial?.size ?? 1;
  let cap = Math.max(1, 1 << Math.ceil(Math.log2(Math.max(1, size))));
  let scale = initial?.scale ?? 1;
  let A = initial ? grown(initial.A, floats, Math.max(64, tri(size))) : floats(64);
  let b = initial ? grown(initial.b, floats, cap) : floats(cap);
  let x = initial ? grown(initial.x, floats, cap) : floats(cap);
  let prior = initial ? grown(initial.prior, floats, cap) : floats(cap);
  let on = flags(cap);
  let was = initial ? grown(initial.was, flags, cap) : flags(cap);
  let lastT: number | null = initial?.lastT ?? null;
  let latest: Float64Array | null = initial?.latest ? initial.latest.slice() : null;
  let open: Open | null = initial?.open ? { ...initial.open, pending: [...initial.open.pending], seen: new Set(initial.open.seen), threes: [...initial.open.threes] } : null;
  const league = initial ? { ...initial.league } : { attempted: 0, made: 0 };

  // Reusable scratch buffers for add() and refit() so daily refits avoid per-day heap churn.
  const stintCols = new Int32Array(11);
  let activeCols = new Int32Array(cap);
  let csrOff = new Int32Array(cap + 1);
  let csrJ = new Int32Array(1024);
  let csrV = new Float64Array(1024);
  let diagc = floats(cap), invDiagc = floats(cap), xc = floats(cap), rhsc = floats(cap);
  let resc = floats(cap), zc = floats(cap), qc = floats(cap), Aqc = floats(cap);

  const ensureCompact = (m: number) => {
    if (m > diagc.length) {
      let nextCap = diagc.length;
      while (nextCap < m) nextCap *= 2;
      diagc = floats(nextCap);
      invDiagc = floats(nextCap);
      xc = floats(nextCap);
      rhsc = floats(nextCap);
      resc = floats(nextCap);
      zc = floats(nextCap);
      qc = floats(nextCap);
      Aqc = floats(nextCap);
      csrOff = new Int32Array(nextCap + 1);
    }
  };

  const columnOf = (a: Athlete) => {
    const known = index.get(a);
    if (known !== undefined) return known;
    const j = size++;
    index.set(a, j);
    if (tri(size) > A.length) A = grown(A, floats, Math.max(2 * A.length, tri(size)));
    if (size > cap) {
      cap *= 2;
      [b, x, prior, on, was] = [grown(b, floats, cap), grown(x, floats, cap), grown(prior, floats, cap), grown(on, flags, cap), grown(was, flags, cap)];
      activeCols = new Int32Array(cap);
    }
    return j;
  };

  const add = ({ t: day, stint, neutral }: Pending, t: number, rate: number | null) => {
    const [home, away, seconds, homePoints, awayPoints, homeAttempted, homeMade, awayAttempted, awayMade] = stint;
    const luck = rate === null ? 0 : 3 * (homeMade - rate * homeAttempted - (awayMade - rate * awayAttempted));
    const w = seconds / SECONDS_PER_POSSESSION;
    const y = (100 * (homePoints - awayPoints - luck)) / w;
    const weight = (w * f ** (t - day)) / scale;
    const wy = weight * y;
    const start = neutral ? 1 : 0;
    stintCols[0] = 0;
    for (let k = 0; k < 5; k++) stintCols[1 + k] = columnOf(home[k]);
    for (let k = 0; k < 5; k++) stintCols[6 + k] = columnOf(away[k]);
    for (let p = start; p < 11; p++) {
      const cp = stintCols[p];
      const sp = p <= 5 ? 1 : -1;
      b[cp] += sp * wy;
      const rowP = tri(cp);
      const wsp = weight * sp;
      for (let q = start; q < 11; q++) {
        const cq = stintCols[q];
        if (cp >= cq) A[rowP + cq] += q <= 5 ? wsp : -wsp;
      }
    }
  };

  const refit = (day: string, pending: readonly Pending[], seen: ReadonlySet<Athlete>, rate: number | null, box: BoxRatings) => {
    const t = epochDay(day);
    if (lastT !== null) {
      scale *= f ** (t - lastT);
      if (scale < 1e-100) {
        for (let k = 0, n = tri(size); k < n; k++) A[k] *= scale;
        for (let k = 0; k < size; k++) b[k] *= scale;
        scale = 1;
      }
    }
    lastT = t;
    for (const p of pending) add(p, t, rate);

    const today = box.after.get(day);
    if (!today) throw new Error(`onCourtWalk: the box ratings have no ${day}`);
    const boxIdx = boxIndexOf(box);
    const boxPrior = rule.boxPrior;
    const fb = box.fallback;
    for (const a of seen) {
      const c = index.get(a);
      if (c === undefined) continue;
      const j = boxIdx.get(a);
      if (j !== undefined) {
        prior[c] = boxPrior * today[j];
      } else if (fb) {
        prior[c] = boxPrior * fallbackRating(fb, a, day, t);
      }
    }

    const invScale = 1 / scale;
    const homeRidgeEff = HOME_RIDGE * invScale;
    const playerRidgeEff = rule.ridge * invScale;
    let m = 0;
    for (let k = 0; k < size; k++) {
      const active = k === 0 || scale * A[tri(k) + k] > ACTIVE ? 1 : 0;
      on[k] = active;
      if (!active) {
        x[k] = 0;
      } else {
        if (k > 0 && !was[k]) x[k] = prior[k];
        activeCols[m++] = k;
      }
      was[k] = active;
    }

    ensureCompact(m);
    let bb = 0;
    let nnz = 0;
    const maxNeed = (m * (m - 1)) >> 1;
    if (maxNeed > csrJ.length) {
      let nextCap = csrJ.length;
      while (nextCap < maxNeed) nextCap *= 2;
      csrJ = new Int32Array(nextCap);
      csrV = new Float64Array(nextCap);
    }
    for (let ai = 0; ai < m; ai++) {
      const i = activeCols[ai];
      const row = tri(i);
      const rEff = i === 0 ? homeRidgeEff : playerRidgeEff;
      const d = A[row + i] + rEff;
      diagc[ai] = d;
      invDiagc[ai] = 1 / d;
      xc[ai] = x[i];
      const rhsVal = b[i] + rEff * prior[i];
      rhsc[ai] = rhsVal;
      bb += rhsVal * rhsVal;
      csrOff[ai] = nnz;
      for (let aj = 0; aj < ai; aj++) {
        const a = A[row + activeCols[aj]];
        if (a !== 0) {
          csrJ[nnz] = aj;
          csrV[nnz] = a;
          nnz++;
        }
      }
    }
    csrOff[m] = nnz;

    const matvec = (v: Float64Array, out: Float64Array) => {
      for (let ai = 0; ai < m; ai++) out[ai] = diagc[ai] * v[ai];
      for (let ai = 0; ai < m; ai++) {
        const vi = v[ai];
        let s = 0;
        const start = csrOff[ai];
        const end = csrOff[ai + 1];
        for (let p = start; p < end; p++) {
          const aj = csrJ[p];
          const a = csrV[p];
          s += a * v[aj];
          out[aj] += a * vi;
        }
        out[ai] += s;
      }
    };

    matvec(xc, Aqc);
    let rz = 0;
    for (let ai = 0; ai < m; ai++) {
      const rv = rhsc[ai] - Aqc[ai];
      resc[ai] = rv;
      const zv = rv * invDiagc[ai];
      zc[ai] = zv;
      qc[ai] = zv;
      rz += rv * zv;
    }
    const tolSqBb = TOLERANCE ** 2 * bb;
    for (let it = 0; ; it++) {
      let rr = 0;
      for (let ai = 0; ai < m; ai++) rr += resc[ai] * resc[ai];
      if (rr <= tolSqBb) break;
      if (it === MAX_ITERATIONS) throw new Error(`onCourtWalk: the refit after ${day} did not converge`);
      matvec(qc, Aqc);
      let qa = 0;
      for (let ai = 0; ai < m; ai++) qa += qc[ai] * Aqc[ai];
      const alpha = rz / qa;
      let rz2 = 0;
      for (let ai = 0; ai < m; ai++) {
        xc[ai] += alpha * qc[ai];
        const rv = resc[ai] - alpha * Aqc[ai];
        resc[ai] = rv;
        const zv = rv * invDiagc[ai];
        zc[ai] = zv;
        rz2 += rv * zv;
      }
      const beta = rz2 / rz;
      rz = rz2;
      for (let ai = 0; ai < m; ai++) qc[ai] = zc[ai] + beta * qc[ai];
    }

    const residual = floats(size);
    for (let ai = 0; ai < m; ai++) {
      const i = activeCols[ai];
      x[i] = xc[ai];
      if (i > 0) residual[i] = xc[ai] - prior[i];
    }
    latest = residual;
  };

  return {
    snapshot(): OnCourtState {
      return {
        size,
        scale,
        index: [...index.entries()],
        A: A.slice(0, tri(size)),
        b: b.slice(0, size),
        x: x.slice(0, size),
        prior: prior.slice(0, size),
        was: was.slice(0, size),
        lastT,
        latest: latest ? latest.slice() : null,
        league: { ...league },
        open: open ? { ...open, pending: [...open.pending], seen: new Set(open.seen), threes: [...open.threes] } : null,
      };
    },
    next({ data, stints }, box) {
      if (open) {
        if (!open.refitted) refit(open.day, open.pending, open.seen, open.rate, open.box);
        league.attempted += open.threes[0];
        league.made += open.threes[1];
        open = null;
      }
      const rate = league.attempted > 0 ? league.made / league.attempted : null;
      const onAthletes = (residual: Float64Array | null) =>
        Float64Array.from(box.athletes, (a) => {
          const c = index.get(a);
          return residual && c !== undefined && c < residual.length ? residual[c] : 0;
        });
      const start = onAthletes(latest);
      const after = new Map<string, Float64Array>();
      const days = finalDays(data);
      const threes: Open["threes"] = [0, 0];
      let pending: Pending[] = [];
      const seen = new Set<Athlete>();
      let current = start;
      days.forEach(({ day, games }, i) => {
        const t = epochDay(day);
        for (const g of games) for (const stint of stints?.games[g.id] ?? []) {
          if (!usable(stint)) continue;
          pending.push({ t, stint, ...(g.neutral ? { neutral: true } : {}) });
          for (const a of stint[0]) seen.add(a);
          for (const a of stint[1]) seen.add(a);
          threes[0] += stint[5] + stint[7];
          threes[1] += stint[6] + stint[8];
        }
        if (i % every === every - 1) {
          refit(day, pending, seen, rate, box);
          pending = [];
          current = onAthletes(latest);
        }
        after.set(day, current);
      });
      const last = days.at(-1);
      if (last) open = { box, day: last.day, refitted: days.length % every === 0, pending, seen, rate, threes };
      return { athletes: box.athletes, start, after };
    },
  };
}

/** A fresh onCourtWalk() through `seasons`, oldest first, each season with its box ratings from `box`, by season id. */
export function onCourtRatings(seasons: readonly OnCourtSeason[], box: ReadonlyMap<string, BoxRatings>, rule: OnCourtRule): Map<string, BoxRatings> {
  const walk = onCourtWalk(rule);
  return new Map(seasons.map((s) => {
    const ratings = box.get(s.data.season);
    if (!ratings) throw new Error(`onCourtRatings: no box ratings for ${s.data.season}`);
    return [s.data.season, walk.next(s, ratings)];
  }));
}
