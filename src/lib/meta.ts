// What a page says about itself to a search engine or a link preview: the site's name, and each page's title
// and description, built from the season model the page shows. Ranks, records and ratings come from the
// helpers the tables use, so a description never disagrees with the page under it.
import type { Abbr } from "./elo.ts";
import {
  dayWithYear,
  longDay,
  matchup,
  pct,
  rating,
  record,
} from "./format.ts";
import type { GameView } from "./game.ts";
import type { Route } from "./routes.ts";
import type { SeasonView } from "./season.ts";
import { place, standings, standingsRecord, type Conference } from "./teams.ts";

/** The site's name: the wordmark, every document title and every share image. */
export const SITE_NAME = "SwishRank";

/** A share image's size in px: the 1.91:1 that link previews show. */
export const SHARE_SIZE = { width: 1200, height: 630 } as const;

type Shown = Pick<SeasonView, "model" | "current" | "label">;

/** "a", "a and b", "a, b and c" */
const list = (items: readonly string[]) =>
  items.length < 2
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

/** A season home's document title, led by the words people search for. */
export const homeTitle = (
  season: Pick<SeasonView, "label">,
  conference?: Conference,
) =>
  conference
    ? `${season.label} ${conference} power rankings`
    : `NBA power rankings ${season.label}`;

/** A season home's h1, and its share image's heading, which has room for one line at this length. */
export const homeHeading = (
  season: Pick<SeasonView, "label">,
  conference?: Conference,
) =>
  conference
    ? `${season.label} · ${conference}ern Conference`
    : `${season.label} NBA power rankings`;

/** Who tops the league's table, or one conference's: "The Timberwolves lead at 1606." */
export function leaders(season: Shown, conference?: Conference): string {
  const m = season.model;
  if (m.results.length === 0)
    return "Every team starts from its preseason odds.";
  const { order, rank } = standings(m, conference);
  const top = order.filter((a) => rank[a] === 1);
  const names = list(top.map((a) => `the ${m.data.teams[a].short}`));
  const where = conference ? ` in the ${conference}` : "";
  const verb = season.current
    ? top.length > 1
      ? "share the lead"
      : "lead"
    : top.length > 1
      ? "finished tied for first"
      : "finished first";
  return `${names[0].toUpperCase()}${names.slice(1)} ${verb}${where} at ${rating(m.r[top[0]])}.`;
}

export function homeDescription(
  season: Shown,
  conference?: Conference,
): string {
  const count = standings(season.model, conference).order.length;
  const teams = conference
    ? `all ${count} ${conference}ern Conference teams`
    : `all ${count} NBA teams`;
  const lede = season.current
    ? `Power rankings for ${teams}, updated after each day of games from every score this season.`
    : `How ${teams}' ratings moved through ${season.label}.`;
  return `${lede} ${leaders(season, conference)}`;
}

/** The odds page's document title, led by the words people search for. */
export const oddsTitle = (
  season: Pick<SeasonView, "label">,
  conference?: Conference,
) =>
  conference
    ? `${season.label} ${conference} playoff odds`
    : `NBA playoff and championship odds ${season.label}`;

/** "Every NBA team's projected record and its chances … The Spurs have the best championship chance, at 25%." */
export function oddsDescription(
  season: Shown,
  title: Record<Abbr, number>,
  conference?: Conference,
): string {
  const { order } = standings(season.model, conference);
  const best = [...order].sort((a, b) => title[b] - title[a])[0];
  const who = conference
    ? `Every ${conference}ern Conference team's`
    : "Every NBA team's";
  const lead = best
    ? ` The ${season.model.data.teams[best].short} have the best championship chance${conference ? ` in the ${conference}` : ""}, at ${Math.round(title[best])}%.`
    : "";
  return `${who} projected record and its chances to make the playoffs and win the championship.${lead}`;
}

/**
 * A team page's document title, led by the words people search for and ending in the answer to them:
 * "Boston Celtics power ranking 2026–27: 9th of 30". Before the team's first game it has no rank to give.
 */
