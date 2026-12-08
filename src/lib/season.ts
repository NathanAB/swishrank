// The seasons the site shows, loaded and rated once per build. seasons.json lists them; the one without
// "end" is current and lives at the site root. Each season's games come from src/data/games/<id>.json, and the
// model also reads its box scores and preseason win totals from src/data/box/ and src/data/preseason/, ESPN's and
// the NBA's injury reports from src/data/injuries/ and src/data/nba-reports/, and the draft from src/data/draft.json.
// Its inputs are the site's (src/lib/inputs.ts siteInputs()), which also read each season's play-by-play record from
// scripts/stints/ when the site's version reads the on-court rating, from disk at build time, so no page bundles it.
import draft from "../data/draft.json" with { type: "json" };
import list from "../data/seasons.json" with { type: "json" };
import {
  cached,
  cachedByKey,
  cachedPlayed,
  finishedModelFingerprint,
  readRepoJson,
} from "./dev-cache.ts";
import type { DraftFile } from "./draft.ts";
import {
  addDays,
  compute,
  dayKey,
  type Abbr,
  type Game,
  type ModelInputs,
  type Season,
  type SeasonData,
  type Team,
} from "./elo.ts";
import { seasonLabel } from "./format.ts";
import {
  injuryRecordOf,
  listingsOf,
  type InjuryRecord,
} from "./injury-record.ts";
import { siteInputs } from "./inputs.ts";
import {
  parseNbaArchive,
  type GameReport,
  type NbaArchive,
} from "./nba-report.ts";
import { playerName } from "./names.ts";
import { shouldSkipPageBucket } from "./page-cache.ts";
import type { ChartData, TeamLook } from "./player-chart.ts";
import { buildCompareDataset, type CompareDataset } from "./player-compare.ts";
import {
  buildDirectory,
  buildSearchIndex,
  type DirectoryRow,
  type SearchIndex,
} from "./player-directory.ts";
import {
  pageIds,
  playerView,
  type PlayerView,
  type PlayerWorld,
} from "./player-page.ts";
import {
  keepEver,
  walkTimeline,
  walkTimelineContinue,
  walkTimelinePrefix,
  type PlayerTimeline,
} from "./player-timeline.ts";
import type { Athlete } from "./players.ts";
import { trackRecord, type TrackRecord } from "./record.ts";
import { months } from "./results.ts";
import {
  conferenceSlug,
  gameShareKey,
  gameSlug,
  href,
  playerSlug,
  switchTarget,
  teamSlug,
  type Route,
  type SeasonRef,
  type ShareScope,
} from "./routes.ts";
import { parseSchedule } from "./schedule.ts";
import { scheduleStrengthOf, type ScheduleStrength } from "./sos.ts";
import { CONFERENCE_ORDER } from "./teams.ts";
import { coloursOf, lineColor } from "./tint.ts";

export type SeasonView = SeasonRef & {
  /** "2026–27" */
  label: string;
  /** First day of the season, YYYY-MM-DD, from seasons.json. */
  start: string;
  /** Last day for a finished season; null for the current one. */
  end: string | null;
  /** A line on what set the season apart, such as the 2019-20 bubble, from seasons.json; null for most. */
  note: string | null;
  /** compute()'s model: ratings, ranks, results, logs, stats, daily series, upcoming games. */
  model: Season;
};

/** When this build ran, which is when the scores were last pulled. */
export const BUILT_AT = new Date();
/** The US Eastern day the build ran on. */
export const TODAY = dayKey(BUILT_AT.toISOString());

const dataFile = (dir: string, id: string): unknown =>
  readRepoJson(`src/data/${dir}/${id}.json`);
const vegasFile = (id: string): unknown =>
  readRepoJson(`scripts/vegas/${id}.json`);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isNumOrNull = (v: unknown): v is number | null =>
  v === null || typeof v === "number";
const isTextOrNull = (v: unknown): v is string | null =>
  v === null || typeof v === "string";
const isHex = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{6}$/i.test(v);

