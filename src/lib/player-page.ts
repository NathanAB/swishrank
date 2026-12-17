// One player's page (src/pages/players/[player].astro), worked out from what the site already computes: his rating and
// his points a game over replacement at every sample of the timeline walk (lib/player-timeline.ts walkTimeline, which keeps every player, not only the
// players page's top 12), the current season's model (lib/elo.ts compute) for his team and what he is worth to it, and
// the season's inputs for what his value is made of and his games.
import { dayKey, ELO_PER_SIGMA, PARAMS, type Abbr, type Season } from "./elo.ts";
import { figure, signed } from "./format.ts";
import { firstFull, isOut, ranking } from "./player-chart.ts";
import { KEEP_TOP, type PlayerTimeline, type TimelinePlayer } from "./player-timeline.ts";
import type { Athlete, BoxLine, BoxRatings, SeasonBox } from "./players.ts";
import type { GameRef } from "./routes.ts";
import { SITE } from "./site.ts";

const SCALE = ELO_PER_SIGMA / PARAMS.sigma;
/**
 * Share of the scaled box rating shown as "Box score", so "Plus-minus" is measured against 1x the box rating instead of
 * boxPrior x when boxPrior > 1. Under V6 (a = 0.24, weight = 0.14, boxPrior = 2), 0.24 B + 0.14 (x - 2 B) is rewritten
 * as 0.10 B + 0.14 (x - B), so Box score + Plus-minus is unchanged while stars with strong plus-minus show positive.
 */
export const BOX_SHARE =
  SITE.onCourt && SITE.onCourt.boxPrior > 1
    ? ((SITE.box?.a ?? PARAMS.players.a) - SITE.onCourt.weight * (SITE.onCourt.boxPrior - 1)) / (SITE.box?.a ?? PARAMS.players.a)
    : 1;

/** A sample of his rating: its day, his rating, his top-KEEP_TOP place, and 1 when ranked while out. */
export type Sample = [day: string, rating: number, rank: number | null, out?: 1];

/** His team now, what his rating counts for in its lineup, and its rating with him and with his slot a gap slot. */
export type Worth = {
  team: Abbr;
  /** His expected minutes a game. */
  minutes: number;
  /** The lineup counts him out for weeks: the team's rating already has his gap slot. */
  out: boolean;
  /** Every team's shown rating, his team's with him. */
  league: Record<Abbr, number>;
  /** His team's rating with his slot a gap slot; his team's rating when he is out. */
  without: number;
};

/** His rating split into box score (above replacement) and presence (on-court and game-result impact beyond box score). */
export type Parts = { box: number; presence: number; value: number };

/** One game of the season under way, dated by its Eastern day, with his rating after it and how far that day moved it. */
export type GameRow = {
  day: string;
  game: GameRef;
  note: string | null;
  team: Abbr;
  opp: Abbr;
  home: boolean;
  neutral: boolean;
  us: number;
  them: number;
  line: BoxLine;
  after: number | null;
  change: number | null;
};

/** Why a player isn't ranked now: short of MIN_MINUTES, no game lately (lib/player-total.ts), or none this season. */
export type Unranked = "minutes" | "lately" | "season";

export type PlayerView = {
  id: Athlete;
  name: string;
  /** His current rating and its change since the season's pre-opening sample, as the two show rounded, while he is ranked. */
  now: { value: number; change: number | null } | null;
  /** Provisional rating for a player who has played this season but is still short of MIN_MINUTES. */
  provisional: number | null;
  /** His current rating and place among everyone ranked at the latest sample, or why he isn't ranked. */
  rank: { kind: "ranked"; total: number; rank: number; of: number } | { kind: "unranked"; why: Unranked };
  /** His last ranked sample, for a player not currently ranked. */
  last: { day: string; value: number } | null;
  peak: { day: string; value: number } | null;
  worth: Worth | null;
  parts: Parts | null;
  series: Sample[];
  /** [day, team] at his first sample and wherever his team changes. */
  stints: [string, Abbr][];
  /** Each season's label and its first and last sample's day. */
  seasons: { label: string; from: string; to: string }[];
  log: GameRow[];
};

/** What every player's page reads: the walk with every player, the players page's table, and the season under way. */
export type PlayerWorld = {
  full: PlayerTimeline;
  kept: PlayerTimeline;
  model: Season;
  box: SeasonBox | undefined;
  ratings: { all: BoxRatings; box: BoxRatings } | undefined;
};

