// Every currently ranked player for the players page's searchable table, and the lightweight site-wide search index
// (src/pages/search.json.ts) that powers the quick-jump dialog. searchItems() is pure and browser-safe so tests and
// the browser script share the exact same ranking and accent-insensitive matching rules.
import type { Abbr } from "./elo.ts";
import { dayKey } from "./elo.ts";
import { matchup, pct, rating, shortDay } from "./format.ts";
import { nextDays } from "./fixtures.ts";
import { isOut, teamAt, type TeamLook } from "./player-chart.ts";
import { lastActiveDay, latestScale, partsOf, roundedParts, standings, worthOf, type PlayerWorld } from "./player-page.ts";
import type { Athlete } from "./players.ts";
import { href, type SeasonRef } from "./routes.ts";
import type { Season } from "./elo.ts";

export type DirectoryRow = {
  rank: number;
  id: Athlete;
  name: string;
  link: string;
  team: Abbr;
  teamShort: string;
  tint: string;
  out: boolean;
  /** Player rating (points a game over replacement). */
  total: number;
  /** Box score part of rating above replacement (exact float for sorting). */
  box: number | null;
  /** Presence part of rating beyond box score (exact float for sorting). */
  presence: number | null;
  /** Rounded display integers guaranteed to satisfy boxShown + presenceShown === Math.round(total). */
  boxShown: number | null;
  presenceShown: number | null;
  /** Change in rating since the season's opening sample. */
  seasonChange: number | null;
  /** Recent minutes per game (20-game playing load used for Total Rating, falling back to team rotation minutes). */
  minutes: number | null;
};

/** Every player ranked at the latest sample, in rank order, with his team, rating breakdown and season move. */
export function buildDirectory(
  w: PlayerWorld,
  teams: Readonly<Record<Abbr, TeamLook>>,
  linkOf: (id: Athlete) => string | undefined,
): DirectoryRow[] {
  const at = w.full.days.length - 1;
  if (at < 0) return [];
  const lastDay = w.full.days[at];
  const season = w.full.seasons.at(-1)!;
  const ranks = standings(w.full);
  const rows: DirectoryRow[] = [];
  for (const p of w.full.players) {
    const total = p.total[at];
    const place = ranks.get(p.id);
    if (total === null || !place) continue;
    const link = linkOf(p.id);
    if (!link) continue;
    const abbr = teamAt(p, at) ?? "";
    const look = teams[abbr] ?? { short: abbr, tint: "var(--line-other)" };
    const parts = partsOf(w.ratings, p.id, total, lastDay, { ...latestScale(w.full, p.id), activeDay: lastActiveDay(w, p.id) });
    const shown = parts ? roundedParts(parts) : null;
    const opening = p.total[season.from];
    const load = w.full.latest?.loads[p.id];
    const worth = load !== undefined && load > 0 ? null : worthOf(w.model, p.id, abbr || undefined);
    rows.push({
      rank: place.rank,
      id: p.id,
      name: p.name,
      link,
      team: abbr,
      teamShort: look.short,
      tint: look.tint,
      out: isOut(p, at),
      total,
      box: parts ? parts.box : null,
      presence: parts ? parts.presence : null,
      boxShown: shown ? shown.box : null,
      presenceShown: shown ? shown.presence : null,
      seasonChange: opening === null ? null : Math.round(total) - Math.round(opening),
      minutes: load !== undefined && load > 0 ? Math.round(load) : worth ? Math.round(worth.minutes) : null,
    });
  }
  return rows.sort((a, b) => a.rank - b.rank || b.total - a.total || a.name.localeCompare(b.name));
}

/** Compact JSON types for /search.json. */
export type SearchTeam = { a: Abbr; n: string; s: string; t: string; r: number; k: number; u: string };
export type SearchPlayer = { n: string; a: Abbr; s: string; t: string; v: number | null; k: number | null; u: string; o?: 1 };
export type SearchGame = { l: string; d: string; p: string; u: string };
export type SearchPage = { n: string; d: string; k: string; u: string };
export type SearchIndex = { teams: SearchTeam[]; players: SearchPlayer[]; games: SearchGame[]; pages?: SearchPage[] };

