// npm run brief [-- --format=all|social|reddit-nba|reddit-injuries]:
// Generates ready-to-post daily & weekly distribution copy directly from SwishRank's live model:
// - X / Bluesky daily slate & injury-swing thread
// - r/nba weekly Elo power rankings, title odds & strength-of-schedule Markdown post
// - r/fantasybball NBA injury report study + tonight's biggest Questionable swings
import { existsSync, readFileSync } from "node:fs";
import type { DraftFile } from "../src/lib/draft.ts";
import { compute, dayKey, type Game, type SeasonData } from "../src/lib/elo.ts";
import { weekChange, weekFinding } from "../src/lib/facts.ts";
import {
  int,
  longDay,
  pct,
  pctTenth,
  rating,
  record,
  seasonLabel,
  shortDay,
  signed,
} from "../src/lib/format.ts";
import { injuryRecordOf, listingsOf, share } from "../src/lib/injury-record.ts";
import { siteInputs } from "../src/lib/inputs.ts";
import { reportClock } from "../src/lib/matchup.ts";
import { parseNbaArchive } from "../src/lib/nba-report.ts";
import { daySeed, teamOdds } from "../src/lib/odds.ts";
import { DRIFT, setupAt, simulate } from "../src/lib/project.ts";
import { gameSlug } from "../src/lib/routes.ts";
import { parseSchedule, scheduledFixtures } from "../src/lib/schedule.ts";
import { scheduleStrengthOf } from "../src/lib/sos.ts";
import { standingsRecord } from "../src/lib/teams.ts";
import { buildTodaySlate } from "../src/lib/today.ts";

const read = (path: string): unknown => {
  const url = new URL(`../src/data/${path}`, import.meta.url);
  return existsSync(url) ? JSON.parse(readFileSync(url, "utf8")) : undefined;
};

const list = read("seasons.json") as {
  id: string;
  start: string;
  end?: string;
}[];
const currentEntry = list.find((s) => !s.end);
if (!currentEntry) throw new Error("No active season in src/data/seasons.json");
const ids = list.map((s) => s.id).sort();
const names = (read("players.json") as Record<string, string>) ?? {};

const files = ids.map((id) => ({
  id,
  data: read(`games/${id}.json`) as SeasonData,
  box: read(`box/${id}.json`),
  preseason: read(`preseason/${id}.json`),
  injuries: read(`injuries/${id}.json`),
  nbaReports: read(`nba-reports/${id}.json`),
}));

const inputs = siteInputs(files, read("draft.json") as DraftFile);
const curFile = files.find((f) => f.id === currentEntry.id)!;
const model = compute(curFile.data, inputs.get(curFile.id));
const today = dayKey(new Date().toISOString());

// Historical injury record across all seasons with official NBA reports
const allListings = files.flatMap((f) => {
  const box = inputs.get(f.id)?.players?.box;
  if (!f.nbaReports || !box) return [];
  return listingsOf({
    id: f.id,
    games: f.data.games,
    archive: parseNbaArchive(f.nbaReports, f.id),
    box,
  });
});
const injRec = injuryRecordOf(allListings);
const curArchive = curFile.nbaReports
  ? parseNbaArchive(curFile.nbaReports, curFile.id)
  : null;

const sched = parseSchedule(read(`schedule/${curFile.id}.json`), curFile.id);
const sos = scheduleStrengthOf(model, sched);
const week = weekChange(model, today);
const finding = week ? weekFinding(model, week, model.order) : null;

// Quick 4,000-sim odds snapshot for title & playoff odds leaders
const lastDay = model.series.at(-1)?.day ?? today;
const extra = scheduledFixtures(model.data, sched, model.home);
const proj = simulate(
  setupAt(model, lastDay, DRIFT, { extra }),
  4000,
  daySeed(lastDay),
);
const odds = teamOdds(proj);

const gameUrl = (g: Game) => {
  const { day, matchup } = gameSlug(g);
  return `https://swishrank.com/games/${day}/${matchup}/`;
};

