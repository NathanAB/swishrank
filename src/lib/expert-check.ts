// A sanity check of the players ranking against expert judgments: All-NBA and MVP votes, and The Ringer's Top 100
// (scripts/expert-lists/). Experts are a check, not a target: nothing here tunes the model or the ranking. It flags
// players the two sides rank far apart, which is where a ranking is most likely to be wrong, and gives one rank
// correlation per list for scale. scripts/expert-check.ts runs it over every season; `npm run expert-check`.
import { normName } from "./nba-report.ts";
import type { Athlete } from "./players.ts";

/** A rated player on a day: his per-48 rating, and his minutes per game and games played that season so far. */
export type Rated = { id: Athlete; name: string; rate: number; mpg: number; games: number };

/** Games a player needs that season to be ranked by his total, so a player back for a game or two isn't ranked on old form. */
export const MIN_GAMES = 5;
/** The rate ranks whose median rating sets the replacement level: a player a team can sign at any time. */
export const REPLACEMENT_RANKS = [301, 400] as const;

/** Replacement level: the median per-48 rating of the players ranked 301st to 400th by it, or the lowest when fewer are rated. */
export function replacement(rates: readonly number[]): number {
  const sorted = [...rates].sort((a, b) => b - a);
  const [from, to] = REPLACEMENT_RANKS;
  const band = sorted.slice(from - 1, to);
  if (!band.length) return sorted.at(-1) ?? 0;
  const mid = Math.floor(band.length / 2);
  return band.length % 2 ? band[mid] : (band[mid - 1] + band[mid]) / 2;
}

/** Points a game over a replacement player: (rating - replacement) times minutes per game, over 48. */
export const total = (r: Rated, repl: number) => ((r.rate - repl) * r.mpg) / 48;

/** The two rankings a players page could use. */
export type Basis = "rate" | "total";

/** Each player's rank, 1 first, by `basis`; ranking by total leaves out players with fewer than MIN_GAMES games. */
export function ranks(rows: readonly Rated[], basis: Basis): Map<Athlete, number> {
  const repl = replacement(rows.map((r) => r.rate));
  const pool = basis === "rate" ? [...rows] : rows.filter((r) => r.games >= MIN_GAMES);
  const key = (r: Rated) => (basis === "rate" ? r.rate : total(r, repl));
  return new Map(pool.sort((a, b) => key(b) - key(a)).map((r, i) => [r.id, i + 1]));
}

/** A name's first initial and last name, after normName: "Norm Powell" and "Norman Powell" both give "n powell". */
const initialKey = (name: string) => {
  const words = normName(name).split(" ");
  return `${words[0]?.[0] ?? ""} ${words.slice(1).join(" ")}`;
};

/**
 * Expert names to our players among `rows`: the one player with the same normName, or else the one with the same first
 * initial and last name, which takes nicknames such as "Herb Jones"; and the names neither finds exactly one of.
 */
export function matchNames(names: readonly string[], rows: readonly Rated[]): { ids: Map<string, Athlete>; unmatched: string[] } {
  const index = (key: (n: string) => string) => {
    const out = new Map<string, Athlete[]>();
    for (const r of rows) out.set(key(r.name), [...(out.get(key(r.name)) ?? []), r.id]);
    return out;
  };
  const byName = index(normName), byInitial = index(initialKey);
  const ids = new Map<string, Athlete>();
  const unmatched: string[] = [];
  for (const n of names) {
    const exact = byName.get(normName(n)), loose = byInitial.get(initialKey(n));
    const found = exact?.length === 1 ? exact : loose?.length === 1 ? loose : null;
    if (found) ids.set(n, found[0]);
    else unmatched.push(n);
  }
  return { ids, unmatched };
}

/** A player the two sides rank far apart: our rank and theirs, null where a side doesn't rank him, and why he's flagged. */
export type Flag = { name: string; ours: number | null; theirs: number | null; why: string };

/** How far apart a ranked list and ours must be to flag: one side's top TOP, the other's beyond FAR or unranked. */
export const LIST_RULE = { top: 25, far: 75 } as const;

/**
 * Flags against a ranked list (best first): a player in its top 25 whom we rank beyond 75 or not at all, and a player
 * in our top 25 whom it ranks beyond 75 or leaves out.
 */
