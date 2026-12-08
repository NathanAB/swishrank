// Remaining and played Strength of Schedule (SOS) for every team in a season, built from the season's games
// file plus the rest of the regular season in src/data/schedule/<season>.json. Every figure uses the model's
// current Elo ratings, fitted home-court edge, and back-to-back schedule penalty so road-heavy stretches and
// second nights count toward difficulty.
import {
  b2bTerm,
  dayKey,
  ELO_PER_SIGMA,
  PARAMS,
  phi,
  secondNights,
  START,
  type Abbr,
  type Game,
  type Season,
} from "./elo.ts";
import type { Schedule } from "./schedule.ts";
import { conferenceOf, stage, type Conference } from "./teams.ts";

export type NextOpponent = {
  opp: Abbr;
  home: boolean;
  neutral: boolean;
  day: string;
  oppRank: number;
  oppRating: number;
  b2b: boolean;
  /** Present when the game lives in the season's games file (and thus has its own game page). */
  game: Game | null;
};

export type TeamSos = {
  abbr: Abbr;
  conference: Conference | null;
  /** 1 = hardest remaining schedule, N = easiest remaining schedule. */
  rank: number;
  /** 1 = hardest played schedule so far, N = easiest played schedule so far (null if no games played). */
  playedRank: number | null;
  playedGames: number;
  /** Average current Elo of opponents faced so far, or null if no games played. */
  playedOppElo: number | null;
  remainingGames: number;
  remainingHome: number;
  remainingAway: number;
  remainingB2b: number;
  /** Average current Elo of remaining opponents (raw, ignoring venue/rest), or null when no games remain. */
  remainingOppElo: number | null;
  /**
   * Venue- and rest-adjusted difficulty of the remaining schedule on the Elo scale: average of
   * (opponent Elo − our home/rest edge). Higher means a tougher path.
   */
  remainingDifficulty: number | null;
  /** Expected win share (0 to 1) of a league-average team playing this remaining schedule. */
  avgTeamWinPct: number | null;
  /** Remaining games against teams currently ranked in the top 10 by Elo. */
  vsTop10: number;
  /** Remaining games against teams currently in the bottom 10 of the league by Elo. */
  vsBottom10: number;
  /** Next 5 scheduled remaining standings games, in chronological order. */
  next5: NextOpponent[];
};

export type ScheduleStrength = {
  rows: TeamSos[];
  byTeam: Record<Abbr, TeamSos>;
  /** League average remaining games across all teams. */
  avgRemaining: number;
};