export function teamTitle(
  season: Pick<SeasonView, "model" | "label">,
  abbr: Abbr,
): string {
  const m = season.model;
  const title = `${m.data.teams[abbr].name} power ranking ${season.label}`;
  const [W, L] = standingsRecord(m, abbr);
  return W + L === 0
    ? title
    : `${title}: ${place(m, abbr)} of ${m.abbrs.length}`;
}

/** "The Celtics are 9th of 30 at 1032 with a 3–1 record." and what the page holds. */
export function teamDescription(
  season: Pick<SeasonView, "model" | "current">,
  abbr: Abbr,
): string {
  const m = season.model;
  const [W, L] = standingsRecord(m, abbr);
  const name = `The ${m.data.teams[abbr].short}`;
  const holds = season.current
    ? "Top player ratings, playoff and championship odds, strength of schedule, rating chart and next games."
    : "Top player ratings, rating chart and rating history.";
  if (W + L === 0)
    return `${name} have not played yet, so they are rated on their preseason odds. ${holds}`;
  return `${name} ${season.current ? "are" : "finished"} ${place(m, abbr)} of ${m.abbrs.length} at ${rating(m.r[abbr])} with a ${record(W, L)} record. ${holds}`;
}

/**
 * A game page's document title, led by the words people search for: the score once it is played, "Cavaliers 95,
 * Bulls 97, Oct 27, 2015", and before that what the page gives, "Nets vs Thunder prediction and win probability,
 * Dec 2, 2026".
 */
export function gameTitle(
  season: Pick<SeasonView, "model">,
  view: GameView,
): string {
  const short = (a: Abbr) => season.model.data.teams[a].short;
  const { away, home } = view;
  const when = dayWithYear(view.day);
  if (away.line && home.line)
    return `${short(away.abbr)} ${away.line.score}, ${short(home.abbr)} ${home.line.score}, ${when}`;
  return `${short(away.abbr)} vs ${short(home.abbr)} prediction and win probability, ${when}`;
}

/** "The Pacers beat the Thunder 117–114 on Friday, January 23, with a 5% chance." or the chances of a game to come. */
export function gameDescription(
  season: Pick<SeasonView, "model">,
  view: GameView,
): string {
  const short = (a: Abbr) => season.model.data.teams[a].short;
  const { away, home } = view;
  const when = longDay(view.day);
  const winner = [away, home].find((s) => s.line?.won);
  const loser = winner === away ? home : away;
  if (winner?.line && loser.line) {
    return `The ${short(winner.abbr)} beat the ${short(loser.abbr)} ${record(winner.line.score, loser.line.score)} on ${when}, with a ${pct(winner.chance)} chance. Win chances, rating changes and both teams' recent games.`;
  }
  return `${matchup(`The ${short(away.abbr)}`, `the ${short(home.abbr)}`, view.game.neutral)} on ${when}: ${pct(away.chance)} to ${pct(home.chance)} on today's ratings. Win chances and both teams' recent games.`;
}

/** The players page's document title, led by the words people search for. */
export const PLAYERS_TITLE = "Best NBA players by rating";

/** The how-it-works page's document title, led by the words people search for. */
export const ABOUT_TITLE = "How NBA power rankings work";

/** The track record page's document title, led by the words people search for. */
export const RECORD_TITLE = "NBA prediction accuracy and track record";

/** One season's track record document title. */
export const seasonRecordTitle = (season: Pick<SeasonView, "label">) =>
  `${season.label} NBA prediction accuracy and track record`;

/** "How SwishRank's pre-game win chances score on 13,452 NBA games since 2015–16 …", with the figures the page shows. */
export const recordDescription = (
  since: string,
  games: string,
  won: string,
  logLoss: { model: string; vegas: string },
) =>
  `How SwishRank's pre-game win chances score on ${games} NBA games since ${since}: the favorite won ${won}. On the games Vegas priced, the model's log loss is ${logLoss.model} and Vegas's ${logLoss.vegas}, where lower is better.`;