/** Builds the site-wide search index from the current season and every player with a page. */
export function buildSearchIndex(
  season: SeasonRef & { model: Season },
  today: string,
  w: PlayerWorld,
  teams: Readonly<Record<Abbr, TeamLook & { name: string }>>,
  pageIds: readonly Athlete[],
  linkOf: (id: Athlete) => string | undefined,
): SearchIndex {
  const m = season.model;
  const searchTeams: SearchTeam[] = m.order.map((a) => ({
    a,
    n: m.data.teams[a].name,
    s: m.data.teams[a].short,
    t: teams[a]?.tint ?? "var(--line-other)",
    r: Number(rating(m.r[a])),
    k: m.rank[a],
    u: href({ kind: "team", season, abbr: a }),
  }));

  const at = w.full.days.length - 1;
  const ranks = standings(w.full);
  const byId = new Map(w.full.players.map((p) => [p.id, p]));
  const searchPlayers: SearchPlayer[] = [];
  for (const id of pageIds) {
    const p = byId.get(id);
    const u = linkOf(id);
    if (!p || !u) continue;
    const total = at >= 0 ? p.total[at] : null;
    const place = ranks.get(id);
    const abbr = (at >= 0 ? teamAt(p, at) : p.stints.at(-1)?.[1]) ?? "";
    const look = teams[abbr] ?? { short: abbr, tint: "var(--line-other)" };
    searchPlayers.push({
      n: p.name,
      a: abbr,
      s: look.short,
      t: look.tint,
      v: total === null ? null : Math.round(total),
      k: place?.rank ?? null,
      u,
      ...(at >= 0 && total !== null && isOut(p, at) ? { o: 1 } : {}),
    });
  }
  searchPlayers.sort((x, y) => {
    if (x.k !== null && y.k !== null) return x.k - y.k || x.n.localeCompare(y.n);
    if (x.k !== null) return -1;
    if (y.k !== null) return 1;
    return x.n.localeCompare(y.n);
  });

  const days = nextDays(m, today, 3);
  const searchGames: SearchGame[] = days.flatMap((day) =>
    day.fixtures.map((f) => {
      const [away, home] = f.lines;
      const fav = f.fav === "h" ? home : away;
      return {
        l: matchup(m.data.teams[away.abbr].short, m.data.teams[home.abbr].short, f.game.neutral),
        d: shortDay(dayKey(f.game.t)),
        p: `${m.data.teams[fav.abbr].short} ${pct(fav.chance)}`,
        u: href({ kind: "game", season, game: f.game }),
      };
    }),
  );

  const pages: SearchPage[] = [
    { n: "Today's games and injuries", d: "Today", k: "today tonight predictions picks win probabilities injury impact", u: href({ kind: "today" }) },
    { n: "NBA injury report", d: "Injuries", k: "injury report questionable doubtful out probable play rate", u: href({ kind: "injury-report" }) },
    { n: "Draft lottery simulator", d: "Lottery", k: "draft lottery simulator odds tankathon ping pong pick", u: href({ kind: "lottery" }) },
    { n: "Strength of schedule", d: "Schedule", k: "strength of schedule sos remaining hardest easiest b2b", u: href({ kind: "schedule" }) },
    { n: "Compare NBA players", d: "Players", k: "compare players vs head to head career chart", u: href({ kind: "compare" }) },
    { n: "Playoff and title odds", d: "Odds", k: "playoff odds title finals cutoffs standings", u: href({ kind: "odds", season }) },
    { n: "Track record vs Vegas", d: "Record", k: "track record accuracy vegas log loss calibration upsets", u: href({ kind: "record" }) },
    { n: "Data and feeds", d: "Data", k: "open data api json rss feed llms", u: href({ kind: "data" }) },
  ];

  return { teams: searchTeams, players: searchPlayers, games: searchGames, pages };
}

/** Accent-insensitive, lowercased search string. */
export const normQuery = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

function matchScore(haystack: string, q: string): number {
  if (!q) return 1;
  if (haystack === q) return 4;
  if (haystack.startsWith(q)) return 3;
  if (haystack.includes(` ${q}`)) return 2;
  if (haystack.includes(q)) return 1;
  return 0;
}

export type SearchHits = { pages: SearchPage[]; teams: SearchTeam[]; games: SearchGame[]; players: SearchPlayer[] };

/** Ranks matching pages, teams, upcoming games and players for a search query. Empty query returns top teams, games and players. */
export function searchItems(index: SearchIndex, rawQuery: string, limits = { pages: 4, teams: 5, games: 4, players: 8 }): SearchHits {
  const q = normQuery(rawQuery);
  if (!q) {
    return {
      pages: (index.pages ?? []).slice(0, 4),
      teams: index.teams.slice(0, 5),
      games: index.games.slice(0, 4),
      players: index.players.slice(0, 6),
    };
  }
  const tokens = q.split(/\s+/).filter(Boolean);
  const scoreFields = (fields: string[]) => {
    let total = 0;
    for (const tok of tokens) {
      let best = 0;
      for (const f of fields) best = Math.max(best, matchScore(normQuery(f), tok));
      if (best === 0) return 0;
      total += best;
    }
    return total;
  };

  const pages = (index.pages ?? [])
    .map((p) => ({ item: p, score: scoreFields([p.n, p.k, p.d]) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limits.pages)
    .map((x) => x.item);

  const teams = index.teams
    .map((t) => ({ item: t, score: scoreFields([t.n, t.s, t.a]) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.item.k - b.item.k)
    .slice(0, limits.teams)
    .map((x) => x.item);

  const games = index.games
    .map((g) => ({ item: g, score: scoreFields([g.l, g.d]) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limits.games)
    .map((x) => x.item);

  const players = index.players
    .map((p) => ({ item: p, score: scoreFields([p.n, p.s, p.a]) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.item.k !== null && b.item.k !== null) return a.item.k - b.item.k;
      if (a.item.k !== null) return -1;
      if (b.item.k !== null) return 1;
      return a.item.n.localeCompare(b.item.n);
    })
    .slice(0, limits.players)
    .map((x) => x.item);

  return { pages, teams, games, players };
}