const memo = <K extends object, V>(make: (k: K) => V) => {
  const cache = new WeakMap<K, V>();
  return (k: K) => (cache.has(k) ? cache.get(k)! : (cache.set(k, make(k)), cache.get(k)!));
};

const byId = memo((t: PlayerTimeline) => new Map(t.players.map((p) => [p.id, p])));

/**
 * Each player's place among everyone ranked at the table's last sample by points a game over replacement: every player
 * with MIN_MINUTES career minutes and a value in the latest fit who has played lately. Equal totals share a place.
 */
export const standings = memo((t: PlayerTimeline) => {
  const at = t.days.length - 1;
  const ranked = t.players.filter((p) => p.total[at] !== null).sort((a, b) => b.total[at]! - a.total[at]!);
  const out = new Map<Athlete, { rank: number; of: number }>();
  ranked.forEach((p, k) => out.set(p.id, { rank: k > 0 && ranked[k - 1].total[at] === p.total[at] ? out.get(ranked[k - 1].id)!.rank : k + 1, of: ranked.length }));
  return out;
});

/**
 * The players with a page: everyone with a rating at any sample, and everyone who has played this season, a rookie
 * short of MIN_MINUTES included, so every name the site shows from a lineup or a box score can link to one.
 */
export const pageIds = (w: Pick<PlayerWorld, "full" | "box">): Athlete[] => {
  const played = new Set(Object.values(w.box?.games ?? {}).flatMap((g) => Object.values(g).flatMap((lines) => lines!.map((l) => l[0]))));
  return w.full.players.filter((p) => played.has(p.id) || p.v.some((v) => v !== null)).map((p) => p.id);
};

const shownTotal = (p: TimelinePlayer, i: number): number | null => p.total[i] ?? p.provisional?.[i] ?? null;

/** His samples (ranked and provisional), each with his place when the players page's table ranks him in its top KEEP_TOP that day. */
export function seriesOf(p: TimelinePlayer, full: PlayerTimeline, kept: PlayerTimeline): Sample[] {
  const ranked = byId(kept).get(p.id);
  const from = firstFull(kept);
  return full.days.flatMap((day, i): Sample[] => {
    const t = shownTotal(p, i);
    if (t === null) return [];
    const place = p.total[i] !== null && ranked && i >= from ? ranking(kept, i).indexOf(ranked) + 1 : 0;
    const out = p.total[i] !== null && isOut(p, i);
    return [out ? [day, t, place > 0 && place <= KEEP_TOP ? place : null, 1] : [day, t, place > 0 && place <= KEEP_TOP ? place : null]];
  });
}

/** His team now: the team whose shown lineup counts him, the one he last played for when two do. */
export function worthOf(m: Season, id: Athlete, lastTeam: Abbr | undefined): Worth | null {
  const teams = m.abbrs.filter((a) => m.players[a].some((p) => p.athlete === id));
  const team = teams.find((a) => a === lastTeam) ?? teams[0];
  if (team === undefined) return null;
  const slot = m.players[team].find((p) => p.athlete === id)!;
  return { team, minutes: slot.minutes, out: slot.out, league: m.r, without: m.r[team] - slot.worth };
}

/** A team's place by displayed (rounded) rating among the other teams of `league`, when it is rated `r`. */
export const placeAmong = (league: Record<Abbr, number>, team: Abbr, r: number) =>
  1 + Object.entries(league).filter(([a, o]) => a !== team && Math.round(o) > Math.round(r)).length;

const activeDayCache = new WeakMap<Season, WeakMap<SeasonBox, Map<Athlete, string>>>();

/**
 * The latest Eastern game day of the current season on which `id` had a box line (the last day `idle: "freeze"`
 * refitted his value), `null` when he has none this season (so his value stays at preseason `start`), or `undefined`
 * when box scores are unavailable.
 */
