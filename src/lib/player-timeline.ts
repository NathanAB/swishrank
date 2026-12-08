// The players page's one table: every player who was ever near the top of the league, with his rating and his points
// a game over replacement (lib/player-total.ts) at each sample since 2015-16, and the team he played for. Every
// season's fit is walked oldest first, because a player's minutes, games and team carry across seasons, and his value
// is read off it on the day before each season's first game, then about weekly through a finished season and on every
// game day of the season under way. Everything the page shows, from the day's top ten to the runs at No. 1, is worked
// out from this table by lib/player-chart.ts. The walk itself holds every player, which each player's own page reads
// (lib/player-page.ts); keepEver cuts it to the table.
import {
  addDays,
  ELO_PER_SIGMA,
  fitModel,
  PARAMS,
  type Abbr,
  type Fit,
  type ModelInputs,
  type SeasonData,
} from "./elo.ts";
import { ranking } from "./player-chart.ts";
import { ledger, replacement, type LedgerState } from "./player-total.ts";
import type { Athlete } from "./players.ts";

/** A player as the players page draws him: what it ranks him by, his teams, and the samples where he is out. */
export type ChartPlayer = {
  id: Athlete;
  name: string;
  /** His points a game over replacement at each sample; null where he is not ranked. Same length as `days`. */
  total: (number | null)[];
  /** [sample, team] at his first sample and wherever his team changes. */
  stints: [number, Abbr][];
  /** Sorted sample indices where he is ranked while out (lib/player-total.ts AVAILABLE.out). Omitted when empty. */
  out?: number[];
};

export type TimelinePlayer = ChartPlayer & {
  /** His rating, per 48 minutes, at each sample; null where he has none or is short of lib/player-total.ts MIN_MINUTES. Same length as `days`. */
  v: (number | null)[];
  /** Provisional points a game over replacement at samples before MIN_MINUTES where he has played and is available. Same length as `days`, omitted when all null. */
  provisional?: (number | null)[];
};

/** The walk's table: with every part of each player by default, or only what the players page draws. */
export type PlayerTimeline<P extends ChartPlayer = TimelinePlayer> = {
  /** One per sample, YYYY-MM-DD. */
  days: string[];
  /** Each season's first and last sample. */
  seasons: { id: string; label: string; from: number; to: number }[];
  players: P[];
  /** Replacement level and each player's 20-game minutes load at the latest sample, for per-game rating breakdowns. */
  latest?: { repl: number; loads: Record<Athlete, number> };
};

/** The table keeps every player who was this high in the ranking at any sample, and nobody else. */
export const KEEP_TOP = 12;
/** Days from one sample of a finished season to the next: a game day is sampled once this many have passed. */
export const WEEK = 7;

/** One season as the walk reads it: src/lib/season.ts gives its games and model inputs. */
export type SeasonIn = {
  id: string;
  label: string;
  current: boolean;
  data: SeasonData;
  inputs: ModelInputs;
};

/**
 * A player's rating is his fitted value (Fit.v) on the Elo scale: points over a full 48 minutes against an average
 * player. It and his points a game over replacement are kept to a hundredth so the served table stays small.
 */
const SCALE = ELO_PER_SIGMA / PARAMS.sigma;
const hundredth = (x: number) => Math.round(x * 100) / 100;

/** Serializable mid-walk checkpoint at a season boundary, so finished seasons walk once and cache across builds. */
export type TimelinePrefix = {
  days: string[];
  spans: PlayerTimeline["seasons"];
  values: Map<Athlete, (number | null)[]>;
  totals: Map<Athlete, (number | null)[]>;
  provisionals: Map<Athlete, (number | null)[]>;
  stints: Map<Athlete, [number, Abbr][]>;
  outs: Map<Athlete, number[]>;
  book: LedgerState;
  lastRepl: number;
};

function cloneNumMap(
  src: Map<Athlete, (number | null)[]>,
): Map<Athlete, (number | null)[]> {
  return new Map([...src].map(([k, v]) => [k, [...v]]));
}