function parseTeam(v: unknown, where: string): Team {
  if (
    isRecord(v) &&
    typeof v.name === "string" &&
    typeof v.short === "string" &&
    isHex(v.color) &&
    isHex(v.alternateColor)
  ) {
    return {
      name: v.name,
      short: v.short,
      color: v.color,
      alternateColor: v.alternateColor,
    };
  }
  throw new Error(
    `${where}: a team needs a name, a short name and two hex colours`,
  );
}

function parseGame(v: unknown, where: string): Game {
  if (
    isRecord(v) &&
    typeof v.id === "string" &&
    typeof v.t === "string" &&
    typeof v.home === "string" &&
    typeof v.away === "string" &&
    isNumOrNull(v.hs) &&
    isNumOrNull(v.as) &&
    typeof v.final === "boolean" &&
    typeof v.neutral === "boolean" &&
    isTextOrNull(v.note)
  ) {
    return {
      id: v.id,
      t: v.t,
      home: v.home,
      away: v.away,
      hs: v.hs,
      as: v.as,
      final: v.final,
      neutral: v.neutral,
      note: v.note,
    };
  }
  throw new Error(
    `${where}: malformed game ${JSON.stringify(v).slice(0, 120)}`,
  );
}

function parseSeasonData(raw: unknown, id: string): SeasonData {
  const where = `src/data/games/${id}.json`;
  if (
    !isRecord(raw) ||
    raw.season !== id ||
    !isRecord(raw.teams) ||
    !Array.isArray(raw.games)
  ) {
    throw new Error(`${where}: expected { season: "${id}", teams, games }`);
  }
  const teams = Object.fromEntries(
    Object.entries(raw.teams).map(([abbr, t]) => [
      abbr,
      parseTeam(t, `${where} ${abbr}`),
    ]),
  );
  const games = raw.games.map((g) => parseGame(g, where));
  for (const g of games) {
    if (!teams[g.home] || !teams[g.away])
      throw new Error(`${where}: game ${g.id} names a team missing from teams`);
  }
  return { season: id, teams, games };
}

type Entry = {
  id: string;
  start: string;
  end: string | null;
  note: string | null;
};

function parseList(
  raw: readonly { id: string; start: string; end?: string; note?: string }[],
): { current: Entry; all: Entry[] } {
  const all = raw
    .map((s) => ({
      id: s.id,
      start: s.start,
      end: s.end ?? null,
      note: s.note ?? null,
    }))
    .sort((a, b) => b.start.localeCompare(a.start));
  const [current, ...others] = all.filter((s) => s.end === null);
  if (!current || others.length)
    throw new Error(
      `src/data/seasons.json: exactly one season must have no "end"`,
    );
  return { current, all };
}

const ENTRIES = parseList(list);
export const MAX_FINISHED = ENTRIES.all.find((e) => e.end !== null)?.id;
const cache = new Map<string, SeasonView>();

const seasonData = (id: string) => {
  const raw = dataFile("games", id);
  if (raw === undefined)
    throw new Error(`src/data/games/${id}.json is missing for season ${id}`);
  return parseSeasonData(raw, id);
};

// A season without box scores rates its teams alone, one without preseason totals seeds them from the season before,
// one without injury reports prices its games with the previous game's lineups, and one without a play-by-play record
// on file adds nothing to its players' on-court ratings.
let inputs: Map<string, ModelInputs> | undefined;
const allInputs = () =>
  (inputs ??= cached("site-inputs", () =>
    siteInputs(
      ENTRIES.all.map(({ id }) => ({
        data: seasonData(id),
        box: dataFile("box", id),
        preseason: dataFile("preseason", id),
        injuries: dataFile("injuries", id),
        nbaReports: dataFile("nba-reports", id),
      })),
      draft as unknown as DraftFile,
      MAX_FINISHED
        ? {
            finishedThrough: MAX_FINISHED,
            load: (fn) =>
              cachedByKey(
                "site-ratings-finished-prefix",
                finishedModelFingerprint(MAX_FINISHED),
                fn,
              ),
            loadPlayed: (fn) =>
              cachedPlayed("site-played-core", MAX_FINISHED, fn),
          }
        : undefined,
    ),
  ));

