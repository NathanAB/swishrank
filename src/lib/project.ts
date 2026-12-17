// The rest of a season, played out many times: every standings game still to come drawn from the model's chances,
// the conference tables seeded with the league's tiebreakers, the play-in and the four best-of-seven rounds after
// it, and the draft lottery for the fourteen teams left out. What a team's chance of the playoffs or the title is
// here is the share of those seasons it happened in.
//
// A game is drawn as the site prices one: the home side wins with Phi((home rating - away rating + edge) /
// ELO_PER_SIGMA), with `edge` the home court and the back-to-back in Elo points. On its own that treats every game as
// independent, and a team's rating as exactly right for the rest of the season. It is not: the rating is an estimate,
// and a team gets better or worse as it goes. So each simulated season also moves each team by `drift`, a shift
// drawn once for the season (`tau`, Elo points) plus a walk that grows with the days ahead (`walk`, Elo points per
// square root of 100 days). Both carry into its playoffs. scripts/backtest-projections.ts fits them on past seasons.
import { dayKey, ELO_PER_SIGMA, phi, type Abbr, type Game, type Season } from "./elo.ts";
import { conferenceOf, stage, type Conference } from "./teams.ts";

/** The six divisions under ESPN's abbreviations; a tiebreaker reads them. Stable since 2004-05. */
export const DIVISIONS: Record<string, readonly Abbr[]> = {
  Atlantic: ["BOS", "BKN", "NY", "PHI", "TOR"],
  Central: ["CHI", "CLE", "DET", "IND", "MIL"],
  Southeast: ["ATL", "CHA", "MIA", "ORL", "WSH"],
  Northwest: ["DEN", "MIN", "OKC", "POR", "UTAH"],
  Pacific: ["GS", "LAC", "LAL", "PHX", "SAC"],
  Southwest: ["DAL", "HOU", "MEM", "NO", "SA"],
};
export const divisionOf = (abbr: Abbr): string | null => Object.keys(DIVISIONS).find((d) => DIVISIONS[d].includes(abbr)) ?? null;

/** How a season fills its playoff field: seeds 1 to 8 outright, or 1 to 6 and a play-in for 7 and 8 (2020-21 on). */
export type Format = "top-8" | "play-in";

/** A standings game still to play: its day, its sides, and the home side's edge in Elo points (home court and back-to-back). */
export type Fixture = { id: string; day: string; home: Abbr; away: Abbr; edge: number; synthetic?: boolean };
/** A standings game already played. */
export type Played = { home: Abbr; away: Abbr; homeWon: boolean };

/**
 * Each team's rating for the games ahead, in Elo points: `steps` from a day on, in day order, the first from the
 * season's next day. A team with players out for weeks steps up as they come back.
 */
export type Outlook = Record<Abbr, { day: string; rating: number }[]>;

/** A best-of-seven playoff round. */
export type PlayoffRound = "r1" | "r2" | "cf" | "finals";
/** A completed play-in game's winner and loser. */
export type PlayInDecided = { winner: Abbr; loser: Abbr };
/** Completed games in one best-of-seven series through `today`. */
export type SeriesState = { hi?: Abbr; wins: Record<Abbr, number> };
/** Known postseason state through `today` (populated once the regular season is complete). */
export type Postseason = {
  /** True when postseason games are played on neutral sites (e.g. the 2019-20 Orlando bubble). */
  neutral?: boolean;
  playIn: Record<Conference, { g78?: PlayInDecided; g910?: PlayInDecided; g8?: PlayInDecided }>;
  /** Completed playoff games by round and sorted pair key ("A-B" with A < B). */
  series: Record<PlayoffRound, Record<string, SeriesState>>;
};

/** What to play out: the season so far, the games ahead, each team's ratings for them, and the drift. */
export type Setup = {
  abbrs: Abbr[];
  played: Played[];
  fixtures: Fixture[];
  outlook: Outlook;
  /** Optional team ratings in Elo points for the play-in and playoffs, overriding `outlook` at the regular season's end. */
  playoffRatings?: Record<Abbr, number>;
  /** The home edge in Elo points for the playoffs, where no game is on a second night. */
  home: number;
  format: Format;
  /** The day the projection stands on: the walk counts days ahead from it. */
  today: string;
  drift: Drift;
  /** Completed play-in / playoff results through `today`, once regular-season fixtures are finished. */
  postseason?: Postseason;
};
/**
 * `tau` and `walk` in Elo points; `playoff`, how much of a team's drift carries into its play-in and playoff games
 * (1 when left out).
 */
export type Drift = { tau: number; walk: number; playoff?: number };

/** The site's drift, chosen on the tuning seasons, 2015-16 to 2022-23, by scripts/backtest-projections.ts: docs/projections.md. */
export const DRIFT: Drift = { tau: 60, walk: 20, playoff: 0.5 };