function stepWalk(
  seasons: readonly SeasonIn[],
  initial?: TimelinePrefix,
): TimelinePrefix {
  const days = initial ? [...initial.days] : [];
  const spans: PlayerTimeline["seasons"] = initial
    ? initial.spans.map((s) => ({ ...s }))
    : [];
  const values = initial
    ? cloneNumMap(initial.values)
    : new Map<Athlete, (number | null)[]>();
  const totals = initial
    ? cloneNumMap(initial.totals)
    : new Map<Athlete, (number | null)[]>();
  const provisionals = initial
    ? cloneNumMap(initial.provisionals)
    : new Map<Athlete, (number | null)[]>();
  const stints = initial
    ? new Map(
        [...initial.stints].map(([k, v]) => [
          k,
          v.map((s): [number, Abbr] => [s[0], s[1]]),
        ]),
      )
    : new Map<Athlete, [number, Abbr][]>();
  const outs = initial
    ? new Map([...initial.outs].map(([k, v]) => [k, [...v]]))
    : new Map<Athlete, number[]>();
  const book = ledger(initial?.book);
  let lastRepl = initial?.lastRepl ?? 0;

  const sample = (day: string, fit: Fit) => {
    const i = days.push(day) - 1;
    const rates = new Map([...fit.v].map(([a, v]) => [a, v * SCALE]));
    const poolRates = [...rates]
      .filter(([a]) => book.rated(a))
      .map(([, r]) => r);
    lastRepl = replacement(poolRates);
    const total = book.totals(rates);
    for (const [a, r] of rates) {
      const series = values.get(a) ?? values.set(a, []).get(a)!;
      series[i] = book.rated(a) ? hundredth(r) : null;
      const g = total.get(a) ?? null;
      (totals.get(a) ?? totals.set(a, []).get(a)!)[i] =
        g === null ? null : hundredth(g);
      if (g === null && !book.rated(a)) {
        const pre = book.provisional(a, r, lastRepl);
        if (pre !== null)
          (provisionals.get(a) ?? provisionals.set(a, []).get(a)!)[i] =
            hundredth(pre);
      }
      if (g !== null && book.out(a))
        (outs.get(a) ?? outs.set(a, []).get(a)!).push(i);
      const t = book.team(a);
      const own = stints.get(a) ?? stints.set(a, []).get(a)!;
      if (t !== undefined && own.at(-1)?.[1] !== t) own.push([i, t]);
    }
  };

  for (const s of [...seasons].sort((x, y) => x.id.localeCompare(y.id))) {
    const fitted = fitModel(s.data, s.inputs);
    if (!fitted.length) continue;
    const box = s.inputs.players?.box.games ?? {};
    const linesOf = (gameId: string) =>
      Object.entries(box[gameId] ?? {}).flatMap(([abbr, lines]) =>
        (lines ?? []).map((l) => ({ abbr, athlete: l[0], minutes: l[1] })),
      );
    // Before a season's first game a player is on the team he first plays for in it.
    const first = new Map<Athlete, Abbr>();
    for (const { games } of fitted)
      for (const { game } of games)
        for (const l of linesOf(game.id))
          if (!first.has(l.athlete)) first.set(l.athlete, l.abbr);
    book.season();
    for (const [a, t] of first) book.join(a, t);
    const from = days.length;
    sample(addDays(fitted[0].day, -1), fitted[0].before);
    fitted.forEach(({ day, games, after }, k) => {
      for (const { game } of games) book.game(day, linesOf(game.id));
      if (
        s.current ||
        k === fitted.length - 1 ||
        day >= addDays(days.at(-1)!, WEEK)
      )
        sample(day, after);
    });
    spans.push({ id: s.id, label: s.label, from, to: days.length - 1 });
  }

  return {
    days,
    spans,
    values,
    totals,
    provisionals,
    stints,
    outs,
    book: book.snapshot(),
    lastRepl,
  };
}

function finalizeTimeline(
  state: TimelinePrefix,
  nameOf: (a: Athlete) => string | undefined,
): PlayerTimeline {
  const { days, spans, values, totals, provisionals, stints, outs, lastRepl } =
    state;
  const book = ledger(state.book);
  const loads: Record<Athlete, number> = {};
  for (const id of values.keys()) loads[id] = book.load(id);

  return {
    days,
    seasons: spans,
    latest: { repl: lastRepl, loads },
    players: [...values].map(([id, series]) => {
      const injured = outs.get(id);
      const pre = provisionals.get(id);
      return {
        id,
        name: nameOf(id) ?? `Player ${id}`,
        v: Array.from({ length: days.length }, (_, i) => series[i] ?? null),
        total: Array.from(
          { length: days.length },
          (_, i) => totals.get(id)?.[i] ?? null,
        ),
        ...(pre
          ? {
              provisional: Array.from(
                { length: days.length },
                (_, i) => pre[i] ?? null,
              ),
            }
          : {}),
        stints: stints.get(id) ?? [],
        ...(injured?.length ? { out: injured } : {}),
      };
    }),
  };
}

/** Walks a prefix of finished seasons and returns a serializable checkpoint for walkTimelineContinue(). */
export function walkTimelinePrefix(
  seasons: readonly SeasonIn[],
): TimelinePrefix {
  return stepWalk(seasons);
}

/** Resumes a walk from a cached finished-seasons prefix across the remaining seasons (e.g. the season in progress). */
export function walkTimelineContinue(
  prefix: TimelinePrefix,
  rest: readonly SeasonIn[],
  nameOf: (a: Athlete) => string | undefined,
): PlayerTimeline {
  return finalizeTimeline(stepWalk(rest, prefix), nameOf);
}

/** The table for `seasons` with every player in it, walked oldest first whatever their order, each named by `nameOf`. */
export function walkTimeline(
  seasons: readonly SeasonIn[],
  nameOf: (a: Athlete) => string | undefined,
): PlayerTimeline {
  return finalizeTimeline(stepWalk(seasons), nameOf);
}

/** The table's players who were in the top `top` by points a game over replacement at some sample, in the table's order. */
export function keepEver(t: PlayerTimeline, top = KEEP_TOP): TimelinePlayer[] {
  const kept = new Set<Athlete>();
  for (let i = 0; i < t.days.length; i++)
    for (const p of ranking(t, i).slice(0, top)) kept.add(p.id);
  return t.players.filter((p) => kept.has(p.id));
}