/** One season's track record description, handling young seasons with no games or no Vegas lines yet. */
export const seasonRecordDescription = (
  label: string,
  games: string,
  won?: string,
  logLoss?: { model: string; vegas: string },
) => {
  if (!won)
    return `How SwishRank's pre-game win chances score in the ${label} NBA season.`;
  const vegas = logLoss
    ? ` On the games Vegas priced, the model's log loss is ${logLoss.model} and Vegas's ${logLoss.vegas}, where lower is better.`
    : "";
  return `How SwishRank's pre-game win chances scored on ${games} NBA games in ${label}: the favorite won ${won}.${vegas}`;
};

/** The injury report page's document title, led by the words people search for. */
export const INJURY_REPORT_TITLE =
  "NBA injury report and how often Questionable players play";

/** "How often an NBA player on the injury report plays that night … LeBron James was listed Questionable 177 times and played in 161.", with the figures the page shows. */
export const injuryReportDescription = (
  since: string,
  games: string,
  played: {
    probable: string;
    questionable: string;
    doubtful: string;
    out: string;
  },
  most?: { name: string; listed: string; played: string },
) =>
  `Tonight's NBA injury report and how often each status plays over ${games} games since ${since}: Probable ${played.probable}, Questionable ${played.questionable}, Doubtful ${played.doubtful} and Out ${played.out}.${most ? ` ${most.name} was listed Questionable ${most.listed} times and played in ${most.played}.` : ""}`;

/** "Every NBA player's rating since 2015–16 … Nikola Jokic is No. 1 at 99, as he has been since Mar 2023." */
export const playersDescription = (
  since: string,
  lead: { name: string; total: string; from: string },
) =>
  `Every NBA player ranked since ${since} by the rating points a game he adds over a replacement-level player, and who was No. 1 when. ${lead.name} is No. 1 at ${lead.total}, as he has been since ${lead.from}.`;

/** Today's slate document title and description. */
export const todayTitle = (dayLabel?: string | null) =>
  dayLabel
    ? `NBA game predictions and win chances · ${dayLabel}`
    : "NBA game predictions and win chances today";

export const todayDescription = (
  count: number,
  dayLabel: string | null,
  topGame?: string,
  injuriesCount = 0,
) => {
  if (!count || !dayLabel)
    return "Daily NBA game predictions, lineup-adjusted win chances and injury report updates from SwishRank.";
  const inj =
    injuriesCount > 0
      ? ` ${injuriesCount} players listed on tonight's NBA injury report.`
      : "";
  return `${count} NBA ${count === 1 ? "game" : "games"} on ${dayLabel}: lineup-adjusted win chances and injury report impact${topGame ? `, led by ${topGame}` : ""}.${inj}`;
};

/** Draft lottery simulator document title and description. */
export const lotteryTitle = (season: Pick<SeasonView, "label">) =>
  `NBA Draft Lottery simulator and odds ${season.label}`;

export const lotteryDescription = (
  season: Pick<SeasonView, "label">,
  topTeam?: string,
) =>
  `Run the ${season.label} NBA Draft Lottery with official ping-pong ball odds and 1–14 pick probabilities from SwishRank's 20,000-season simulation.${topTeam ? ` The ${topTeam} lead the lottery order.` : ""}`;

/** Strength of schedule document title and description. */
export const scheduleTitle = (season: Pick<SeasonView, "label">) =>
  `NBA strength of schedule ${season.label}`;

export const scheduleDescription = (
  season: Pick<SeasonView, "label">,
  hardest?: string,
  easiest?: string,
) =>
  `Remaining and played NBA strength of schedule for all 30 teams in ${season.label}, adjusted for home court and back-to-backs.${hardest && easiest ? ` The ${hardest} have the hardest schedule left; the ${easiest} have the easiest.` : ""}`;

/** Player comparison tool document title and description. */
export const COMPARE_TITLE = "Compare NBA players since 2015–16";
export const COMPARE_DESCRIPTION =
  "Put up to four NBA players side by side since 2015–16: player ratings, box score and plus-minus parts, career highs, and team impact.";

