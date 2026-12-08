// Machine-readable /llms.txt directory for AI search engines (ChatGPT, Perplexity, Claude, Google AI Overviews),
// exposing live headline NBA figures and clean links to SwishRank's pages and open JSON endpoints.
import type { APIRoute } from "astro";
import { pct, pctTenth, rating } from "../lib/format.ts";
import { share } from "../lib/injury-record.ts";
import { oddsPct } from "../lib/race.ts";
import {
  allTrackRecord,
  BUILT_AT,
  currentSeason,
  injuryRecord,
  playerDirectory,
  scheduleStrength,
} from "../lib/season.ts";
import { currentOdds, todaySlate } from "../lib/season-odds.ts";

export const GET: APIRoute = ({ site }) => {
  const base = (site?.href ?? "https://swishrank.com/").replace(/\/$/, "");
  const season = currentSeason();
  const m = season.model;
  const slate = todaySlate();
  const odds = currentOdds();
  const dir = playerDirectory();
  const inj = injuryRecord();
  const rec = allTrackRecord();
  const sos = scheduleStrength();

  const topTeams = m.order
    .slice(0, 5)
    .map((a, i) => `${i + 1}. ${m.data.teams[a].name} (${rating(m.r[a])})`)
    .join(", ");
  const topPlayers = dir
    .slice(0, 5)
    .map(
      (p) =>
        `${p.rank}. ${p.name} (${p.teamShort}, ${Math.round(p.total)} value/g)`,
    )
    .join(", ");
  const titleFavs = odds
    ? [...m.abbrs]
        .sort((a, b) => odds.teams[b].title - odds.teams[a].title)
        .slice(0, 5)
        .map((a) => `${m.data.teams[a].short} ${oddsPct(odds.teams[a].title)}`)
        .join(", ")
    : "";

  const lines = [
    "# SwishRank",
    "",
    "> NBA power rankings adjusted for who plays, daily game win chances, live injury-report swings, 20,000-season playoff and draft lottery odds, and daily player ratings since 2015–16.",
    "",
    `Updated: ${BUILT_AT.toISOString()} (${season.label} NBA season)`,
    "",
    "## Live Snapshot",
    `- Top 5 NBA Teams (Power Rankings): ${topTeams}`,
    ...(titleFavs ? [`- Top 5 Championship Favorites: ${titleFavs}`] : []),
    ...(topPlayers ? [`- Top 5 NBA Players (rating): ${topPlayers}`] : []),
    `- NBA Injury Report Play Rates (${inj.games} games since ${inj.since}): Probable ${pctTenth(share(inj.statuses.Probable))}, Questionable ${pctTenth(share(inj.statuses.Questionable))}, Doubtful ${pctTenth(share(inj.statuses.Doubtful))}, Out ${pctTenth(share(inj.statuses.Out))}`,
    `- Track Record (${rec.all.games} games since 2015–16): Favorites won ${pctTenth(rec.all.favouriteWon)}; vs Vegas log loss ${rec.same.model.logLoss.toFixed(4)} vs ${rec.same.vegas.logLoss.toFixed(4)}`,
    ...(sos.rows.length
      ? [
          `- Hardest Remaining Schedule: ${m.data.teams[sos.rows[0].abbr].name} | Easiest: ${m.data.teams[sos.rows.at(-1)!.abbr].name}`,
        ]
      : []),
    ...(slate.day && slate.games.length
      ? [
          `- Active Slate (${slate.day}, ${slate.games.length} games): ${slate.games
            .slice(0, 6)
            .map(
              (g) =>
                `${g.awayShort} ${pct(g.fixture.lines[0].chance)} at ${g.homeShort} ${pct(g.fixture.lines[1].chance)}`,
            )
            .join("; ")}`,
        ]
      : []),
    "",
    "## Key Pages",
    `- [NBA power rankings](${base}/): All 30 teams rated after every game`,
    `- [Today's NBA games](${base}/today/): Win chances, lineup shifts and injury-report swings updated every half hour`,
    `- [NBA playoff and championship odds](${base}/odds/): 20,000 simulated seasons, likely series matchups and conference cutoffs`,
    `- [NBA draft lottery simulator](${base}/lottery/): Run a live drawing and check every 1–14 pick chance`,
    `- [NBA strength of schedule](${base}/schedule/): Remaining and played schedule difficulty, home/away splits and back-to-backs`,
    `- [Best NBA players](${base}/players/): Daily player ratings and No. 1 timeline since 2015–16`,
    `- [Compare NBA players](${base}/players/compare/): Put up to four career rating curves side by side`,
    `- [NBA injury report](${base}/injury-report/): Tonight's injury swings plus how often Probable, Questionable, Doubtful and Out players play`,
    `- [Track record](${base}/record/): Pre-game calibration and accuracy against Vegas closing lines`,
    `- [How the ratings work](${base}/about/): How team ratings, lineups and player values are built`,
    "",
    "## Open Data and Feeds (CORS-enabled JSON and RSS)",
    `- [Team ratings JSON](${base}/api/ratings.json)`,
    `- [Today's games and injuries JSON](${base}/api/today.json)`,
    `- [Playoff and lottery odds JSON](${base}/api/odds.json)`,
    `- [Strength of schedule JSON](${base}/api/schedule.json)`,
    `- [Daily RSS feed](${base}/rss.xml)`,
    `- [Data and feeds documentation](${base}/data/)`,
    "",
  ];

  return new Response(lines.join("\n"), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
    },
  });
};
