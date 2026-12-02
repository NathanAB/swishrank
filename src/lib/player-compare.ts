// Compact dataset and pure helpers for the interactive NBA Player Comparison tool (/players/compare/).
// Built once per build from PlayerWorld and served as /players/compare.json so the browser can overlay
// any 2–4 NBA players from 2015–16 to today with zero server round-trips.
import type { Abbr } from "./elo.ts";
import { isOut, teamAt, type TeamLook } from "./player-chart.ts";
import { partsOf, standings, worthOf, type PlayerWorld } from "./player-page.ts";
import type { Athlete } from "./players.ts";
import { playerSlug } from "./routes.ts";

/** One sample point for a player: [dayIndex, ratingPer48Rounded, valueAGameRoundedOrNull]. */
export type ComparePoint = [i: number, v: number, t: number | null];

export type ComparePlayer = {
  id: Athlete;
  slug: string;
  name: string;
  link: string;
  team: Abbr;
  teamShort: string;
  tint: string;
  out: boolean;
  rank: number | null;
  of: number;
  /** Current value a game over replacement (rounded), or null if unranked. */
  total: number | null;
  /** Current rating per 48 minutes (rounded), or null if not active. */
  value: number | null;
  peakValue: number | null;
  peakDay: string | null;
  peakTotal: number | null;
  peakTotalDay: string | null;
  /** Current rating/48 decomposition (rounded): box score, plus-minus, team results. */
  box: number | null;
  onCourt: number | null;
  games: number | null;
  /** Expected minutes a game on his current team, or null. */
  minutes: number | null;
  /** Elo points his current team drops without him, or null. */
  teamDrop: number | null;
  pts: ComparePoint[];
};

export type FeaturedMatchup = {
  label: string;
  slugs: string[];
};

export type CompareDataset = {
  days: string[];
  seasons: { id: string; label: string; from: number; to: number }[];
  players: ComparePlayer[];
  featured: FeaturedMatchup[];
};

/** Well-known career rivalries to feature when both players are in the dataset (matched by normalized name). */
const CLASSIC_DUELS: readonly [string, string, string][] = [
  ["Nikola Jokic vs Giannis Antetokounmpo", "nikola jokic", "giannis antetokounmpo"],
  ["Shai Gilgeous-Alexander vs Luka Doncic", "shai gilgeous-alexander", "luka doncic"],
  ["LeBron James vs Stephen Curry", "lebron james", "stephen curry"],
  ["Victor Wembanyama vs Anthony Edwards", "victor wembanyama", "anthony edwards"],
];