/** A season's model inputs, as compute() read them. */
export const seasonInputs = (id: string) => allInputs().get(id);

function load(entry: Entry): SeasonView {
  const hit = cache.get(entry.id);
  if (hit) return hit;
  const make = () => {
    const data = seasonData(entry.id);
    const teams =
      entry === ENTRIES.current
        ? data.teams
        : coloursOf(data.teams, load(ENTRIES.current).model.data.teams);
    return {
      id: entry.id,
      current: entry.end === null,
      label: seasonLabel(entry.id),
      start: entry.start,
      end: entry.end,
      note: entry.note,
      model: compute({ ...data, teams }, allInputs().get(entry.id)),
    } satisfies SeasonView;
  };
  const view =
    entry.end !== null && MAX_FINISHED
      ? cachedByKey(
          `season-${entry.id}`,
          finishedModelFingerprint(MAX_FINISHED),
          make,
        )
      : cached(`season-${entry.id}`, make);
  cache.set(entry.id, view);
  return view;
}

/** Every season, newest first, each rated once per build. */
export const allSeasons = (): SeasonView[] => ENTRIES.all.map(load);

/** The season in progress: the one without "end" in seasons.json. */
export const currentSeason = (): SeasonView => load(ENTRIES.current);

/** Latest played game's tip-off timestamp in the current season (deterministic across 30-min injury reports). */
export function latestPlayedAt(): string {
  const games = currentSeason().model.data.games;
  let latest = "";
  for (const g of games) if (g.final && g.t > latest) latest = g.t;
  return latest || BUILT_AT.toISOString();
}

/** The URL param for a season in a [...season] route: undefined for the current season, else its id. */
const seasonParam = (season: SeasonRef) =>
  season.current ? undefined : season.id;

/** getStaticPaths for a page under src/pages/[...season]/: one page per season. */
export const seasonPaths = () =>
  allSeasons().map((season) => ({
    params: { season: seasonParam(season) },
    props: { season },
  }));

/** getStaticPaths for src/pages/[...season]/[conference].astro: one home per conference per season. */
export const conferencePaths = () =>
  allSeasons().flatMap((season) =>
    CONFERENCE_ORDER.map((conference) => ({
      params: {
        season: seasonParam(season),
        conference: conferenceSlug(conference),
      },
      props: { season, conference },
    })),
  );

const allMonthPaths = () =>
  allSeasons().flatMap((season) =>
    months(season.model).map((month) => ({
      params: { season: seasonParam(season), month: month.key },
      props: { season, month: month.key },
    })),
  );

/** getStaticPaths for a page per month of games: one per month with a final game, per season. */
export const monthPaths = () => {
  const seasons = allSeasons();
  const finished = seasons.filter((s) => !s.current);
  const expectedFinished = finished.flatMap((season) =>
    months(season.model).map(
      (month) => `${season.id}/games/${month.key}/index.html`,
    ),
  );
  const skipFinished = shouldSkipPageBucket(
    "finished-months",
    expectedFinished,
    finishedExtraKey,
  );
  return (skipFinished ? seasons.filter((s) => s.current) : seasons).flatMap(
    (season) =>
      months(season.model).map((month) => ({
        params: { season: seasonParam(season), month: month.key },
        props: { season, month: month.key },
      })),
  );
};

const hadOldPages = (season: SeasonView) =>
  season.current || season.id === "2025-26";

/** getStaticPaths for a moved page: one redirect per season that had the page. */
export const movedSeasonPaths = () =>
  seasonPaths().filter((p) => hadOldPages(p.props.season));

/** getStaticPaths for a moved month of results: one redirect per month of a season that had them. */
export const movedMonthPaths = () =>
  allMonthPaths().filter((p) => hadOldPages(p.props.season));