/** What happened to each team across the simulated seasons, as counts out of `runs`. */
export type TeamOdds = {
  /** Final wins: wins[k] is how many seasons the team finished on k wins. */
  wins: number[];
  /** Seed in its conference, 1 to 15: seed[s - 1]. */
  seed: number[];
  playIn: number;
  playoffs: number;
  /** Won its first-round series, its conference semifinal, its conference final, the Finals. */
  round2: number;
  confFinals: number;
  finals: number;
  title: number;
  /** Pick in the draft lottery's order, 1 to 14, when left out of the playoffs: pick[k - 1]. */
  pick: number[];
};
export type Projection = {
  runs: number;
  teams: Record<Abbr, TeamOdds>;
  /** First-round series and Finals matchups, "BOS-NY" with the higher seed (Finals: better record) first, by count. */
  firstRound: Map<string, number>;
  finalsPairs: Map<string, number>;
  /** Per conference, how many wins the 6th, 8th and 10th seeds finished on: cut[conf][k][w]. */
  cut: Record<Conference, Record<6 | 8 | 10, number[]>>;
  /** For each fixture in `watch`, per run, whether the home side won; and per run per team, whether it made the playoffs. */
  watched?: { ids: string[]; homeWon: Uint8Array[]; made: Uint8Array; title: Uint8Array };
};