export const normText = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/** Builds the compact /players/compare.json payload from PlayerWorld. */
export function buildCompareDataset(
  w: PlayerWorld,
  teams: Readonly<Record<Abbr, TeamLook>>,
  linkOf: (id: Athlete) => string | undefined,
): CompareDataset {
  const { full } = w;
  const at = full.days.length - 1;
  const lastDay = at >= 0 ? full.days[at] : "";
  const ranks = standings(full);
  const totalRanked = ranks.size;

  const players: ComparePlayer[] = [];
  for (const p of full.players) {
    const link = linkOf(p.id);
    if (!link) continue;
    const pts: ComparePoint[] = [];
    let peakValue: number | null = null;
    let peakDay: string | null = null;
    let peakTotal: number | null = null;
    let peakTotalDay: string | null = null;

    for (let i = 0; i < p.v.length; i++) {
      const v = p.v[i];
      if (v === null) continue;
      const t = p.total[i] ?? null;
      const rv = Math.round(v);
      const rt = t === null ? null : Math.round(t);
      pts.push([i, rv, rt]);
      if (peakValue === null || v > peakValue) {
        peakValue = v;
        peakDay = full.days[i];
      }
      if (t !== null && (peakTotal === null || t > peakTotal)) {
        peakTotal = t;
        peakTotalDay = full.days[i];
      }
    }

    // Keep everyone who is currently ranked OR has at least 4 rated samples so historical stars stay comparable.
    const place = ranks.get(p.id);
    if (!place && pts.length < 4) continue;

    const abbr = (at >= 0 ? teamAt(p, at) : p.stints.at(-1)?.[1]) ?? p.stints.at(-1)?.[1] ?? "";
    const look = teams[abbr] ?? { short: abbr, tint: "var(--line-other)" };
    const curV = at >= 0 ? p.v[at] : null;
    const curT = at >= 0 ? p.total[at] : null;
    const parts = curV !== null && lastDay ? partsOf(w.ratings, p.id, curV, lastDay) : null;
    const worth = worthOf(w.model, p.id, abbr || undefined);
    const teamDrop = worth ? Math.round(worth.league[worth.team] - worth.without) : null;

    players.push({
      id: p.id,
      slug: playerSlug(p.id, p.name),
      name: p.name,
      link,
      team: abbr,
      teamShort: look.short,
      tint: look.tint,
      out: at >= 0 && curT !== null && isOut(p, at),
      rank: place?.rank ?? null,
      of: totalRanked,
      total: curT === null ? null : Math.round(curT),
      value: curV === null ? null : Math.round(curV),
      peakValue: peakValue === null ? null : Math.round(peakValue),
      peakDay,
      peakTotal: peakTotal === null ? null : Math.round(peakTotal),
      peakTotalDay,
      box: parts ? Math.round(parts.box) : null,
      onCourt: parts ? Math.round(parts.onCourt) : null,
      games: parts ? Math.round(parts.games) : null,
      minutes: worth ? Math.round(worth.minutes) : null,
      teamDrop,
      pts,
    });
  }

  players.sort((a, b) => {
    if (a.rank !== null && b.rank !== null) return a.rank - b.rank || (b.total ?? -999) - (a.total ?? -999);
    if (a.rank !== null) return -1;
    if (b.rank !== null) return 1;
    return (b.peakTotal ?? -999) - (a.peakTotal ?? -999) || (b.peakValue ?? -999) - (a.peakValue ?? -999) || a.name.localeCompare(b.name);
  });

  const featured: FeaturedMatchup[] = [];
  const seenPairs = new Set<string>();
  const addFeatured = (label: string, list: ComparePlayer[]) => {
    if (list.length < 2) return;
    const key = list.map((p) => p.id).sort((a, b) => a - b).join(",");
    if (seenPairs.has(key)) return;
    seenPairs.add(key);
    featured.push({ label, slugs: list.map((p) => p.slug) });
  };

  if (players.length >= 2) {
    addFeatured(`#1 vs #2: ${players[0].name.split(" ").at(-1)} vs ${players[1].name.split(" ").at(-1)}`, [players[0], players[1]]);
  }
  if (players.length >= 3) {
    addFeatured("Top 3 in the NBA", players.slice(0, 3));
  }
  const byNorm = new Map(players.map((p) => [normText(p.name), p]));
  for (const [label, aName, bName] of CLASSIC_DUELS) {
    const a = byNorm.get(aName);
    const b = byNorm.get(bName);
    if (a && b) addFeatured(label, [a, b]);
  }

  return { days: full.days, seasons: full.seasons, players, featured: featured.slice(0, 5) };
}

/** Resolves a list of URL slugs (or numeric ESPN ids) to up to `max` unique ComparePlayers. */
export function resolveCompared(data: CompareDataset, raw: readonly string[], max = 4): ComparePlayer[] {
  const bySlug = new Map(data.players.map((p) => [p.slug, p]));
  const byId = new Map(data.players.map((p) => [String(p.id), p]));
  const picked: ComparePlayer[] = [];
  const seen = new Set<number>();
  for (const token of raw) {
    const clean = token.trim().toLowerCase();
    if (!clean) continue;
    const hit = bySlug.get(clean) ?? byId.get(clean) ?? data.players.find((p) => p.slug.startsWith(`${clean}-`) || normText(p.name) === clean);
    if (hit && !seen.has(hit.id)) {
      seen.add(hit.id);
      picked.push(hit);
      if (picked.length >= max) break;
    }
  }
  if (picked.length > 0) return picked;
  const fallback = data.featured[0]?.slugs.map((s) => bySlug.get(s)).filter((p): p is ComparePlayer => Boolean(p)) ?? [];
  return fallback.length >= 2 ? fallback : data.players.slice(0, 2);
}

/** Accent-insensitive autocomplete over ComparePlayers, excluding already-selected ids. */
export function searchComparePlayers(
  players: readonly ComparePlayer[],
  rawQuery: string,
  exclude: ReadonlySet<number> = new Set(),
  limit = 8,
): ComparePlayer[] {
  const q = normText(rawQuery);
  const pool = players.filter((p) => !exclude.has(p.id));
  if (!q) return pool.slice(0, limit);
  const tokens = q.split(/\s+/).filter(Boolean);
  return pool
    .map((p) => {
      const name = normText(p.name);
      const team = normText(`${p.team} ${p.teamShort}`);
      let score = 0;
      for (const tok of tokens) {
        let best = 0;
        if (name === tok) best = 4;
        else if (name.startsWith(tok)) best = 3;
        else if (name.includes(` ${tok}`)) best = 2;
        else if (name.includes(tok) || team.includes(tok)) best = 1;
        if (best === 0) return { p, score: 0 };
        score += best;
      }
      return { p, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || (a.p.rank ?? 9999) - (b.p.rank ?? 9999) || (b.p.peakTotal ?? -999) - (a.p.peakTotal ?? -999))
    .slice(0, limit)
    .map((x) => x.p);
}