export function lastActiveDay(w: Pick<PlayerWorld, "model" | "box">, id: Athlete): string | null | undefined {
  if (!w.box) return undefined;
  let byBox = activeDayCache.get(w.model);
  if (!byBox) activeDayCache.set(w.model, (byBox = new WeakMap()));
  let map = byBox.get(w.box);
  if (!map) {
    map = new Map<Athlete, string>();
    for (const g of w.model.data.games) {
      if (!g.final || g.hs === null || g.as === null) continue;
      const sides = w.box.games[g.id];
      if (!sides) continue;
      const day = dayKey(g.t);
      for (const lines of Object.values(sides)) {
        for (const l of lines ?? []) {
          if ((map.get(l[0]) ?? "") < day) map.set(l[0], day);
        }
      }
    }
    byBox.set(w.box, map);
  }
  return map.get(id) ?? null;
}

/** Scaling context (replacement level and 20-game minutes load) for breaking down a player's latest rating. */
export const latestScale = (full: PlayerTimeline, id: Athlete): { load?: number; repl?: number } =>
  full.latest ? { repl: full.latest.repl, load: full.latest.loads[id] ?? 48 } : {};

/**
 * His rating split into box score (above replacement) and presence (everything beyond box score).
 * Pass `activeDay` (from `lastActiveDay()`) so idle box-score decay after a player's last game does not leak into
 * `presence` while `fit.v` is frozen (`idle: "freeze"`).
 */
export function partsOf(
  ratings: PlayerWorld["ratings"],
  id: Athlete,
  value: number,
  lastDay: string,
  opts: { boxShare?: number; load?: number; repl?: number; activeDay?: string | null } = {},
): Parts | null {
  if (!ratings) return null;
  const j = ratings.all.athletes.indexOf(id);
  if (j < 0) return null;
  const cap = opts.activeDay === undefined ? lastDay : opts.activeDay === null ? null : opts.activeDay < lastDay ? opts.activeDay : lastDay;
  const day =
    cap === null
      ? undefined
      : ratings.all.after.has(cap)
        ? cap
        : [...ratings.all.after.keys()].filter((d) => d <= cap).sort().at(-1);
  const at = (b: BoxRatings) => (day === undefined ? b.start : b.after.get(day)!)[j];
  const boxShare = opts.boxShare ?? BOX_SHARE;
  const share = (opts.load ?? 48) / 48;
  const base = -(opts.repl ?? 0) * share;
  const a = PARAMS.players.a;
  const rawBox = a * at(ratings.box) * SCALE;
  const rawOnCourt = a * (at(ratings.all) - at(ratings.box)) * SCALE;
  // When a player has no on-court residual (zero stints), keep his full box rating in "Box score" instead of
  // shifting part of it into "Presence" via BOX_SHARE.
  const effectiveBoxShare = rawOnCourt === 0 ? 1 : boxShare;
  const box = base + rawBox * effectiveBoxShare * share;
  return { box, presence: value - box, value };
}

/** Rounded display parts that always satisfy box + presence === total across table, compare and waterfall views. */
export function roundedParts(p: Parts): { box: number; presence: number; total: number } {
  const total = Math.round(p.value);
  const box = Math.round(p.box);
  return { box, presence: total - box, total };
}

/**
 * His games in the season under way, oldest first, each on its Eastern day. His rating after a game is his sample on
 * that day, which is after that day's games, and its change the gap from the sample before, both rounded as shown.
 */
export function gameLog(m: Season, box: SeasonBox | undefined, full: PlayerTimeline, p: TimelinePlayer): GameRow[] {
  const index = new Map(full.days.map((d, i) => [d, i]));
  const rows: GameRow[] = [];
  for (const g of m.data.games) {
    const sides = box?.games[g.id];
    if (!sides || !g.final || g.hs === null || g.as === null) continue;
    for (const home of [true, false]) {
      const team = home ? g.home : g.away;
      const line = sides[team]?.find((l) => l[0] === p.id);
      if (!line) continue;
      const day = dayKey(g.t);
      const i = index.get(day);
      const after = i === undefined ? null : shownTotal(p, i);
      const before = i === undefined || i === 0 ? null : shownTotal(p, i - 1);
      rows.push({
        day,
        game: { t: g.t, home: g.home, away: g.away, neutral: g.neutral },
        note: g.note,
        team, opp: home ? g.away : g.home, home, neutral: g.neutral, us: home ? g.hs : g.as, them: home ? g.as : g.hs, line, after,
        change: after === null || before === null ? null : Math.round(after) - Math.round(before),
      });
    }
  }
  return rows.sort((a, b) => a.day.localeCompare(b.day));
}

