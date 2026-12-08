// What the players page ranks by: points a game over a replacement player. A player's rate is his per-48 rating, the
// model's number; this counts it for the minutes he plays and leaves out a player who isn't playing. The timeline walk
// (lib/player-timeline.ts) feeds a ledger every box line in date order, across seasons, and reads each sample's totals
// off it; scripts/expert-check.ts reads the same ledger on the days it checks, so the check measures what ships.
import type { Abbr } from "./elo.ts";
import type { Athlete } from "./players.ts";

/** Career minutes, summed from the box scores fed so far, before a player is rated: fewer say too little. */
export const MIN_MINUTES = 500;
/** The rate ranks whose median sets the replacement level: a player a team can sign at any time. */
export const REPLACEMENT_RANKS = [301, 400] as const;
/** A player's load is his minutes per game over this many of his most recent games, on any team and in any season. */
export const LOAD_GAMES = 20;
/**
 * A player is marked out once he has missed OUT consecutive games of his current team this season (counted by date
 * after his last game played), and leaves the ranking once he has missed DROP in a row. Playing a game resets the
 * count at once, a trade is judged by date, and before his team's first game of a season nobody has missed any, so
 * an injury that ended last season doesn't carry into the next.
 */
export const AVAILABLE = { out: 5, drop: 25 } as const;

/** Replacement level: the median rate of the players ranked 301st to 400th by it, or the lowest when fewer are rated. */
export function replacement(rates: readonly number[]): number {
  const sorted = [...rates].sort((a, b) => b - a);
  const [from, to] = REPLACEMENT_RANKS;
  const band = sorted.slice(from - 1, to);
  if (!band.length) return sorted.at(-1) ?? 0;
  const mid = Math.floor(band.length / 2);
  return band.length % 2 ? band[mid] : (band[mid - 1] + band[mid]) / 2;
}

/** One box line as the ledger reads it: the side he played for, and his minutes. */
export type Played = { abbr: Abbr; athlete: Athlete; minutes: number };

export type LedgerState = {
  minutes: Map<Athlete, number>;
  teams: Map<Athlete, Abbr>;
  recent: Map<Athlete, { day: string; minutes: number }[]>;
  teamDays: Map<Abbr, string[]>;
};

export type Ledger = {
  /** One game on `day`, YYYY-MM-DD, fed in date order: each side with a line has played it, and each line's player for that side. */
  game(day: string, lines: readonly Played[]): void;
  /** Starts a season: teams' games so far stop counting toward who is available. */
  season(): void;
  /** Puts a player on a team before his first game for it, as a season's opening night does. */
  join(athlete: Athlete, team: Abbr): void;
  /** The team he last played for, or joined since. */
  team(athlete: Athlete): Abbr | undefined;
  /** He has MIN_MINUTES career minutes. */
  rated(athlete: Athlete): boolean;
  /** He has played at least one minute in the box scores fed so far. */
  played(athlete: Athlete): boolean;
  /** He has missed at least AVAILABLE.out consecutive team games this season, and fewer than AVAILABLE.drop. */
  out(athlete: Athlete): boolean;
  /** His average minutes a game over his most recent LOAD_GAMES games. */
  load(athlete: Athlete): number;
  /**
   * Each rated player's points a game over replacement, given every player's rate on one day: (rate − replacement)
   * × load ÷ 48, or null when he has missed AVAILABLE.drop consecutive team games. Replacement is taken over the rated
   * players among `rates`.
   */
  totals(rates: ReadonlyMap<Athlete, number>): Map<Athlete, number | null>;
  /** Provisional points a game over replacement for a player with >0 career minutes who is available, given `repl`. */
  provisional(athlete: Athlete, rate: number, repl: number): number | null;
  /** Deep copy of the ledger's internal state, for resuming a multi-season walk from a finished season boundary. */
  snapshot(): LedgerState;
};

/** An empty ledger, or one resumed from `initial`. */
export function ledger(initial?: LedgerState): Ledger {
  const minutes = initial
    ? new Map(initial.minutes)
    : new Map<Athlete, number>();
  const teams = initial ? new Map(initial.teams) : new Map<Athlete, Abbr>();
  /** Each player's most recent LOAD_GAMES games, oldest first. */
  const recent = initial
    ? new Map(
        [...initial.recent].map(([k, v]) => [k, v.map((g) => ({ ...g }))]),
      )
    : new Map<Athlete, { day: string; minutes: number }[]>();
  /** Each team's most recent DROP game days this season, oldest first. */
  const teamDays = initial
    ? new Map([...initial.teamDays].map(([k, v]) => [k, [...v]]))
    : new Map<Abbr, string[]>();
  const keep = <T>(list: T[], item: T, n: number) => {
    list.push(item);
    if (list.length > n) list.shift();
  };

  const rated = (a: Athlete) => (minutes.get(a) ?? 0) >= MIN_MINUTES;
  const played = (a: Athlete) => (minutes.get(a) ?? 0) > 0;
  const missed = (a: Athlete) => {
    const days = teamDays.get(teams.get(a) ?? "") ?? [];
    if (!days.length) return 0;
    const last = recent.get(a)?.at(-1)?.day;
    if (last === undefined) return days.length;
    let n = 0;
    for (let i = days.length - 1; i >= 0 && days[i] > last; i--) n++;
    return n;
  };
  const available = (a: Athlete) => missed(a) < AVAILABLE.drop;
  const out = (a: Athlete) => {
    const m = missed(a);
    return m >= AVAILABLE.out && m < AVAILABLE.drop;
  };
  const load = (a: Athlete) => {
    const games = recent.get(a) ?? [];
    return games.reduce((s, g) => s + g.minutes, 0) / (games.length || 1);
  };

  return {
    game(day, lines) {
      for (const abbr of new Set(lines.map((l) => l.abbr))) {
        const days = teamDays.get(abbr) ?? teamDays.set(abbr, []).get(abbr)!;
        keep(days, day, AVAILABLE.drop);
      }
      for (const l of lines) {
        minutes.set(l.athlete, (minutes.get(l.athlete) ?? 0) + l.minutes);
        teams.set(l.athlete, l.abbr);
        const games =
          recent.get(l.athlete) ?? recent.set(l.athlete, []).get(l.athlete)!;
        keep(games, { day, minutes: l.minutes }, LOAD_GAMES);
      }
    },
    season: () => teamDays.clear(),
    join: (a, team) => void teams.set(a, team),
    team: (a) => teams.get(a),
    rated,
    played,
    out,
    load,
    totals(rates) {
      const pool = [...rates].filter(([a]) => rated(a));
      const repl = replacement(pool.map(([, r]) => r));
      return new Map(
        pool.map(([a, r]) => [
          a,
          available(a) ? ((r - repl) * load(a)) / 48 : null,
        ]),
      );
    },
    provisional(a, rate, repl) {
      return played(a) && available(a) ? ((rate - repl) * load(a)) / 48 : null;
    },
    snapshot(): LedgerState {
      return {
        minutes: new Map(minutes),
        teams: new Map(teams),
        recent: new Map(
          [...recent].map(([k, v]) => [k, v.map((g) => ({ ...g }))]),
        ),
        teamDays: new Map([...teamDays].map(([k, v]) => [k, [...v]])),
      };
    },
  };
}
