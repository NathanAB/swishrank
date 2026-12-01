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
 * He is available while he has played RECENT of his current team's last TEAM_GAMES games this season, counted by date,
 * or a quarter of them while the team has played fewer: a short injury keeps him ranked, a long absence doesn't, a trade
 * is judged by date, and before his team's first game of a season everyone is available, so an injury that ended last
 * season doesn't carry into the next. A player who has played any of his team's last BACK games is available too: back
 * from a long absence, he counts again at once.
 */
export const AVAILABLE = { recent: 5, teamGames: 20, back: 3 } as const;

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
  /**
   * Each rated player's points a game over replacement, given every player's rate on one day: (rate − replacement)
   * × load ÷ 48, or null when he isn't available. Replacement is taken over the rated players among `rates`.
   */
  totals(rates: ReadonlyMap<Athlete, number>): Map<Athlete, number | null>;
};

/** An empty ledger. */
export function ledger(): Ledger {
  const minutes = new Map<Athlete, number>();
  const teams = new Map<Athlete, Abbr>();
  /** Each player's most recent LOAD_GAMES games, oldest first. */
  const recent = new Map<Athlete, { day: string; minutes: number }[]>();
  /** Each team's most recent TEAM_GAMES game days this season, oldest first. */
  const teamDays = new Map<Abbr, string[]>();
  const keep = <T>(list: T[], item: T, n: number) => {
    list.push(item);
    if (list.length > n) list.shift();
  };

  const rated = (a: Athlete) => (minutes.get(a) ?? 0) >= MIN_MINUTES;
  const available = (a: Athlete) => {
    const days = teamDays.get(teams.get(a) ?? "") ?? [];
    if (!days.length) return true;
    const games = recent.get(a) ?? [];
    if (days.slice(-AVAILABLE.back).some((d) => games.some((g) => g.day === d))) return true;
    const needed = Math.ceil((days.length * AVAILABLE.recent) / AVAILABLE.teamGames);
    return games.filter((g) => g.day >= days[0]).length >= needed;
  };
  const load = (a: Athlete) => {
    const games = recent.get(a) ?? [];
    return games.reduce((s, g) => s + g.minutes, 0) / (games.length || 1);
  };

  return {
    game(day, lines) {
      for (const abbr of new Set(lines.map((l) => l.abbr))) {
        const days = teamDays.get(abbr) ?? teamDays.set(abbr, []).get(abbr)!;
        keep(days, day, AVAILABLE.teamGames);
      }
      for (const l of lines) {
        minutes.set(l.athlete, (minutes.get(l.athlete) ?? 0) + l.minutes);
        teams.set(l.athlete, l.abbr);
        const games = recent.get(l.athlete) ?? recent.set(l.athlete, []).get(l.athlete)!;
        keep(games, { day, minutes: l.minutes }, LOAD_GAMES);
      }
    },
    season: () => teamDays.clear(),
    join: (a, team) => void teams.set(a, team),
    team: (a) => teams.get(a),
    rated,
    totals(rates) {
      const pool = [...rates].filter(([a]) => rated(a));
      const repl = replacement(pool.map(([, r]) => r));
      return new Map(pool.map(([a, r]) => [a, available(a) ? ((r - repl) * load(a)) / 48 : null]));
    },
  };
}
