// Machine-readable /llms.txt directory for AI search engines (ChatGPT, Perplexity, Claude, Google AI Overviews),
// exposing live headline NBA figures and clean links to SwishRank's pages and open JSON endpoints.
import type { APIRoute } from "astro";
import { pct, pctTenth, rating } from "../lib/format.ts";
import { share } from "../lib/injury-record.ts";
import { oddsPct } from "../lib/race.ts";
import { allTrackRecord, BUILT_AT, currentSeason, injuryRecord, playerDirectory, scheduleStrength } from "../lib/season.ts";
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

  const topTeams = m.order.slice(0, 5).map((a, i) => `${i + 1}. ${m.data.teams[a].name} (${rating(m.r[a])})`).join(", ");
  const topPlayers = dir.slice(0, 5).map((p) => `${p.rank}. ${p.name} (${p.teamShort}, ${Math.round(p.total)} value/g)`).join(", ");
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
    "> Transparent, lineup-adjusted NBA Elo ratings, daily game predictions, live injury-report win-probability swings, 20,000-season playoff and draft lottery simulations, and career player ratings since 2015–16.",
    "",
    `Updated: ${BUILT_AT.toISOString()} (${season.label} NBA season)`,
    "",
    "## Live Snapshot",
    `- Top 5 NBA Teams (Elo): ${topTeams}`,
    ...(titleFavs ? [`- Top 5 Title Favorites: ${titleFavs}`] : []),
    ...(topPlayers ? [`- Top 5 NBA Players (Value/game over replacement): ${topPlayers}`] : []),
    `- NBA Injury Report Historical Play Rates (${inj.games} games since ${inj.since}): Probable ${pctTenth(share(inj.statuses.Probable))}, Questionable ${pctTenth(share(inj.statuses.Questionable))}, Doubtful ${pctTenth(share(inj.statuses.Doubtful))}, Out ${pctTenth(share(inj.statuses.Out))}`,
    `- Historical Model Accuracy (${rec.all.games} games since 2015–16): Favorites won ${pctTenth(rec.all.favouriteWon)}; vs. Vegas log loss ${rec.same.model.logLoss.toFixed(4)} vs ${rec.same.vegas.logLoss.toFixed(4)}`,
    ...(sos.rows.length ? [`- Hardest Remaining Schedule: ${m.data.teams[sos.rows[0].abbr].name} | Easiest: ${m.data.teams[sos.rows.at(-1)!.abbr].name}`] : []),
    ...(slate.day && slate.games.length
      ? [
          `- Active Slate (${slate.day}, ${slate.games.length} games): ${slate.games
            .slice(0, 6)
            .map((g) => `${g.awayShort} ${pct(g.fixture.lines[0].chance)} at ${g.homeShort} ${pct(g.fixture.lines[1].chance)}`)
            .join("; ")}`,
        ]
      : []),
    "",
    "## Key Pages",
    `- [NBA Elo Ratings & Power Rankings](${base}/): All 30 teams rated daily`,
    `- [Today's NBA Predictions & Injury Impact](${base}/today/): Win probabilities, Elo gaps, lineup shifts, and per-player injury swings updated every 30 minutes`,
    `- [NBA Playoff & Title Odds](${base}/odds/): 20,000-season Monte Carlo projections, series matchups, and conference cutoffs`,
    `- [NBA Draft Lottery Simulator & Odds](${base}/lottery/): Interactive ping-pong ball simulator and exact 1–14 pick probability matrix`,
    `- [NBA Strength of Schedule](${base}/schedule/): Remaining and played schedule difficulty, home/away splits, and back-to-backs`,
    `- [Best NBA Players](${base}/players/): Daily value-over-replacement rankings and No. 1 timeline since 2015–16`,
    `- [Compare NBA Players](${base}/players/compare/): Side-by-side career curve and impact comparison`,
    `- [NBA Injury Report Study & Live Impact](${base}/injury-report/): Tonight's injury swings plus how often Questionable/Probable/Doubtful/Out players actually play`,
    `- [Prediction Accuracy & Track Record](${base}/record/): Public calibration and head-to-head benchmark against Vegas closing lines`,
    `- [How NBA Elo Ratings Work](${base}/about/): Interactive methodology explainer`,
    "",
    "## Open Data & Feeds (CORS-enabled JSON & RSS)",
    `- [Team Elo Ratings JSON](${base}/api/ratings.json)`,
    `- [Today's Predictions & Injury Swings JSON](${base}/api/today.json)`,
    `- [Playoff & Lottery Odds JSON](${base}/api/odds.json)`,
    `- [Strength of Schedule JSON](${base}/api/schedule.json)`,
    `- [Daily RSS Feed](${base}/rss.xml)`,
    `- [Open Data Documentation](${base}/data/)`,
    "",
  ];

  return new Response(lines.join("\n"), {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Access-Control-Allow-Origin": "*" },
  });
};
