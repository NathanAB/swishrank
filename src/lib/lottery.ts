// Interactive NBA Draft Lottery engine (exact 14x14 pick probabilities and browser-safe simulator).
// Uses the league's post-2019 lottery combination weights (src/lib/project.ts LOTTERY), kept self-contained
// so browser scripts can import drawLottery() without pulling in server-only dependencies.
import type { Abbr, Season } from "./elo.ts";
import type { SeasonOdds } from "./odds.ts";
import { conferenceOf, standingsRecord, type Conference } from "./teams.ts";

/** Official NBA lottery combinations out of 1,000 for pre-lottery seeds 1 through 14 (since 2019). */
export const LOTTERY_WEIGHTS: readonly number[] = [
  140, 140, 140, 125, 105, 90, 75, 60, 45, 30, 20, 15, 10, 5,
];

export type LotterySeed = {
  /** Pre-lottery slot, 1 (worst record) through 14. */
  seed: number;
  abbr: Abbr;
  name: string;
  short: string;
  tint: string;
  conference: Conference;
  wins: number;
  losses: number;
  /** Projected regular-season wins from SwishRank's 20,000-sim projection, or null if unavailable. */
  projWins: number | null;
  /** SwishRank season-simulated No. 1 pick chance (0–100) from currentOdds(). */
  simFirstPick: number | null;
  /** SwishRank season-simulated top-4 pick chance (0–100) from currentOdds(). */
  simTop4Pick: number | null;
  /** Exact No. 1 pick chance (0–100) for this pre-lottery seed slot. */
  slotFirstPick: number;
  /** Exact top-4 pick chance (0–100) for this pre-lottery seed slot. */
  slotTop4Pick: number;
  /** Team page URL. */
  href: string;
};

export type LotteryResult = {
  /** Final draft pick, 1 through 14. */
  pick: number;
  /** Positive means jumped up (e.g. +7 from seed 8 to pick 1); negative means dropped. */
  delta: number;
  /** Whether this team won one of the 4 drawn ping-pong ball slots. */
  drawn: boolean;
  entry: LotterySeed;
};

/**
 * Exact 14x14 pick probability matrix: matrix[seedIndex][pickIndex] is the exact probability (0 to 1)
 * that pre-lottery slot `seedIndex` (0-based) ends up with pick `pickIndex` (0-based).
 * Computed by exact enumeration of all 14 * 13 * 12 * 11 = 24,024 top-4 drawing sequences.
 */
export function exactPickMatrix(
  weights: readonly number[] = LOTTERY_WEIGHTS,
): number[][] {
  const n = weights.length;
  const total = weights.reduce((s, w) => s + w, 0);
  const matrix = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  if (n < 4 || total <= 0) return matrix;

  for (let a = 0; a < n; a++) {
    const wa = weights[a];
    const pa = wa / total;
    matrix[a][0] += pa;
    const remA = total - wa;
    for (let b = 0; b < n; b++) {
      if (b === a) continue;
      const wb = weights[b];
      const pab = pa * (wb / remA);
      matrix[b][1] += pab;
      const remB = remA - wb;
      for (let c = 0; c < n; c++) {
        if (c === a || c === b) continue;
        const wc = weights[c];
        const pabc = pab * (wc / remB);
        matrix[c][2] += pabc;
        const remC = remB - wc;
        for (let d = 0; d < n; d++) {
          if (d === a || d === b || d === c) continue;
          const p = pabc * (weights[d] / remC);
          matrix[d][3] += p;
          // Remaining teams take picks 5..14 (indices 4..13) in ascending pre-lottery seed order.
          let slot = 4;
          for (let i = 0; i < n; i++) {
            if (i === a || i === b || i === c || i === d) continue;
            matrix[i][slot++] += p;
          }
        }
      }
    }
  }
  return matrix;
}

/** Exact top-4 chance (0–100, rounded to 1 decimal) for each pre-lottery seed 1..14. */
export function slotOdds(
  weights: readonly number[] = LOTTERY_WEIGHTS,
): { first: number; top4: number }[] {
  const m = exactPickMatrix(weights);
  return m.map((row) => ({
    first: Math.round(row[0] * 1000) / 10,
    top4: Math.round((row[0] + row[1] + row[2] + row[3]) * 1000) / 10,
  }));
}

/** Simulates one official NBA draft lottery drawing over 14 pre-lottery seeds. */
export function drawLottery<T extends { seed: number }>(
  entries: readonly T[],
  rand: () => number = Math.random,
  weights: readonly number[] = LOTTERY_WEIGHTS,
): { pick: number; delta: number; drawn: boolean; entry: T }[] {
  const n = Math.min(entries.length, weights.length);
  const pool = entries
    .slice(0, n)
    .map((entry, idx) => ({ entry, weight: weights[idx] }));
  const winners: T[] = [];
  let remWeight = pool.reduce((s, p) => s + p.weight, 0);

  for (let k = 0; k < Math.min(4, pool.length); k++) {
    let target = rand() * remWeight;
    let pickIdx = pool.length - 1;
    for (let i = 0; i < pool.length; i++) {
      target -= pool[i].weight;
      if (target < 0) {
        pickIdx = i;
        break;
      }
    }
    const [chosen] = pool.splice(pickIdx, 1);
    remWeight -= chosen.weight;
    winners.push(chosen.entry);
  }

  const order: { entry: T; drawn: boolean }[] = [
    ...winners.map((entry) => ({ entry, drawn: true })),
    ...pool.map((p) => ({ entry: p.entry, drawn: false })),
  ];

  return order.map(({ entry, drawn }, idx) => {
    const pick = idx + 1;
    return { pick, delta: entry.seed - pick, drawn, entry };
  });
}