function teamColorsSig(): string {
  const teams = currentSeason().model.data.teams;
  return Object.keys(teams)
    .sort()
    .map((abbr) => `${abbr}:${teams[abbr].color}/${teams[abbr].alternateColor}`)
    .join(",");
}

function finishedExtraKey(): { maxFinished: string; extra: string } | null {
  if (!MAX_FINISHED) return null;
  const finished = allSeasons().filter((s) => !s.current);
  const athleteIds = new Set<Athlete>();
  for (const s of finished) {
    const ratings = seasonInputs(s.id)?.players?.ratings;
    if (ratings) for (const a of ratings.athletes) athleteIds.add(a);
  }
  const links: string[] = [];
  for (const id of [...athleteIds].sort((a, b) => a - b)) {
    const link = playerLink(id);
    if (link) links.push(`${id}=${link}`);
  }
  return {
    maxFinished: MAX_FINISHED,
    extra: `colors:${teamColorsSig()}|links:${links.join(",")}`,
  };
}

function currentPlayedGamesExtraKey(): {
  maxFinished: string;
  extra: string;
} | null {
  if (!MAX_FINISHED) return null;
  const cur = currentSeason();
  const activeFinal = [...activeShareGameKeys()].sort().join(",");
  const links = [...playerLinks().entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([id, url]) => `${id}=${url}`)
    .join(",");
  return {
    maxFinished: MAX_FINISHED,
    extra: `cur:${cur.id}|playedAt:${latestPlayedAt()}|active:${activeFinal}|colors:${teamColorsSig()}|links:${links}`,
  };
}

function playersExtraKey(): { maxFinished: string; extra: string } | null {
  if (!MAX_FINISHED) return null;
  const cur = currentSeason();
  const top = [...topSharePlayerIds()].sort((a, b) => a - b).join(",");
  return {
    maxFinished: MAX_FINISHED,
    extra: `cur:${cur.id}|playedAt:${latestPlayedAt()}|top:${top}|colors:${teamColorsSig()}`,
  };
}

/** getStaticPaths for src/pages/[...season]/teams/[team].astro: one page per team per season. */
export const teamPaths = () => {
  const seasons = allSeasons();
  const finished = seasons.filter((s) => !s.current);
  const expectedFinished = finished.flatMap((s) =>
    s.model.abbrs.map((abbr) => `${s.id}/teams/${teamSlug(abbr)}/index.html`),
  );
  const skipFinished = shouldSkipPageBucket(
    "finished-teams",
    expectedFinished,
    finishedExtraKey,
  );
  return (skipFinished ? seasons.filter((s) => s.current) : seasons).flatMap(
    (season) =>
      season.model.abbrs.map((abbr) => ({
        params: { season: seasonParam(season), team: teamSlug(abbr) },
        props: { season, abbr },
      })),
  );
};

/** getStaticPaths for src/pages/[...season]/games/[day]/[matchup].astro: one page per game, played or to come. */
export const gamePaths = () => {
  const seasons = allSeasons();
  const finished = seasons.filter((s) => !s.current);
  const current = seasons.find((s) => s.current);
  const expectedFinished = finished.flatMap((s) =>
    s.model.data.games.map((g) => {
      const slug = gameSlug(g);
      return `${s.id}/games/${slug.day}/${slug.matchup}/index.html`;
    }),
  );
  const skipFinished = shouldSkipPageBucket(
    "finished-games",
    expectedFinished,
    finishedExtraKey,
  );

  const playedCurrentGames = current
    ? current.model.data.games.filter((g) => g.final)
    : [];
  const expectedCurrentPlayed = playedCurrentGames.map((g) => {
    const slug = gameSlug(g);
    return `games/${slug.day}/${slug.matchup}/index.html`;
  });
  const skipCurrentPlayed = shouldSkipPageBucket(
    "current-played-games",
    expectedCurrentPlayed,
    currentPlayedGamesExtraKey,
  );

  const out: {
    params: { season: string | undefined; day: string; matchup: string };
    props: { season: SeasonView; game: Game };
  }[] = [];
  for (const season of seasons) {
    if (!season.current && skipFinished) continue;
    for (const game of season.model.data.games) {
      if (season.current && game.final && skipCurrentPlayed) continue;
      out.push({
        params: { season: seasonParam(season), ...gameSlug(game) },
        props: { season, game },
      });
    }
  }
  return out;
};