export function listFlags(list: readonly string[], rows: readonly Rated[], ours: ReadonlyMap<Athlete, number>): Flag[] {
  const { ids } = matchNames(list, rows);
  const theirsOf = new Map<Athlete, number>([...ids].map(([n, id]) => [id, list.indexOf(n) + 1]));
  const flags: Flag[] = [];
  list.forEach((n, i) => {
    const id = ids.get(n);
    const o = id === undefined ? null : ours.get(id) ?? null;
    if (i + 1 <= LIST_RULE.top && (o === null || o > LIST_RULE.far)) flags.push({ name: n, ours: o, theirs: i + 1, why: o === null ? "their top 25, unranked by us" : "their top 25, our beyond 75" });
  });
  for (const r of rows) {
    const o = ours.get(r.id);
    if (o === undefined || o > LIST_RULE.top) continue;
    const t = theirsOf.get(r.id) ?? null;
    if (t === null || t > LIST_RULE.far) flags.push({ name: r.name, ours: o, theirs: t, why: t === null ? "our top 25, not on their list" : "our top 25, their beyond 75" });
  }
  return flags.sort((a, b) => Math.min(a.ours ?? 999, a.theirs ?? 999) - Math.min(b.ours ?? 999, b.theirs ?? 999));
}

/** One season's award votes, as scripts/expert-lists/awards.json holds them. */
export type Votes = { mvp: { name: string; share: number }[]; allNba: { name: string; points: number; team: 1 | 2 | 3 | null }[] };

/** How far off award votes must be to flag: an All-NBA pick beyond 50 of ours, our top 10 without an All-NBA vote, an MVP top 5 beyond 25 of ours. */
export const AWARD_RULE = { allNbaFar: 50, ourTop: 10, mvpTop: 5, mvpFar: 25 } as const;

/** Flags against a season's award votes, by AWARD_RULE. */
export function awardFlags(votes: Votes, rows: readonly Rated[], ours: ReadonlyMap<Athlete, number>): Flag[] {
  const { ids } = matchNames([...votes.allNba.map((v) => v.name), ...votes.mvp.map((v) => v.name)], rows);
  const rankOf = (n: string) => { const id = ids.get(n); return id === undefined ? null : ours.get(id) ?? null; };
  const flags: Flag[] = [];
  for (const v of votes.allNba) {
    const o = rankOf(v.name);
    if (v.team !== null && (o === null || o > AWARD_RULE.allNbaFar)) flags.push({ name: v.name, ours: o, theirs: v.team, why: `All-NBA ${["1st", "2nd", "3rd"][v.team - 1]} team, ${o === null ? "unranked by us" : "our beyond 50"}` });
  }
  const mvp = [...votes.mvp].sort((a, b) => b.share - a.share);
  mvp.slice(0, AWARD_RULE.mvpTop).forEach((v, i) => {
    const o = rankOf(v.name);
    if (o === null || o > AWARD_RULE.mvpFar) flags.push({ name: v.name, ours: o, theirs: i + 1, why: `MVP voting no. ${i + 1}, ${o === null ? "unranked by us" : "our beyond 25"}` });
  });
  const voted = new Set([...votes.allNba.map((v) => v.name), ...votes.mvp.map((v) => v.name)].flatMap((n) => (ids.has(n) ? [ids.get(n)!] : [])));
  for (const r of rows) {
    const o = ours.get(r.id);
    if (o !== undefined && o <= AWARD_RULE.ourTop && !voted.has(r.id)) flags.push({ name: r.name, ours: o, theirs: null, why: "our top 10, no All-NBA or MVP vote" });
  }
  return flags;
}

/** Spearman's rank correlation of paired values, ties given their mean rank; NaN with fewer than 3 pairs. */
export function spearman(pairs: readonly (readonly [number, number])[]): number {
  if (pairs.length < 3) return NaN;
  const rank = (xs: number[]) => {
    const order = xs.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]);
    const out = new Array<number>(xs.length);
    for (let i = 0; i < order.length; ) {
      let j = i;
      while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
      for (let k = i; k <= j; k++) out[order[k][1]] = (i + j) / 2 + 1;
      i = j + 1;
    }
    return out;
  };
  const a = rank(pairs.map((p) => p[0])), b = rank(pairs.map((p) => p[1]));
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const ma = mean(a), mb = mean(b);
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return num / Math.sqrt(da * db);
}
