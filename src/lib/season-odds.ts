// The odds the pages show, worked out once a build. The season in progress is played out from its latest day, and
// again from each day before it for the title race, each earlier day kept in the build cache (src/lib/odds.ts). A
// finished season's title race is read from src/data/odds/<season>.json, which `npm run odds` writes once the
// season is over. The odds stop at the regular season's last day: once the play-in starts they hold there.
import { cachedPlayed, readRepoJson } from "./dev-cache.ts";
import {
  addDays,
  dayKey,
  fitModel,
  shownLineups,
  type SeasonData,
} from "./elo.ts";
import { parseArchive } from "./injuries.ts";
import { longAbsences } from "./inputs.ts";
import {
  conferenceCuts,
  daySeed,
  gameStakes,
  HISTORY_RUNS,
  historyDay,
  matchupOdds,
  oddsDay,
  parseHistory,
  RUNS,
  teamOdds,
  type OddsDay,
  type SeasonOdds,
} from "./odds.ts";
import { buildLotteryBoard, type LotteryBoard } from "./lottery.ts";
import { playerName } from "./names.ts";
import {
  parseBox,
  usualRotations,
  type Athlete,
  type SeasonBox,
} from "./players.ts";
import { DRIFT, setupAt, simulate } from "./project.ts";
import { absenceContext, minutesTable, returnsOutlook } from "./returns.ts";
import { href } from "./routes.ts";
import { fillSeason, parseSchedule, scheduledFixtures } from "./schedule.ts";
import {
  allSeasons,
  currentSeason,
  injuryRecord,
  MAX_FINISHED,
  nbaReportFor,
  playerLink,
  seasonInputs,
  TODAY,
  type SeasonView,
} from "./season.ts";
import { regularSeasonEnd, stage } from "./teams.ts";
import { lineColor } from "./tint.ts";
import { buildTodaySlate, type TodaySlate } from "./today.ts";

const boxOf = (id: string): SeasonBox => {
  const raw = readRepoJson(`src/data/box/${id}.json`);
  return raw === undefined ? { season: id, games: {} } : parseBox(raw, id);
};

/** The regular season's last day: the latest regular-season game on file, or mid-April of its second year. */
const lastRegularDay = (season: SeasonView, more: readonly { day: string }[]) =>
  [
    ...season.model.data.games
      .filter((g) => stage(g.note).phase === "regular")
      .map((g) => dayKey(g.t)),
    ...more.map((g) => g.day),
    `20${season.id.slice(5)}-04-12`,
  ].reduce((a, b) => (b > a ? b : a));

let current: SeasonOdds | null | undefined;