/** Open data and feeds page title and description. */
export const DATA_TITLE = "NBA power rankings data, JSON feeds and RSS";
export const DATA_DESCRIPTION =
  "Static JSON feeds and RSS for SwishRank's NBA power rankings, daily game chances, playoff odds and strength of schedule.";

/** Optional page-specific entity metadata emitted alongside breadcrumbs as schema.org JSON-LD. */
export type StructuredExtra = {
  game?: {
    awayName: string;
    homeName: string;
    startDate: string;
    final: boolean;
    awayScore: number | null;
    homeScore: number | null;
    description?: string;
  };
  team?: { name: string };
  player?: { name: string; teamName?: string };
};

/**
 * What a page tells a search engine about itself as schema.org JSON-LD: the site's name on the current season's
 * home (https://developers.google.com/search/docs/appearance/site-names), breadcrumb trails on nested pages,
 * and rich SportsEvent / SportsTeam / Person entities when provided.
 * `title` is the page's h1 and `url` makes a page's absolute URL.
 */
export function structuredData(
  route: Route | undefined,
  season: Pick<SeasonView, "label">,
  title: string,
  url: (route: Route) => string,
  extra?: StructuredExtra,
): object[] {
  if (!route) return [];
  if (route.kind === "home") {
    return route.season.current && !route.conference
      ? [
          {
            "@context": "https://schema.org",
            "@type": "WebSite",
            name: SITE_NAME,
            url: url(route),
          },
        ]
      : [];
  }
  const trail: { name: string; route: Route }[] =
    route.kind === "team"
      ? [
          {
            name: homeHeading(season),
            route: { kind: "home", season: route.season },
          },
        ]
      : route.kind === "game"
        ? [
            {
              name: homeHeading(season),
              route: { kind: "home", season: route.season },
            },
            { name: "Games", route: { kind: "games", season: route.season } },
          ]
        : route.kind === "player" || route.kind === "compare"
          ? [{ name: "Players", route: { kind: "players" } }]
          : route.kind === "record" && route.season
            ? [{ name: "Track record", route: { kind: "record" } }]
            : [];

  const blocks: object[] = [];
  if (trail.length > 0) {
    blocks.push({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [...trail, { name: title, route }].map((crumb, i) => ({
        "@type": "ListItem",
        position: i + 1,
        name: crumb.name,
        item: url(crumb.route),
      })),
    });
  }

  if (route.kind === "game" && extra?.game) {
    const g = extra.game;
    blocks.push({
      "@context": "https://schema.org",
      "@type": "SportsEvent",
      name: `${g.awayName} vs ${g.homeName}`,
      sport: "Basketball",
      startDate: g.startDate,
      eventStatus: g.final
        ? "https://schema.org/EventCompleted"
        : "https://schema.org/EventScheduled",
      url: url(route),
      awayTeam: {
        "@type": "SportsTeam",
        name: g.awayName,
        sport: "Basketball",
      },
      homeTeam: {
        "@type": "SportsTeam",
        name: g.homeName,
        sport: "Basketball",
      },
      ...(g.description ? { description: g.description } : {}),
    });
  } else if (route.kind === "team" && extra?.team) {
    blocks.push({
      "@context": "https://schema.org",
      "@type": "SportsTeam",
      name: extra.team.name,
      sport: "Basketball",
      url: url(route),
      memberOf: {
        "@type": "SportsOrganization",
        name: "National Basketball Association",
      },
    });
  } else if (route.kind === "player" && extra?.player) {
    blocks.push({
      "@context": "https://schema.org",
      "@type": "Person",
      name: extra.player.name,
      jobTitle: "NBA Basketball Player",
      url: url(route),
      ...(extra.player.teamName
        ? {
            affiliation: {
              "@type": "SportsTeam",
              name: extra.player.teamName,
              sport: "Basketball",
            },
          }
        : {}),
    });
  }

  return blocks;
}