/** getStaticPaths for src/pages/record/[season].astro: one track record page per season. */
export const recordPaths = () =>
  allSeasons().map((season) => ({
    params: { season: season.id },
    props: { season },
  }));

/** The season a page shows; the about, seasons, players and all-seasons record pages have none. */
export const routeSeason = (route: Route): SeasonView | null =>
  "season" in route && route.season
    ? (allSeasons().find((s) => s.id === route.season!.id) ?? null)
    : null;

/** The season menu for a page: one link per season, newest first, to the same page in that season. */
export const seasonSwitch = (route: Route) =>
  allSeasons().map((season) => ({
    season,
    href: href(
      switchTarget(route, season, (abbr) => abbr in season.model.data.teams),
    ),
    active: routeSeason(route)?.id === season.id,
  }));

export const team = (season: SeasonView, abbr: Abbr): Team =>
  season.model.data.teams[abbr];

let walked: PlayerTimeline | undefined;
/** The timeline walk with every player in it (lib/player-timeline.ts walkTimeline), walked once per build. */
const fullTimeline = () =>
  (walked ??= cachedPlayed("player-timeline", MAX_FINISHED, () => {
    const seasons = allSeasons().map((s) => ({
      id: s.id,
      label: s.label,
      current: s.current,
      data: s.model.data,
      inputs: seasonInputs(s.id) ?? {},
    }));
    if (!MAX_FINISHED) return walkTimeline(seasons, playerName);
    const finished = seasons.filter((s) => !s.current);
    const rest = seasons.filter((s) => s.current);
    const prefix = cachedByKey(
      "player-timeline-finished-prefix",
      finishedModelFingerprint(MAX_FINISHED),
      () => walkTimelinePrefix(finished),
    );
    return walkTimelineContinue(prefix, rest, playerName);
  }));

let world: PlayerWorld | undefined;
/** What every player's page reads (lib/player-page.ts), gathered once per build. */
const playerWorld = (): PlayerWorld =>
  (world ??= (() => {
    const full = fullTimeline();
    const players = seasonInputs(currentSeason().id)?.players;
    return {
      full,
      kept: { ...full, players: keepEver(full) },
      model: currentSeason().model,
      box: players?.box,
      ratings: players?.boxRatings
        ? { all: players.ratings, box: players.boxRatings }
        : undefined,
    };
  })());

let links: Map<Athlete, string> | undefined;
/** Each player with a page, to its link: everyone rated in the latest fit, and everyone the players page keeps. */
const playerLinks = () =>
  (links ??= new Map(
    pageIds(playerWorld()).map((id) => [
      id,
      href({ kind: "player", id, name: playerName(id) ?? `Player ${id}` }),
    ]),
  ));

/** The link to a player's page, or undefined when he has none. */
export const playerLink = (id: Athlete): string | undefined =>
  playerLinks().get(id);

let ratingMap: Map<Athlete, number | null> | undefined;
/** A player's current unified rating (points a game over replacement), or null if unranked. */
export const playerRating = (id: Athlete): number | null => {
  if (!ratingMap) {
    const { full } = playerWorld();
    const at = full.days.length - 1;
    ratingMap = new Map(
      full.players.map((p) => [p.id, at >= 0 ? p.total[at] : null]),
    );
  }
  return ratingMap.get(id) ?? null;
};

/** Every team any season names, in its newest season's names and line colour. */
const teamLooks = () => {
  const teams: Record<Abbr, TeamLook & { name: string }> = {};
  for (const s of allSeasons())
    for (const [a, t] of Object.entries(s.model.data.teams))
      teams[a] ??= { name: t.name, short: t.short, tint: lineColor(t) };
  return teams;
};