/** Everything his page shows. */
export function playerView(w: PlayerWorld, id: Athlete): PlayerView {
  const p = byId(w.full).get(id);
  if (!p) throw new Error(`player ${id} is not in the timeline`);
  const series = seriesOf(p, w.full, w.kept);
  const at = w.full.days.length - 1;
  const season = w.full.seasons.at(-1)!;
  const place = standings(w.full).get(id);
  const value = p.v[at];
  const total = p.total[at];
  const provisional = total === null ? (p.provisional?.[at] ?? null) : null;
  const shownNow = total ?? provisional;
  const opening = p.total[season.from];
  const log = gameLog(w.model, w.box, w.full, p);
  const rankedSeries = p.total.flatMap((t, i): [string, number][] => (t === null ? [] : [[w.full.days[i], t]]));
  const best = rankedSeries.reduce<[string, number] | undefined>((b, s) => (b === undefined || s[1] > b[1] ? s : b), undefined);
  return {
    id,
    name: p.name,
    now: total === null ? null : { value: total, change: opening === null ? null : Math.round(total) - Math.round(opening) },
    provisional,
    rank: total !== null && place ? { kind: "ranked", total, rank: place.rank, of: place.of } : { kind: "unranked", why: value !== null ? "lately" : log.length ? "minutes" : "season" },
    last: total === null && rankedSeries.length ? { day: rankedSeries.at(-1)![0], value: rankedSeries.at(-1)![1] } : null,
    peak: best ? { day: best[0], value: best[1] } : null,
    worth: worthOf(w.model, id, log.at(-1)?.team),
    parts: shownNow === null ? null : partsOf(w.ratings, id, shownNow, w.full.days[at], { ...latestScale(w.full, id), activeDay: lastActiveDay(w, id) }),
    series,
    stints: p.stints.map(([i, a]) => [w.full.days[i], a]),
    seasons: w.full.seasons.map((s) => ({ label: s.label, from: w.full.days[s.from], to: w.full.days[s.to] })),
    log,
  };
}

/** A rating as the page shows it: rounded, with a true minus sign. */
export const shown = (v: number) => figure(Math.round(v));

/** A bar on a lane, in percent of its width. */
export type Bar = { left: number; width: number };
/** The thinnest a bar is drawn, so a part near zero still shows. */
const MIN_BAR = 0.6;

/** The breakdown as a waterfall on one scale: box score from zero, presence stacked on top, total rating from zero. */
export function waterfall(p: Parts): { zero: number; steps: { label: string; v: number; text: string; bar: Bar }[]; total: Bar } {
  let at = 0;
  const spans = ([["Box score", p.box], ["Presence", p.presence]] as const).map(([label, v]) => {
    const span = [at, at + v] as const;
    at += v;
    return { label, v, span };
  });
  const ends = [0, p.value, ...spans.flatMap((s) => s.span)];
  const lo = Math.min(...ends), hi = Math.max(...ends);
  const pos = (v: number) => ((v - lo) / (hi - lo || 1)) * 100;
  const bar = (a: number, b: number): Bar => ({ left: pos(Math.min(a, b)), width: Math.max(MIN_BAR, Math.abs(pos(b) - pos(a))) });
  const r = roundedParts(p);
  const texts = [shown(r.box), signed(r.presence)];
  return {
    zero: pos(0),
    steps: spans.map((s, k) => ({ label: s.label, v: s.v, text: texts[k], bar: bar(...s.span) })),
    total: bar(0, p.value),
  };
}

/**
 * Current impact on one line of every team's rating, in percent of its width: the other teams, his team with him
 * (`now`) and without him (`wo`), and its place both ways.
 */
export function impactStrip(w: Worth) {
  const rating = w.league[w.team];
  const others = Object.entries(w.league).filter(([a]) => a !== w.team).map(([, r]) => r);
  const all = [...others, rating, w.without];
  const lo = Math.min(...all), hi = Math.max(...all);
  const pos = (r: number) => 4 + ((r - lo) / (hi - lo || 1)) * 92;
  return {
    gain: signed(Math.round(rating) - Math.round(w.without)),
    rating: Math.round(rating),
    without: Math.round(w.without),
    place: placeAmong(w.league, w.team, rating),
    placeWithout: placeAmong(w.league, w.team, w.without),
    others: others.map(pos),
    now: pos(rating),
    wo: pos(w.without),
  };
}