const slate = buildTodaySlate(
  model,
  today,
  inputs.get(curFile.id),
  (gameId) => curArchive?.games[gameId],
  undefined,
  injRec,
  {
    nameOf: (id) => names[id] ?? `Player ${id}`,
    linkOf: () => undefined,
    teamHref: (a) => `/teams/${a.toLowerCase()}/`,
    gameHref: (g) => {
      const { day, matchup } = gameSlug(g);
      return `/games/${day}/${matchup}/`;
    },
    tintOf: () => "#ff6b1a",
  },
);

const arg =
  process.argv.find((a) => a.startsWith("--format="))?.split("=")[1] ?? "all";
const show = (k: string) => arg === "all" || arg === k;

if (show("social")) {
  console.log("=== X / BLUESKY DAILY SLATE THREAD ===\n");
  if (slate.day && slate.games.length) {
    console.log(
      `1/ NBA win chances for ${longDay(slate.day)} (${slate.games.length} games), adjusted for today's injury report${slate.latestReport ? ` (${reportClock(slate.latestReport)})` : ""}:\n`,
    );
    for (const g of slate.games) {
      const [away, home] = g.fixture.lines;
      const fav =
        home.chance >= away.chance
          ? `${g.homeShort} ${pct(home.chance)}`
          : `${g.awayShort} ${pct(away.chance)}`;
      const shift = Math.round(g.lineupsEdge);
      const shiftTxt =
        Math.abs(shift) >= 8
          ? ` [lineups +${Math.abs(shift)} ${shift > 0 ? g.homeShort : g.awayShort}]`
          : "";
      console.log(`• ${g.awayShort} at ${g.homeShort}: ${fav}${shiftTxt}`);
    }
    console.log(
      `\nFull slate (updated every half hour): https://swishrank.com/today/\n`,
    );

    const topInj = slate.injuries.filter((x) => x.winSwingPct >= 2).slice(0, 5);
    if (topInj.length) {
      console.log(
        `2/ Biggest injury swings for ${shortDay(slate.day)} (win chance if he plays vs sits):\n`,
      );
      for (const inj of topInj) {
        const hist = inj.histQuestionable
          ? ` · plays ${pctTenth(share(inj.histQuestionable))} when Q`
          : "";
        console.log(
          `• ${inj.name} (${inj.teamShort}, ${inj.status}): ${inj.winSwingPct.toFixed(1)}% (${pct(inj.winIfIn)} in / ${pct(inj.winIfOut)} out)${hist}`,
        );
      }
      console.log(
        `\nTonight's report and career Questionable rates: https://swishrank.com/injury-report/\n`,
      );
    }
  } else {
    console.log("No upcoming games on the schedule right now.\n");
  }
}