export type LotteryBoard = {
  /** 14 lottery teams ordered by SwishRank's projected finish (7 worst-playoff-odds per conference). */
  projected: LotterySeed[];
  /** 14 lottery teams ordered by current regular-season standings (7 worst records per conference). */
  current: LotterySeed[];
  /** Exact 14x14 probability matrix (0 to 1) for picks 1–14. */
  matrix: number[][];
};

/** Builds both the Projected and Current 14-team draft lottery boards for a season. */
export function buildLotteryBoard(
  model: Season,
  odds: SeasonOdds | null,
  lookOf: (abbr: Abbr) => { tint: string; href: string },
): LotteryBoard {
  const matrix = exactPickMatrix(LOTTERY_WEIGHTS);
  const slots = matrix.map((row) => ({
    first: Math.round(row[0] * 1000) / 10,
    top4: Math.round((row[0] + row[1] + row[2] + row[3]) * 1000) / 10,
  }));

  type RawTeam = {
    abbr: Abbr;
    conference: Conference;
    wins: number;
    losses: number;
    winPct: number;
    projWins: number | null;
    playoffs: number | null;
    simFirstPick: number | null;
    simTop4Pick: number | null;
    rating: number;
  };

  const all: RawTeam[] = [];
  for (const abbr of model.abbrs) {
    const conf = conferenceOf(abbr);
    if (!conf) continue;
    const [wins, losses] = standingsRecord(model, abbr);
    const o = odds?.teams[abbr];
    all.push({
      abbr,
      conference: conf,
      wins,
      losses,
      winPct: wins + losses > 0 ? wins / (wins + losses) : 0.5,
      projWins: o ? o.wins : null,
      playoffs: o ? o.playoffs : null,
      simFirstPick: o ? o.firstPick : null,
      simTop4Pick: o ? o.top4Pick : null,
      rating: model.r[abbr],
    });
  }

  const pickBottom7 = (
    list: RawTeam[],
    by: (a: RawTeam, b: RawTeam) => number,
  ): RawTeam[] => {
    const east = list
      .filter((t) => t.conference === "East")
      .sort(by)
      .slice(0, 7);
    const west = list
      .filter((t) => t.conference === "West")
      .sort(by)
      .slice(0, 7);
    return [...east, ...west].sort(by);
  };

  const byProjected = (a: RawTeam, b: RawTeam) =>
    (a.projWins ?? a.rating) - (b.projWins ?? b.rating) ||
    (a.playoffs ?? 50) - (b.playoffs ?? 50) ||
    a.rating - b.rating ||
    a.abbr.localeCompare(b.abbr);

  const byCurrent = (a: RawTeam, b: RawTeam) =>
    a.winPct - b.winPct ||
    a.wins - a.losses - (b.wins - b.losses) ||
    a.rating - b.rating ||
    a.abbr.localeCompare(b.abbr);

  const toSeeds = (picked: RawTeam[]): LotterySeed[] =>
    picked.map((t, i) => {
      const look = lookOf(t.abbr);
      return {
        seed: i + 1,
        abbr: t.abbr,
        name: model.data.teams[t.abbr].name,
        short: model.data.teams[t.abbr].short,
        tint: look.tint,
        conference: t.conference,
        wins: t.wins,
        losses: t.losses,
        projWins: t.projWins,
        simFirstPick: t.simFirstPick,
        simTop4Pick: t.simTop4Pick,
        slotFirstPick: slots[i]?.first ?? 0,
        slotTop4Pick: slots[i]?.top4 ?? 0,
        href: look.href,
      };
    });

  // For Projected, select the 7 teams per conference with the lowest playoff odds (tiebreak projected wins), then order by projected wins.
  const projEast = all
    .filter((t) => t.conference === "East")
    .sort(
      (a, b) => (a.playoffs ?? 50) - (b.playoffs ?? 50) || byProjected(a, b),
    )
    .slice(0, 7);
  const projWest = all
    .filter((t) => t.conference === "West")
    .sort(
      (a, b) => (a.playoffs ?? 50) - (b.playoffs ?? 50) || byProjected(a, b),
    )
    .slice(0, 7);
  const projected = toSeeds([...projEast, ...projWest].sort(byProjected));
  const current = toSeeds(pickBottom7(all, byCurrent));

  return { projected, current, matrix };
}