/** A small, fast, seedable generator (Chris Doty-Humphrey's sfc32), so every projection reads the same twice. */
export function generator(seed: number) {
  let a = 0x9e3779b9, b = 0x243f6a88, c = 0xb7e15162, d = seed >>> 0;
  const next = () => {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    const t = (a + b + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  for (let i = 0; i < 12; i++) next();
  let spare: number | null = null;
  const normal = () => {
    if (spare !== null) { const s = spare; spare = null; return s; }
    let u = 0;
    while (u === 0) u = next();
    const r = Math.sqrt(-2 * Math.log(u)), t = 2 * Math.PI * next();
    spare = r * Math.sin(t);
    return r * Math.cos(t);
  };
  return { next, normal };
}

/** The lottery's chances at the first pick by pre-lottery slot, in combinations of 1000, since 2019. Four picks are drawn. */
export const LOTTERY = [140, 140, 140, 125, 105, 90, 75, 60, 45, 30, 20, 15, 10, 5];

const DAY_MS = 86_400_000;
const daysBetween = (from: string, to: string) => Math.max(0, (Date.parse(to) - Date.parse(from)) / DAY_MS);

/** A best-of-seven between `hi`, with home court, and `lo`, home in games 1, 2, 5 and 7, from `wHi`-`wLo`: whether `hi` wins. */
function series(rHi: number, rLo: number, home: number, u: () => number, wHi = 0, wLo = 0): boolean {
  if (wHi >= 4) return true;
  if (wLo >= 4) return false;
  const atHi = phi((rHi - rLo + home) / ELO_PER_SIGMA);
  const atLo = phi((rHi - rLo - home) / ELO_PER_SIGMA);
  let w = wHi, l = wLo;
  for (let g = w + l; w < 4 && l < 4; g++) {
    const p = g === 0 || g === 1 || g === 4 || g === 6 ? atHi : atLo;
    if (u() < p) w++;
    else l++;
  }
  return w === 4;
}

/** The chance `hi`, with home court, wins a best-of-seven against `lo`, worked out exactly. */
export function seriesChance(rHi: number, rLo: number, home: number): number {
  const atHi = phi((rHi - rLo + home) / ELO_PER_SIGMA);
  const atLo = phi((rHi - rLo - home) / ELO_PER_SIGMA);
  const host = [atHi, atHi, atLo, atLo, atHi, atLo, atHi];
  let ways = new Map<string, number>([["0-0", 1]]);
  let won = 0;
  for (let g = 0; g < 7; g++) {
    const next = new Map<string, number>();
    for (const [k, p] of ways) {
      const [w, l] = k.split("-").map(Number);
      const add = (key: string, q: number) => next.set(key, (next.get(key) ?? 0) + q);
      if (w + 1 === 4) won += p * host[g];
      else add(`${w + 1}-${l}`, p * host[g]);
      if (l + 1 < 4) add(`${w}-${l + 1}`, p * (1 - host[g]));
    }
    ways = next;
  }
  return won;
}

type Tables = { wins: Int32Array; games: Int32Array; h2h: Int32Array; confW: Int32Array; confG: Int32Array; divW: Int32Array; divG: Int32Array };

/**
 * Seeds one conference's teams by win share, ties broken as the league breaks them: in a two-team tie, head-to-head
 * before division leader (when they are in different divisions); in a three-or-more-team tie, division leader before
 * head-to-head among the tied teams; then division record when they share a division, conference record, and a draw.
 * The league's later steps (records against playoff teams, point differential) are left to the draw, and a division's
 * leader is its best record with the same steps.
 */
function seedConferenceInto(
  teams: readonly number[],
  t: Tables,
  n: number,
  u: () => number,
  leaders: Uint8Array,
  division: Int32Array,
  draw: Float64Array,
  pctArr: Float64Array,
  out: Int32Array,
  playoffCut = 0,
): number {
  const len = teams.length;
  for (let k = 0; k < len; k++) {
    const i = teams[k];
    draw[i] = u();
    const g = t.games[i];
    pctArr[i] = g ? t.wins[i] / g : 0.5;
    out[k] = i;
  }
  // Insertion sort (len is 5 for divisions, 15 for conferences) — zero allocations and faster than Array.sort.
  for (let k = 1; k < len; k++) {
    const cur = out[k];
    const cp = pctArr[cur];
    let j = k - 1;
    while (j >= 0 && pctArr[out[j]] < cp) {
      out[j + 1] = out[j];
      j--;
    }
    out[j + 1] = cur;
  }
  let s = 0;
  while (s < len) {
    let e = s + 1;
    const sp = pctArr[out[s]];
    while (e < len && pctArr[out[e]] === sp) e++;
    if (e - s > 1) breakTieSlice(out, s, e, len, t, n, leaders, division, draw, pctArr, playoffCut);
    s = e;
  }
  return len;
}

function breakTieSlice(
  arr: Int32Array,
  start: number,
  end: number,
  arrLen: number,
  t: Tables,
  n: number,
  leaders: Uint8Array,
  division: Int32Array,
  draw: Float64Array,
  pctArr: Float64Array,
  playoffCut: number,
): void {
  const len = end - start;
  if (len <= 1) return;
  let sameDivision = true;
  const d0 = division[arr[start]];
  for (let k = start + 1; k < end; k++) {
    if (division[arr[k]] !== d0) { sameDivision = false; break; }
  }
  // Try tiebreaker criteria in order; whenever one separates a subset, partition in-place and recurse.
  const steps = playoffCut > 0 ? 6 : 5;
  for (let step = 0; step < steps; step++) {
    if (step === 0 && (sameDivision || len <= 2)) continue;
    if (step === 2 && (sameDivision || len !== 2)) continue;
    if (step === 3 && !sameDivision) continue;
    let best = -Infinity;
    let topCount = 0;
    const vals = new Float64Array(len);
    const cutPct = step === 5 ? pctArr[arr[Math.min(playoffCut, arrLen) - 1]] : 0;
    for (let p = 0; p < len; p++) {
      const i = arr[start + p];
      let v: number;
      if (step === 0 || step === 2) {
        v = leaders[i];
      } else if (step === 1) {
        let w = 0, g = 0;
        const rowI = i * n;
        for (let q = 0; q < len; q++) {
          if (q === p) continue;
          const j = arr[start + q];
          const wij = t.h2h[rowI + j];
          w += wij;
          g += wij + t.h2h[j * n + i];
        }
        v = g ? w / g : 0.5;
      } else if (step === 3) {
        v = t.divG[i] ? t.divW[i] / t.divG[i] : 0.5;
      } else if (step === 4) {
        v = t.confG[i] ? t.confW[i] / t.confG[i] : 0.5;
      } else {
        let w = 0, g = 0;
        const rowI = i * n;
        for (let q = 0; q < arrLen; q++) {
          const j = arr[q];
          if (j === i || pctArr[j] < cutPct) continue;
          const wij = t.h2h[rowI + j];
          w += wij;
          g += wij + t.h2h[j * n + i];
        }
        v = g ? w / g : 0.5;
      }
      vals[p] = v;
      if (v > best) { best = v; topCount = 1; }
      else if (v === best) topCount++;
    }
    if (topCount < len) {
      // Stable partition: items with vals[p] === best first, rest after.
      const copy = new Int32Array(len);
      let hi = 0, lo = topCount;
      for (let p = 0; p < len; p++) {
        if (vals[p] === best) copy[hi++] = arr[start + p];
        else copy[lo++] = arr[start + p];
      }
      for (let p = 0; p < len; p++) arr[start + p] = copy[p];
      breakTieSlice(arr, start, start + topCount, arrLen, t, n, leaders, division, draw, pctArr, playoffCut);
      breakTieSlice(arr, start + topCount, end, arrLen, t, n, leaders, division, draw, pctArr, playoffCut);
      return;
    }
  }
  // Final tiebreaker: random draw descending.
  for (let k = start + 1; k < end; k++) {
    const cur = arr[k];
    const cd = draw[cur];
    let j = k - 1;
    while (j >= start && draw[arr[j]] < cd) {
      arr[j + 1] = arr[j];
      j--;
    }
    arr[j + 1] = cur;
  }
}

/** Plays out the rest of the season `runs` times. `watch` names fixtures whose results are kept beside each run's playoff field. */
export function simulate(setup: Setup, runs: number, seed = 20261101, watch: string[] = []): Projection {
  const { abbrs, fixtures, outlook, home, format } = setup;
  const n = abbrs.length;
  const at = new Map(abbrs.map((a, i) => [a, i]));
  const confNames = abbrs.map((a) => conferenceOf(a));
  const confIdx = Int32Array.from(confNames, (c) => (c === "East" ? 0 : c === "West" ? 1 : -1));
  const divKeys = Object.keys(DIVISIONS);
  const divNames = abbrs.map((a) => divisionOf(a));
  const divisionIndex = Int32Array.from(divNames, (d) => divKeys.indexOf(d ?? ""));
  const confTeams = (["East", "West"] as const).map((c) => abbrs.map((_, i) => i).filter((i) => confNames[i] === c));
  const divMembers = divKeys.map((d) => abbrs.map((_, i) => i).filter((i) => divNames[i] === d)).filter((m) => m.length > 0);
  const rng = generator(seed);
  const u = rng.next;
  const invSigma = 1 / ELO_PER_SIGMA;

  // The season so far, copied into each run.
  const base: Tables = { wins: new Int32Array(n), games: new Int32Array(n), h2h: new Int32Array(n * n), confW: new Int32Array(n), confG: new Int32Array(n), divW: new Int32Array(n), divG: new Int32Array(n) };
  for (const g of setup.played) {
    const h = at.get(g.home)!, a = at.get(g.away)!;
    const w = g.homeWon ? h : a, l = g.homeWon ? a : h;
    base.wins[w]++; base.games[w]++; base.games[l]++; base.h2h[w * n + l]++;
    if (confIdx[w] === confIdx[l]) { base.confW[w]++; base.confG[w]++; base.confG[l]++; }
    if (divisionIndex[w] === divisionIndex[l]) { base.divW[w]++; base.divG[w]++; base.divG[l]++; }
  }

  // Each fixture's sides and base ratings, flattened into typed arrays for the inner loop.
  const ratingOn = (abbr: Abbr, day: string) => {
    const steps = outlook[abbr];
    let r = steps[0].rating;
    for (const s of steps) if (s.day <= day) r = s.rating;
    return r;
  };
  const numFx = fixtures.length;
  const fxH = new Int32Array(numFx);
  const fxA = new Int32Array(numFx);
  const fxBase = new Float64Array(numFx);
  const fxRoot = new Float64Array(numFx);
  const fxSameConf = new Uint8Array(numFx);
  const fxSameDiv = new Uint8Array(numFx);
  for (let k = 0; k < numFx; k++) {
    const f = fixtures[k];
    const h = at.get(f.home)!, a = at.get(f.away)!;
    fxH[k] = h;
    fxA[k] = a;
    fxBase[k] = ratingOn(f.home, f.day) - ratingOn(f.away, f.day) + f.edge;
    fxRoot[k] = Math.sqrt(daysBetween(setup.today, f.day) / 100);
    fxSameConf[k] = confIdx[h] === confIdx[a] ? 1 : 0;
    fxSameDiv[k] = divisionIndex[h] === divisionIndex[a] ? 1 : 0;
  }
  const lastDay = fixtures.reduce((m, f) => (f.day > m ? f.day : m), setup.today);
  const endRating = Float64Array.from(abbrs, (a) => setup.playoffRatings?.[a] ?? ratingOn(a, lastDay));
  const endRoot = Math.sqrt(daysBetween(setup.today, lastDay) / 100);
  const maxGames = Math.max(...abbrs.map((_, i) => base.games[i])) + 82 + 10;

  const blank = (): TeamOdds => ({ wins: new Array(maxGames).fill(0), seed: new Array(15).fill(0), playIn: 0, playoffs: 0, round2: 0, confFinals: 0, finals: 0, title: 0, pick: new Array(14).fill(0) });
  const odds = abbrs.map(blank);
  const firstRoundCounts = new Int32Array(n * n);
  const finalsCounts = new Int32Array(n * n);
  const cut = Object.fromEntries((["East", "West"] as const).map((c) => [c, { 6: new Array(maxGames).fill(0), 8: new Array(maxGames).fill(0), 10: new Array(maxGames).fill(0) }])) as Projection["cut"];
  const cutArr = [cut.East, cut.West];
  const watchOf = new Int32Array(numFx).fill(-1);
  watch.forEach((id, w) => { const k = fixtures.findIndex((f) => f.id === id); if (k >= 0) watchOf[k] = w; });
  const watched = watch.length ? { ids: watch, homeWon: watch.map(() => new Uint8Array(runs)), made: new Uint8Array(runs * n), title: new Uint8Array(runs * n) } : undefined;

  const t: Tables = { wins: new Int32Array(n), games: new Int32Array(n), h2h: new Int32Array(n * n), confW: new Int32Array(n), confG: new Int32Array(n), divW: new Int32Array(n), divG: new Int32Array(n) };
  const shift = new Float64Array(n), walkStep = new Float64Array(n), strength = new Float64Array(n);
  const draw = new Float64Array(n), pctArr = new Float64Array(n);
  const leaders = new Uint8Array(n), emptyLeaders = new Uint8Array(n);
  const divBuf = new Int32Array(n), seedBuf = new Int32Array(n), eight = new Int32Array(8);
  const outBuf = new Int32Array(n), outRatio = new Float64Array(n);
  const lotIdx = new Int32Array(n), lotComb = new Int32Array(n), picked = new Int32Array(4);
  const r1Idx = new Int32Array(4), r1Seed = new Int32Array(4);
  const semiIdx = new Int32Array(2), semiSeed = new Int32Array(2);
  const fieldChamp = new Int32Array(2);

  const tau = setup.drift.tau;
  const walk = setup.drift.walk;
  const carry = setup.drift.playoff ?? 1;
  const isPlayIn = format === "play-in";
  const playoffCut = isPlayIn ? 10 : 8;
  const playoffHome = setup.postseason?.neutral ? 0 : home;

  type SeriesLock = Map<number, { hi: number; wHi: number; wLo: number }>;
  type PlayInLock = { g78?: [number, number]; g910?: [number, number]; g8?: [number, number] };
  const piLock: [PlayInLock, PlayInLock] = [{}, {}];
  const lockSeries = (round: PlayoffRound): SeriesLock => {
    const map: SeriesLock = new Map();
    for (const [key, s] of Object.entries(setup.postseason?.series[round] ?? {})) {
      const [a, b] = key.split("-");
      const ai = at.get(a), bi = at.get(b);
      if (ai === undefined || bi === undefined) continue;
      const hi = s.hi !== undefined ? (at.get(s.hi) ?? ai) : ai;
      const lo = hi === ai ? bi : ai;
      const pairKey = ai < bi ? ai * n + bi : bi * n + ai;
      map.set(pairKey, { hi, wHi: s.wins[abbrs[hi]] ?? 0, wLo: s.wins[abbrs[lo]] ?? 0 });
    }
    return map;
  };
  if (setup.postseason) {
    (["East", "West"] as const).forEach((cName, c) => {
      const pi = setup.postseason!.playIn[cName];
      if (pi.g78) {
        const w = at.get(pi.g78.winner), l = at.get(pi.g78.loser);
        if (w !== undefined && l !== undefined) piLock[c].g78 = [w, l];
      }
      if (pi.g910) {
        const w = at.get(pi.g910.winner), l = at.get(pi.g910.loser);
        if (w !== undefined && l !== undefined) piLock[c].g910 = [w, l];
      }
      if (pi.g8) {
        const w = at.get(pi.g8.winner), l = at.get(pi.g8.loser);
        if (w !== undefined && l !== undefined) piLock[c].g8 = [w, l];
      }
    });
  }
  const r1Lock = lockSeries("r1");
  const r2Lock = lockSeries("r2");
  const cfLock = lockSeries("cf");
  const finLock = lockSeries("finals");
  const playSeries = (lock: SeriesLock, hiI: number, loI: number) => {
    if (lock.size) {
      const rec = lock.get(hiI < loI ? hiI * n + loI : loI * n + hiI);
      if (rec) {
        const wHi = rec.hi === hiI ? rec.wHi : rec.wLo;
        const wLo = rec.hi === hiI ? rec.wLo : rec.wHi;
        return series(strength[hiI], strength[loI], playoffHome, u, wHi, wLo);
      }
    }
    return series(strength[hiI], strength[loI], playoffHome, u);
  };

  for (let run = 0; run < runs; run++) {
    t.wins.set(base.wins);
    t.games.set(base.games);
    t.h2h.set(base.h2h);
    t.confW.set(base.confW);
    t.confG.set(base.confG);
    t.divW.set(base.divW);
    t.divG.set(base.divG);

    for (let i = 0; i < n; i++) {
      shift[i] = tau * rng.normal();
      walkStep[i] = rng.normal();
    }
    for (let i = 0; i < n; i++) walkStep[i] *= walk;

    for (let k = 0; k < numFx; k++) {
      const h = fxH[k], a = fxA[k];
      const gap = fxBase[k] + shift[h] - shift[a] + (walkStep[h] - walkStep[a]) * fxRoot[k];
      const homeWon = u() < phi(gap * invSigma);
      const w = homeWon ? h : a, l = homeWon ? a : h;
      t.wins[w]++; t.games[w]++; t.games[l]++; t.h2h[w * n + l]++;
      if (fxSameConf[k]) { t.confW[w]++; t.confG[w]++; t.confG[l]++; }
      if (fxSameDiv[k]) { t.divW[w]++; t.divG[w]++; t.divG[l]++; }
      if (watched) {
        const wi = watchOf[k];
        if (wi >= 0) watched.homeWon[wi][run] = homeWon ? 1 : 0;
      }
    }

    for (let i = 0; i < n; i++) {
      odds[i].wins[t.wins[i]]++;
      strength[i] = endRating[i] + carry * (shift[i] + walkStep[i] * endRoot);
    }

    // Division leaders, then each conference's seeds.
    leaders.fill(0);
    for (let d = 0; d < divMembers.length; d++) {
      seedConferenceInto(divMembers[d], t, n, u, emptyLeaders, divisionIndex, draw, pctArr, divBuf);
      leaders[divBuf[0]] = 1;
    }

    let outLen = 0;
    const runBase = run * n;
    for (let c = 0; c < 2; c++) {
      const cLen = seedConferenceInto(confTeams[c], t, n, u, leaders, divisionIndex, draw, pctArr, seedBuf, playoffCut);
      for (let s = 0; s < cLen; s++) odds[seedBuf[s]].seed[s]++;
      const cCut = cutArr[c];
      if (cLen > 5) cCut[6][t.wins[seedBuf[5]]]++;
      if (cLen > 7) cCut[8][t.wins[seedBuf[7]]]++;
      if (cLen > 9) cCut[10][t.wins[seedBuf[9]]]++;

      if (isPlayIn) {
        const s7 = seedBuf[6], s8 = seedBuf[7], s9 = seedBuf[8], s10 = seedBuf[9];
        odds[s7].playIn++; odds[s8].playIn++; odds[s9].playIn++; odds[s10].playIn++;
        const pi = piLock[c];
        let seven: number, loserA: number;
        if (pi.g78) {
          seven = pi.g78[0]; loserA = pi.g78[1];
        } else {
          const aWon = u() < phi((strength[s7] - strength[s8] + playoffHome) * invSigma);
          seven = aWon ? s7 : s8; loserA = aWon ? s8 : s7;
        }
        const bWinner = pi.g910
          ? pi.g910[0]
          : (u() < phi((strength[s9] - strength[s10] + playoffHome) * invSigma) ? s9 : s10);
        const eighth = pi.g8
          ? pi.g8[0]
          : (u() < phi((strength[loserA] - strength[bWinner] + playoffHome) * invSigma) ? loserA : bWinner);
        for (let k = 0; k < 6; k++) eight[k] = seedBuf[k];
        eight[6] = seven;
        eight[7] = eighth;
        for (let s = 6; s < cLen; s++) {
          const teamIdx = seedBuf[s];
          if (teamIdx !== seven && teamIdx !== eighth) outBuf[outLen++] = teamIdx;
        }
      } else {
        for (let k = 0; k < 8; k++) eight[k] = seedBuf[k];
        for (let s = 8; s < cLen; s++) outBuf[outLen++] = seedBuf[s];
      }

      for (let k = 0; k < 8; k++) odds[eight[k]].playoffs++;
      if (watched) for (let k = 0; k < 8; k++) watched.made[runBase + eight[k]] = 1;

      // 1 v 8, 4 v 5, 2 v 7, 3 v 6
      const p0x = eight[0], p0y = eight[7];
      firstRoundCounts[p0x * n + p0y]++;
      if (playSeries(r1Lock, p0x, p0y)) { r1Idx[0] = p0x; r1Seed[0] = 0; } else { r1Idx[0] = p0y; r1Seed[0] = 7; }
      const p1x = eight[3], p1y = eight[4];
      firstRoundCounts[p1x * n + p1y]++;
      if (playSeries(r1Lock, p1x, p1y)) { r1Idx[1] = p1x; r1Seed[1] = 3; } else { r1Idx[1] = p1y; r1Seed[1] = 4; }
      const p2x = eight[1], p2y = eight[6];
      firstRoundCounts[p2x * n + p2y]++;
      if (playSeries(r1Lock, p2x, p2y)) { r1Idx[2] = p2x; r1Seed[2] = 1; } else { r1Idx[2] = p2y; r1Seed[2] = 6; }
      const p3x = eight[2], p3y = eight[5];
      firstRoundCounts[p3x * n + p3y]++;
      if (playSeries(r1Lock, p3x, p3y)) { r1Idx[3] = p3x; r1Seed[3] = 2; } else { r1Idx[3] = p3y; r1Seed[3] = 5; }

      odds[r1Idx[0]].round2++; odds[r1Idx[1]].round2++; odds[r1Idx[2]].round2++; odds[r1Idx[3]].round2++;

      for (let m = 0; m < 2; m++) {
        const a = 2 * m, b = a + 1;
        const hiI = r1Seed[a] < r1Seed[b] ? r1Idx[a] : r1Idx[b];
        const hiS = r1Seed[a] < r1Seed[b] ? r1Seed[a] : r1Seed[b];
        const loI = r1Seed[a] < r1Seed[b] ? r1Idx[b] : r1Idx[a];
        const loS = r1Seed[a] < r1Seed[b] ? r1Seed[b] : r1Seed[a];
        if (playSeries(r2Lock, hiI, loI)) { semiIdx[m] = hiI; semiSeed[m] = hiS; }
        else { semiIdx[m] = loI; semiSeed[m] = loS; }
        odds[semiIdx[m]].confFinals++;
      }

      const hiI = semiSeed[0] < semiSeed[1] ? semiIdx[0] : semiIdx[1];
      const loI = semiSeed[0] < semiSeed[1] ? semiIdx[1] : semiIdx[0];
      const champ = playSeries(cfLock, hiI, loI) ? hiI : loI;
      odds[champ].finals++;
      fieldChamp[c] = champ;
    }

    // The Finals: home court to the actual Game 1 host if started, else the better record, then a draw.
    const e = fieldChamp[0], w = fieldChamp[1];
    const finRec = finLock.size ? finLock.get(e < w ? e * n + w : w * n + e) : undefined;
    let fHi: number, fLo: number;
    if (finRec) {
      fHi = finRec.hi;
      fLo = fHi === e ? w : e;
    } else {
      const pe = t.wins[e] / t.games[e], pw = t.wins[w] / t.games[w];
      fHi = pe > pw || (pe === pw && u() < 0.5) ? e : w;
      fLo = fHi === e ? w : e;
    }
    const winner = series(strength[fHi], strength[fLo], playoffHome, u, finRec?.wHi ?? 0, finRec?.wLo ?? 0) ? fHi : fLo;
    odds[winner].title++;
    if (watched) watched.title[runBase + winner] = 1;
    finalsCounts[fHi * n + fLo]++;

    // The lottery: the fourteen teams left out, worst record first, ties drawn; four picks drawn by combinations.
    for (let k = 0; k < outLen; k++) {
      const i = outBuf[k];
      draw[i] = u();
      outRatio[i] = t.wins[i] / t.games[i];
    }
    for (let k = 1; k < outLen; k++) {
      const cur = outBuf[k];
      const cr = outRatio[cur], cd = draw[cur];
      let j = k - 1;
      while (j >= 0 && (outRatio[outBuf[j]] > cr || (outRatio[outBuf[j]] === cr && draw[outBuf[j]] > cd))) {
        outBuf[j + 1] = outBuf[j];
        j--;
      }
      outBuf[j + 1] = cur;
    }
    let leftLen = outLen;
    let totalComb = 0;
    for (let s = 0; s < outLen; s++) {
      lotIdx[s] = outBuf[s];
      const c = LOTTERY[s] ?? 0;
      lotComb[s] = c;
      totalComb += c;
    }
    let pickedLen = 0;
    for (let p = 0; p < 4 && leftLen > 0; p++) {
      let r = u() * totalComb, k = 0;
      while (k < leftLen - 1 && r >= lotComb[k]) { r -= lotComb[k]; k++; }
      picked[pickedLen++] = lotIdx[k];
      totalComb -= lotComb[k];
      leftLen--;
      for (let m = k; m < leftLen; m++) { lotIdx[m] = lotIdx[m + 1]; lotComb[m] = lotComb[m + 1]; }
    }
    for (let p = 0; p < pickedLen; p++) odds[picked[p]].pick[p]++;
    for (let p = 0; p < leftLen; p++) odds[lotIdx[p]].pick[pickedLen + p]++;
  }

  const firstRound = new Map<string, number>();
  const finalsPairs = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const row = i * n;
    for (let j = 0; j < n; j++) {
      const fr = firstRoundCounts[row + j];
      if (fr) firstRound.set(`${abbrs[i]}-${abbrs[j]}`, fr);
      const fn = finalsCounts[row + j];
      if (fn) finalsPairs.set(`${abbrs[i]}-${abbrs[j]}`, fn);
    }
  }

  return {
    runs,
    teams: Object.fromEntries(abbrs.map((a, i) => [a, odds[i]])),
    firstRound,
    finalsPairs,
    cut,
    watched,
  };
}

/** A count's share of the runs. */
export const share = (count: number, runs: number) => count / runs;

/** The wins at quantile `q` of a team's final wins. */
export function winsAt(wins: readonly number[], q: number): number {
  const total = wins.reduce((s, x) => s + x, 0);
  let acc = 0;
  for (let k = 0; k < wins.length; k++) {
    acc += wins[k];
    if (acc >= q * total) return k;
  }
  return wins.length - 1;
}

export const meanWins = (wins: readonly number[]) => wins.reduce((s, x, k) => s + x * k, 0) / wins.reduce((s, x) => s + x, 0);

/**
 * How much one game moves each team's chances: the share of runs a team made the playoffs (or won the title) when
 * the home side won the watched game, less when it lost. Read from the same runs, so it carries their noise.
 */
export function stakes(p: Projection, abbrs: Abbr[], what: "made" | "title" = "made"): Map<string, { abbr: Abbr; ifHome: number; ifAway: number }[]> {
  const w = p.watched;
  if (!w) return new Map();
  const n = abbrs.length;
  const flags = what === "made" ? w.made : w.title;
  return new Map(w.ids.map((id, k) => {
    const homeWon = w.homeWon[k];
    let hw = 0;
    for (let r = 0; r < p.runs; r++) hw += homeWon[r];
    const rows = abbrs.map((abbr, i) => {
      let a = 0, b = 0;
      for (let r = 0; r < p.runs; r++) if (flags[r * n + i]) { if (homeWon[r]) a++; else b++; }
      return { abbr, ifHome: hw ? a / hw : 0, ifAway: p.runs - hw ? b / (p.runs - hw) : 0 };
    });
    return [id, rows];
  }));
}

/** How a season filled its playoff field: the play-in from 2020-21 on. */
export const formatOf = (season: string): Format => (season >= "2020-21" ? "play-in" : "top-8");

/** Each team's rating at the end of `day` (or the latest day before it), the shown rating, as one step. */
export function shownOutlook(model: Season, day: string): Outlook {
  const snap = [...model.series].reverse().find((s) => s.day <= day) ?? model.series[0];
  const r = snap?.r ?? model.r;
  return Object.fromEntries(model.abbrs.map((a) => [a, [{ day, rating: r[a] }]]));
}

/** Known postseason play-in outcomes and playoff series scores through `day`, or undefined when none exist yet. */
export function postseasonAt(model: Season, day: string): Postseason | undefined {
  const playedPost = model.results.filter((r) => r.day <= day && stage(r.game.note).phase !== "regular");
  const dayGames = model.results.filter((r) => r.day === day);
  const neutral = playedPost.length
    ? playedPost.every((r) => r.game.neutral)
    : dayGames.length > 0 && dayGames.every((r) => r.game.neutral);
  if (!playedPost.length && !neutral) return undefined;

  const playIn: Postseason["playIn"] = { East: {}, West: {} };
  const series: Postseason["series"] = { r1: {}, r2: {}, cf: {}, finals: {} };

  for (const r of playedPost) {
    const g = r.game;
    const note = g.note ?? "";
    const winner = g.hs! > g.as! ? g.home : g.away;
    const loser = g.hs! > g.as! ? g.away : g.home;
    const pi = /^NBA Play-In - (East|West) - (7th Place vs 8th Place|9th Place vs 10th Place|8th Seed Game)$/.exec(note);
    if (pi) {
      const conf = pi[1] as Conference;
      const slot = pi[2] === "7th Place vs 8th Place" ? "g78" : pi[2] === "9th Place vs 10th Place" ? "g910" : "g8";
      playIn[conf][slot] = { winner, loser };
      continue;
    }
    let round: PlayoffRound | null = null;
    let gameNum = 0;
    let m: RegExpExecArray | null;
    if ((m = /^(?:East|West) 1st Round - Game (\d+)$/.exec(note))) { round = "r1"; gameNum = Number(m[1]); }
    else if ((m = /^(?:East|West) Semifinals - Game (\d+)$/.exec(note))) { round = "r2"; gameNum = Number(m[1]); }
    else if ((m = /^(?:East|West) Finals - Game (\d+)$/.exec(note))) { round = "cf"; gameNum = Number(m[1]); }
    else if ((m = /^NBA Finals - Game (\d+)$/.exec(note))) { round = "finals"; gameNum = Number(m[1]); }
    if (round) {
      const key = g.home < g.away ? `${g.home}-${g.away}` : `${g.away}-${g.home}`;
      const entry = (series[round][key] ??= { wins: { [g.home]: 0, [g.away]: 0 } });
      entry.wins[winner] = (entry.wins[winner] ?? 0) + 1;
      if (gameNum === 1 || gameNum === 2 || gameNum === 5 || gameNum === 7) entry.hi = g.home;
      else if (gameNum === 3 || gameNum === 4 || gameNum === 6) entry.hi = g.away;
    }
  }
  return { ...(neutral ? { neutral: true } : {}), playIn, series };
}

/**
 * The season as it stood at the end of `day`: the standings games final by then as played, every later
 * standings game in the file, played or not, as a fixture (with `extra` games the file lacks), and any
 * play-in or playoff results final by then once the regular season is complete.
 */
export function setupAt(
  model: Season,
  day: string,
  drift: Drift,
  opts: { outlook?: Outlook; playoffRatings?: Record<Abbr, number>; extra?: Fixture[]; format?: Format } = {},
): Setup {
  const counts = (g: Game) => stage(g.note).standings;
  const played = model.results.filter((r) => r.day <= day && counts(r.game)).map((r) => ({ home: r.game.home, away: r.game.away, homeWon: r.game.hs! > r.game.as! }));
  // Every game not yet final is still to play, a postponed one included, whatever day the file gives it.
  const later = [...model.results.filter((r) => r.day > day).map((r) => r.game), ...model.upcoming].filter(counts);
  const fixtures: Fixture[] = later.map((g) => ({ id: g.id, day: dayKey(g.t), home: g.home, away: g.away, edge: (g.neutral ? 0 : model.home) + (model.b2b[g.id] ?? 0) }));
  const allFixtures = [...fixtures, ...(opts.extra ?? [])].sort((x, y) => x.day.localeCompare(y.day) || x.id.localeCompare(y.id));
  const postseason = allFixtures.length === 0 ? postseasonAt(model, day) : undefined;
  return {
    abbrs: model.abbrs,
    played,
    fixtures: allFixtures,
    outlook: opts.outlook ?? shownOutlook(model, day),
    ...(opts.playoffRatings ? { playoffRatings: opts.playoffRatings } : {}),
    home: model.home,
    format: opts.format ?? formatOf(model.data.season),
    today: day,
    drift,
    ...(postseason ? { postseason } : {}),
  };
}