let players: ChartData | undefined;
/**
 * The players page's table (lib/player-timeline.ts), each player's points a game over replacement, with each team it
 * names in its newest season's short name and line colour and each player's link, built once per build for the page,
 * its league-lines file and the copy its script fetches.
 */
export const playerChart = (): ChartData =>
  (players ??= (() => {
    const { kept } = playerWorld();
    const teams = Object.fromEntries(
      Object.entries(teamLooks()).map(([a, t]) => [
        a,
        { short: t.short, tint: t.tint },
      ]),
    );
    // Only what the page draws: its ranking, not each player's rating, which would double the fetched table.
    const drawn = kept.players.map((p) => ({
      id: p.id,
      name: p.name,
      total: p.total,
      stints: p.stints,
      ...(p.out?.length ? { out: p.out } : {}),
    }));
    return {
      days: kept.days,
      seasons: kept.seasons,
      players: drawn,
      teams,
      links: Object.fromEntries(
        kept.players.flatMap((p) => {
          const l = playerLink(p.id);
          return l ? [[p.id, l]] : [];
        }),
      ),
    };
  })());

/** One player's page: what it shows, and each team it names. */
export type PlayerPageProps = {
  view: PlayerView;
  teams: Record<Abbr, TeamLook & { name: string }>;
};

/** getStaticPaths for src/pages/players/[player].astro: one page per player with one (playerLink). */
export const playerPaths = () => {
  const w = playerWorld();
  const ids = pageIds(w);
  const expectedFiles = ids.map(
    (id) =>
      `players/${playerSlug(id, playerName(id) ?? `Player ${id}`)}/index.html`,
  );
  if (shouldSkipPageBucket("players", expectedFiles, playersExtraKey))
    return [];
  const looks = teamLooks();
  return ids.map((id) => {
    const view = playerView(w, id);
    const named = new Set([
      ...view.stints.map(([, a]) => a),
      ...view.log.flatMap((g) => [g.team, g.opp]),
      ...(view.worth ? Object.keys(view.worth.league) : []),
    ]);
    const teams = Object.fromEntries(
      [...named].map((a) => [
        a,
        looks[a] ?? { name: a, short: a, tint: "var(--viz-line-muted)" },
      ]),
    );
    return {
      params: { player: playerSlug(id, view.name) },
      props: { view, teams } satisfies PlayerPageProps,
    };
  });
};

let injuries: InjuryRecord | undefined;
/** How often each status on the NBA's injury report has played, over every season with a report (lib/injury-record.ts). */
export const injuryRecord = (): InjuryRecord =>
  (injuries ??= cachedPlayed("injury-record", MAX_FINISHED, () =>
    injuryRecordOf(
      [...ENTRIES.all].reverse().flatMap(({ id }) => {
        const raw = dataFile("nba-reports", id),
          box = seasonInputs(id)?.players?.box;
        return raw === undefined || !box
          ? []
          : listingsOf({
              id,
              games: seasonData(id).games,
              archive: parseNbaArchive(raw, id),
              box,
            });
      }),
    ),
  ));

/** Vegas's chance for each of a season's games it priced, game id to the home side's chance (scripts/vegas.ts). */
export function vegasChances(id: string): Record<string, number> {
  const raw = vegasFile(id);
  if (raw === undefined) return {};
  if (!isRecord(raw) || raw.season !== id || !isRecord(raw.chances))
    throw new Error(
      `scripts/vegas/${id}.json: expected { season: "${id}", chances }`,
    );
  const out: Record<string, number> = {};
  for (const [game, p] of Object.entries(raw.chances)) {
    if (typeof p !== "number" || !(p >= 0 && p <= 1))
      throw new Error(
        `scripts/vegas/${id}.json: game ${game} has no chance from 0 to 1`,
      );
    out[game] = p;
  }
  return out;
}

let recordCache: TrackRecord | undefined;
/** Every season's pre-game chances scored together and by season (lib/record.ts), computed once per build. */
export const allTrackRecord = (): TrackRecord =>
  (recordCache ??= cachedPlayed("track-record", MAX_FINISHED, () =>
    trackRecord(allSeasons().map((s) => ({ ...s, vegas: vegasChances(s.id) }))),
  ));