if (show("reddit-nba")) {
  console.log("=== REDDIT r/nba WEEKLY POWER RANKINGS & SOS POST ===\n");
  const label = seasonLabel(curFile.id);
  console.log(
    `Title: [OC] ${label} NBA Elo ratings, title odds and remaining strength of schedule (${shortDay(lastDay)})\n`,
  );
  if (finding) console.log(`${finding}\n`);
  console.log(
    `Here are the top 15 teams in SwishRank's NBA Elo ratings (adjusted for who plays, updated every half hour on game days, track record vs Vegas at https://swishrank.com/record/):\n`,
  );
  console.log(
    `| Rank | Team | Record | Elo | 7d Move | Title Odds | Rem. SOS |`,
  );
  console.log(`|---:|---|---:|---:|---:|---:|---:|`);
  for (const abbr of model.order.slice(0, 15)) {
    const [w, l] = standingsRecord(model, abbr);
    const mv = week ? week.change[abbr] : 0;
    const tOdds = odds[abbr];
    const tSos = sos.byTeam[abbr];
    console.log(
      `| ${model.rank[abbr]} | ${model.data.teams[abbr].name} | ${record(w, l)} | ${rating(model.r[abbr])} | ${signed(mv)} | ${tOdds.title.toFixed(1)}% | #${tSos.rank} |`,
    );
  }
  const risers = week
    ? [...model.abbrs]
        .sort((a, b) => week.change[b] - week.change[a])
        .slice(0, 3)
    : [];
  const fallers = week
    ? [...model.abbrs]
        .sort((a, b) => week.change[a] - week.change[b])
        .slice(0, 3)
    : [];
  console.log("");
  if (risers.length) {
    console.log(
      `**Biggest 7-day risers:** ${risers.map((a) => `${model.data.teams[a].short} (${signed(week!.change[a])})`).join(", ")}`,
    );
    console.log(
      `**Biggest 7-day fallers:** ${fallers.map((a) => `${model.data.teams[a].short} (${signed(week!.change[a])})`).join(", ")}`,
    );
  }
  console.log(
    `**Hardest schedules left:** ${sos.rows
      .slice(0, 3)
      .map((r) => `${model.data.teams[r.abbr].short} (#${r.rank})`)
      .join(", ")}`,
  );
  console.log(
    `**Easiest schedules left:** ${sos.rows
      .slice(-3)
      .reverse()
      .map((r) => `${model.data.teams[r.abbr].short} (#${r.rank})`)
      .join(", ")}`,
  );
  console.log(
    `\nFull ratings, tonight's games, lottery simulator and player comparison: https://swishrank.com/\n`,
  );
}

if (show("reddit-injuries")) {
  console.log(
    "=== REDDIT r/fantasybball & r/nba INJURY REPORT STUDY POST ===\n",
  );
  const qRate = pctTenth(share(injRec.statuses.Questionable));
  const pRate = pctTenth(share(injRec.statuses.Probable));
  const dRate = pctTenth(share(injRec.statuses.Doubtful));
  const oRate = pctTenth(share(injRec.statuses.Out));
  console.log(
    `Title: [OC] Across ${int(injRec.games)} NBA games since ${seasonLabel(injRec.since)}, "Questionable" players played ${qRate} of the time\n`,
  );
  console.log(`Play rates across ${int(injRec.games)} official NBA games:\n`);
  console.log(
    `- **Probable:** ${pRate} (${int(injRec.statuses.Probable.played)} of ${int(injRec.statuses.Probable.listed)})`,
  );
  console.log(
    `- **Questionable:** ${qRate} (${int(injRec.statuses.Questionable.played)} of ${int(injRec.statuses.Questionable.listed)})`,
  );
  console.log(
    `- **Doubtful:** ${dRate} (${int(injRec.statuses.Doubtful.played)} of ${int(injRec.statuses.Doubtful.listed)})`,
  );
  console.log(
    `- **Out:** ${oRate} (${int(injRec.statuses.Out.played)} of ${int(injRec.statuses.Out.listed)})\n`,
  );

  const topQ = injRec.players.slice(0, 10);
  console.log(
    `Most frequently listed Questionable players (min. 20 listings):\n`,
  );
  console.log(`| Player | Listed Q | Played | Play Rate |`);
  console.log(`|---|---:|---:|---:|`);
  for (const p of topQ) {
    console.log(
      `| ${names[p.athlete] ?? `Player ${p.athlete}`} | ${p.questionable.listed} | ${p.questionable.played} | ${pctTenth(share(p.questionable))} |`,
    );
  }
  if (slate.day && slate.injuries.length) {
    console.log(
      `\nBiggest swings on the ${shortDay(slate.day)} injury report:`,
    );
    for (const inj of slate.injuries.slice(0, 6)) {
      console.log(
        `- **${inj.name}** (${inj.teamShort}, ${inj.status}) moves ${inj.gameLabel} by **${inj.winSwingPct.toFixed(1)}%** (${gameUrl(slate.games.find((g) => g.game.id === inj.gameId)!.game)})`,
      );
    }
  }
  console.log(
    `\nSearchable player and team table plus tonight's report: https://swishrank.com/injury-report/\n`,
  );
}