/** Computes played and remaining Strength of Schedule for every team in `model`. */
export function scheduleStrengthOf(
  model: Season,
  schedule?: Schedule,
): ScheduleStrength {
  const abbrs = model.abbrs;
  const knownIds = new Set(model.data.games.map((g) => g.id));
  const extra = (schedule?.games ?? []).filter(
    (g) =>
      !knownIds.has(g.id) &&
      g.home in model.data.teams &&
      g.away in model.data.teams &&
      stage(g.note).standings,
  );
  const allGames = [...model.data.games, ...extra];
  const second = secondNights({ ...model.data, games: allGames });
  const scale = ELO_PER_SIGMA / PARAMS.sigma;

  const top10 = new Set(model.order.slice(0, Math.min(10, abbrs.length)));
  const bottom10 = new Set(model.order.slice(Math.max(0, abbrs.length - 10)));

  const played = new Map<Abbr, number[]>();
  const remaining = new Map<
    Abbr,
    {
      game: Game;
      inGamesFile: boolean;
      opp: Abbr;
      home: boolean;
      edgeForTeam: number;
      b2b: boolean;
    }[]
  >();
  for (const a of abbrs) {
    played.set(a, []);
    remaining.set(a, []);
  }

  for (const r of model.results) {
    if (!stage(r.game.note).standings) continue;
    played.get(r.game.home)?.push(model.r[r.game.away]);
    played.get(r.game.away)?.push(model.r[r.game.home]);
  }

  const upcomingStandings: { game: Game; inGamesFile: boolean }[] = [
    ...model.upcoming
      .filter((g) => stage(g.note).standings)
      .map((game) => ({ game, inGamesFile: true })),
    ...extra.map((game) => ({ game, inGamesFile: false })),
  ].sort((x, y) => x.game.t.localeCompare(y.game.t));

  for (const { game, inGamesFile } of upcomingStandings) {
    const b2b = second.get(game.id) ?? { home: false, away: false };
    const homeEdge =
      (game.neutral ? 0 : model.home) + b2bTerm(PARAMS, b2b) * scale;
    remaining.get(game.home)?.push({
      game,
      inGamesFile,
      opp: game.away,
      home: true,
      edgeForTeam: homeEdge,
      b2b: b2b.home,
    });
    remaining.get(game.away)?.push({
      game,
      inGamesFile,
      opp: game.home,
      home: false,
      edgeForTeam: -homeEdge,
      b2b: b2b.away,
    });
  }

  const mean = (xs: readonly number[]) =>
    xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null;
  const leagueMean = mean(abbrs.map((a) => model.r[a])) ?? START;

  const rawRows: TeamSos[] = abbrs.map((abbr) => {
    const pList = played.get(abbr) ?? [];
    const rList = remaining.get(abbr) ?? [];
    const playedOppElo = mean(pList);
    const remainingOppElo = mean(rList.map((x) => model.r[x.opp]));
    const remainingDifficulty = mean(
      rList.map((x) => model.r[x.opp] - x.edgeForTeam),
    );
    const avgTeamWinPct = mean(
      rList.map((x) =>
        phi((leagueMean - (model.r[x.opp] - x.edgeForTeam)) / ELO_PER_SIGMA),
      ),
    );
    const remainingHome = rList.filter((x) => x.home && !x.game.neutral).length;
    const remainingAway = rList.filter(
      (x) => !x.home && !x.game.neutral,
    ).length;
    const remainingB2b = rList.filter((x) => x.b2b).length;
    const vsTop10 = rList.filter((x) => top10.has(x.opp)).length;
    const vsBottom10 = rList.filter((x) => bottom10.has(x.opp)).length;
    const next5: NextOpponent[] = rList.slice(0, 5).map((x) => ({
      opp: x.opp,
      home: x.home,
      neutral: x.game.neutral,
      day: dayKey(x.game.t),
      oppRank: model.rank[x.opp],
      oppRating: model.r[x.opp],
      b2b: x.b2b,
      game: x.inGamesFile ? x.game : null,
    }));
    return {
      abbr,
      conference: conferenceOf(abbr),
      rank: 1,
      playedRank: null,
      playedGames: pList.length,
      playedOppElo,
      remainingGames: rList.length,
      remainingHome,
      remainingAway,
      remainingB2b,
      remainingOppElo,
      remainingDifficulty,
      avgTeamWinPct,
      vsTop10,
      vsBottom10,
      next5,
    };
  });

  // Sort hardest remaining first; fall back to raw opponent Elo, then played SOS, then alphabetical.
  const rows = [...rawRows].sort((a, b) => {
    const ad = a.remainingDifficulty ?? -Infinity;
    const bd = b.remainingDifficulty ?? -Infinity;
    if (bd !== ad) return bd - ad;
    return (
      (b.playedOppElo ?? -Infinity) - (a.playedOppElo ?? -Infinity) ||
      a.abbr.localeCompare(b.abbr)
    );
  });
  rows.forEach((row, i) => {
    row.rank = i + 1;
  });

  const withPlayed = rows
    .filter((r) => r.playedOppElo !== null)
    .sort(
      (a, b) =>
        b.playedOppElo! - a.playedOppElo! || a.abbr.localeCompare(b.abbr),
    );
  withPlayed.forEach((row, i) => {
    row.playedRank = i + 1;
  });

  const byTeam = Object.fromEntries(rows.map((r) => [r.abbr, r]));
  const avgRemaining = abbrs.length
    ? rows.reduce((s, r) => s + r.remainingGames, 0) / abbrs.length
    : 0;
  return { rows, byTeam, avgRemaining };
}