/** What a list of games still to play says when it has none. */
export const noGamesAhead = (season: SeasonView) =>
  season.current
    ? "No games in the next seven days."
    : `The ${season.label} season is over.`;

const nbaArchiveCache = new Map<string, NbaArchive | null>();
/** The NBA injury report saved for one game of a season, or undefined when none covers it. */
export function nbaReportFor(
  seasonId: string,
  gameId: string,
): GameReport | undefined {
  let archive = nbaArchiveCache.get(seasonId);
  if (archive === undefined) {
    const raw = dataFile("nba-reports", seasonId);
    archive = raw === undefined ? null : parseNbaArchive(raw, seasonId);
    nbaArchiveCache.set(seasonId, archive);
  }
  return archive?.games[gameId];
}

let directory: DirectoryRow[] | undefined;
/** Every currently ranked player for the players page's searchable directory, built once per build. */
export const playerDirectory = (): DirectoryRow[] =>
  (directory ??= buildDirectory(playerWorld(), teamLooks(), playerLink));

let search: SearchIndex | undefined;
/** The site-wide quick-jump index (teams, players, upcoming games, tools), built once per build. */
export const searchIndex = (): SearchIndex => {
  if (search) return search;
  const w = playerWorld();
  return (search = buildSearchIndex(
    currentSeason(),
    TODAY,
    w,
    teamLooks(),
    pageIds(w),
    playerLink,
  ));
};

let sosCache: ScheduleStrength | undefined;
/** Remaining and played Strength of Schedule for the current season, built once per build. */
export const scheduleStrength = (): ScheduleStrength => {
  if (sosCache) return sosCache;
  return (sosCache = cachedPlayed(
    "schedule-strength",
    MAX_FINISHED,
    () => {
      const season = currentSeason();
      const sched = parseSchedule(dataFile("schedule", season.id), season.id);
      return scheduleStrengthOf(season.model, sched);
    },
    TODAY,
  ));
};

let compareCache: CompareDataset | undefined;
/** Compact player comparison dataset across 2015–16 to today, built once per build. */
export const compareDataset = (): CompareDataset =>
  (compareCache ??= buildCompareDataset(
    playerWorld(),
    teamLooks(),
    playerLink,
  ));

/** Current-season games within [TODAY - 2d, TODAY + 4d] that get bespoke matchup share PNGs. */
export function activeShareGames(): Game[] {
  const from = addDays(TODAY, -2);
  const to = addDays(TODAY, 4);
  return currentSeason().model.data.games.filter((g) => {
    const d = dayKey(g.t);
    return d >= from && d <= to;
  });
}

/** Top N currently ranked players who get bespoke player share PNGs. */
export const TOP_SHARE_PLAYERS = 50;
export const topSharePlayers = (): DirectoryRow[] =>
  playerDirectory().slice(0, TOP_SHARE_PLAYERS);

let activeGamesCache: Set<string> | undefined;
/** Keys of active current-season games that get bespoke matchup share PNGs, cached once per build. */
export const activeShareGameKeys = (): Set<string> =>
  (activeGamesCache ??= new Set(activeShareGames().map(gameShareKey)));

let topPlayersCache: Set<number> | undefined;
/** Athlete ids of the top 50 ranked players who get bespoke player share PNGs, cached once per build. */
export const topSharePlayerIds = (): Set<number> =>
  (topPlayersCache ??= new Set(topSharePlayers().map((p) => p.id)));

/** Share-image scope (active matchup keys + top 50 ranked player ids), built lazily per kind. */
export const shareScope = (): ShareScope => ({
  activeGames: activeShareGameKeys(),
  topPlayers: topSharePlayerIds(),
});

/** Builds one player's view on demand (for top-player share cards). */
export const playerViewById = (id: Athlete): PlayerView =>
  playerView(playerWorld(), id);