/** The season in progress's odds after its latest day, and each day's title race before it. */
export function currentOdds(opts?: {
  runs?: number;
  historyRuns?: number;
}): SeasonOdds | null {
  const runs = opts?.runs ?? RUNS;
  const historyRuns = opts?.historyRuns ?? HISTORY_RUNS;
  const isDefault = runs === RUNS && historyRuns === HISTORY_RUNS;
  if (isDefault && current !== undefined) return current;
  const compute = () => {
    const season = currentSeason();
    const m = season.model;
    const inputs = seasonInputs(season.id);
    const ended = regularSeasonEnd(m);
    const days = m.series.length
      ? m.series.map((s) => s.day).filter((d) => !ended || d <= ended)
      : [addDays(season.start, -1)];
    const today = days[days.length - 1];

    const scheduled = scheduledFixtures(
      m.data,
      parseSchedule(
        readRepoJson(`src/data/schedule/${season.id}.json`),
        season.id,
      ),
      m.home,
    );
    const end = lastRegularDay(season, scheduled);
    const known = [
      ...m.data.games.filter((g) => stage(g.note).standings),
      ...scheduled,
    ];
    const extra = [
      ...scheduled,
      ...fillSeason(m.abbrs, known, m.home, today, end),
    ];

    // The usual rotations without the injury report, which the returning players rejoin.
    const priorSeasons = allSeasons()
      .filter((s) => s.id < season.id)
      .sort((a, b) => a.id.localeCompare(b.id));
    const walked = [...priorSeasons, season].map((s) => ({
      data: s.model.data as SeasonData,
      box: boxOf(s.id),
    }));
    // Most recent prior season's fitted player values, so veterans injured since preseason aren't restored at 0.
    const fallbackValues = new Map<Athlete, number>();
    for (const s of priorSeasons)
      for (const [athlete, value] of s.model.fit.v)
        fallbackValues.set(athlete, value);
    const box = boxOf(season.id);
    const previous =
      walked.length > 1 ? walked[walked.length - 2].box : undefined;
    const injuries = readRepoJson(`src/data/injuries/${season.id}.json`);
    const archive =
      injuries === undefined ? undefined : parseArchive(injuries, season.id);
    const returns = {
      model: m,
      fits: inputs ? fitModel(m.data, inputs) : [],
      usual: shownLineups(m.data, usualRotations(walked).get(season.id)),
      away:
        archive === undefined ? undefined : longAbsences(m.data, box, archive),
      context:
        archive === undefined
          ? undefined
          : absenceContext(m.data, box, archive),
      minutes: minutesTable(box, previous, m.data),
      fallbackValues,
      end,
    };
    const setup = (day: string) =>
      setupAt(m, day, DRIFT, { outlook: returnsOutlook(returns, day), extra });
    const horizon = addDays(today, 14);
    const upcomingStandings = m.upcoming.filter(
      (g) => stage(g.note).standings && dayKey(g.t) < horizon,
    );
    const watch = upcomingStandings.map((g) => g.id);

    const todaySetup = setup(today);
    const now = simulate(todaySetup, runs, daySeed(today), watch);
    // Matchup series chances use each team's projected end-of-season rating, matching what simulate() plays the playoffs with.
    const lastDay = todaySetup.fixtures.reduce(
      (d, f) => (f.day > d ? f.day : d),
      todaySetup.today,
    );
    const playoffRatings = Object.fromEntries(
      m.abbrs.map((a) => {
        const steps = todaySetup.outlook[a];
        let r = steps?.[0]?.rating ?? m.r[a];
        for (const s of steps ?? []) if (s.day <= lastDay) r = s.rating;
        return [a, r];
      }),
    );
    const history: OddsDay[] = [
      ...days
        .slice(0, -1)
        .map((day) =>
          historyDay(season.id, setup(day), daySeed(day), historyRuns),
        ),
      oddsDay(today, now),
    ];
    return {
      day: today,
      teams: teamOdds(now),
      history,
      matchups: matchupOdds(now, playoffRatings, m.home),
      cuts: conferenceCuts(now),
      stakes: gameStakes(now, m.abbrs, upcomingStandings),
    };
  };
  if (!isDefault) return compute();
  return (current = cachedPlayed("current-odds", MAX_FINISHED, compute, TODAY));
}

/** A season's title race, day by day: the season in progress's worked out, a finished one's from its file, if it has one. */
export function oddsHistory(season: SeasonView): OddsDay[] | null {
  if (season.current) return currentOdds()?.history ?? null;
  return (
    parseHistory(readRepoJson(`src/data/odds/${season.id}.json`), season.id) ??
    null
  );
}

let slateCache: TodaySlate | undefined;
/** Today's (or the next game day's) slate with win probabilities, injury swings and playoff stakes, built once per build. */
export function todaySlate(): TodaySlate {
  if (slateCache) return slateCache;
  const season = currentSeason();
  const m = season.model;
  return (slateCache = buildTodaySlate(
    m,
    TODAY,
    seasonInputs(season.id),
    (gameId) => nbaReportFor(season.id, gameId),
    currentOdds()?.stakes,
    injuryRecord(),
    {
      nameOf: (id) => playerName(id) ?? `Player ${id}`,
      linkOf: playerLink,
      teamHref: (abbr) => href({ kind: "team", season, abbr }),
      gameHref: (game) => href({ kind: "game", season, game }),
      tintOf: (abbr) => lineColor(m.data.teams[abbr]),
    },
  ));
}

let lotteryCache: LotteryBoard | undefined;
/** Projected and current 14-team NBA Draft Lottery boards for the current season, built once per build. */
export function lotteryBoard(): LotteryBoard {
  if (lotteryCache) return lotteryCache;
  const season = currentSeason();
  const m = season.model;
  return (lotteryCache = buildLotteryBoard(m, currentOdds(), (abbr) => ({
    tint: lineColor(m.data.teams[abbr]),
    href: href({ kind: "team", season, abbr }),
  })));
}
