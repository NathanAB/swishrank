// Valid RSS 2.0 feed rebuilt daily (and on injury-report updates) with today's NBA slate,
// weekly rating movers, title odds leaders, and top NBA player rankings.
import type { APIRoute } from "astro";
import { weekChange, weekFinding } from "../lib/facts.ts";
import { longDay, pct, rating } from "../lib/format.ts";
import { oddsPct } from "../lib/race.ts";
import {
  BUILT_AT,
  currentSeason,
  playerDirectory,
  scheduleStrength,
  TODAY,
} from "../lib/season.ts";
import { currentOdds, todaySlate } from "../lib/season-odds.ts";

const esc = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

export const GET: APIRoute = ({ site }) => {
  const base = (site?.href ?? "https://swishrank.com/").replace(/\/$/, "");
  const season = currentSeason();
  const m = season.model;
  const slate = todaySlate();
  const odds = currentOdds();
  const dir = playerDirectory();
  const sos = scheduleStrength();
  const week = weekChange(m, TODAY);
  const finding = week ? weekFinding(m, week, m.order) : null;
  const pubDate = BUILT_AT.toUTCString();

  type Item = {
    title: string;
    link: string;
    guid: string;
    description: string;
  };
  const items: Item[] = [];

  if (slate.day && slate.games.length > 0) {
    const summary = slate.games
      .map(
        (g) =>
          `${g.awayShort} (${pct(g.fixture.lines[0].chance)}) at ${g.homeShort} (${pct(g.fixture.lines[1].chance)})`,
      )
      .join(" · ");
    const topInj = slate.injuries[0];
    const injLine = topInj
      ? ` Biggest injury swing: ${topInj.name} (${topInj.teamShort}, ${topInj.status}) moves ${topInj.gameLabel} by ${topInj.winSwingPct.toFixed(1)}%.`
      : "";
    items.push({
      title: `NBA win chances for ${longDay(slate.day)} (${slate.games.length} games)`,
      link: `${base}/today/`,
      guid: `${base}/today/#${slate.day}`,
      description: `${summary}.${injLine}`,
    });
  }

  const top3Teams = m.order
    .slice(0, 3)
    .map((a, i) => `#${i + 1} ${m.data.teams[a].short} (${rating(m.r[a])})`)
    .join(", ");
  items.push({
    title: `${season.label} NBA power rankings · ${TODAY}`,
    link: `${base}/`,
    guid: `${base}/#ratings-${TODAY}`,
    description: `${finding ? `${finding} ` : ""}Top 3: ${top3Teams}.`,
  });

  if (odds) {
    const titleTop = [...m.abbrs]
      .sort((a, b) => odds.teams[b].title - odds.teams[a].title)
      .slice(0, 5)
      .map((a) => `${m.data.teams[a].short} ${oddsPct(odds.teams[a].title)}`)
      .join(", ");
    items.push({
      title: `${season.label} NBA playoff and championship odds · ${TODAY}`,
      link: `${base}/odds/`,
      guid: `${base}/odds/#${TODAY}`,
      description: `Championship favorites across 20,000 simulated seasons: ${titleTop}.`,
    });
  }

  if (dir.length >= 5) {
    const topPlayers = dir
      .slice(0, 5)
      .map(
        (p) => `#${p.rank} ${p.name} (${p.teamShort}, ${Math.round(p.total)})`,
      )
      .join(", ");
    items.push({
      title: `NBA player ratings · ${TODAY}`,
      link: `${base}/players/`,
      guid: `${base}/players/#${TODAY}`,
      description: `Top 5 NBA players by rating: ${topPlayers}.`,
    });
  }

  if (sos.rows.length >= 2) {
    const hard = sos.rows[0];
    const easy = sos.rows.at(-1)!;
    items.push({
      title: `${season.label} NBA strength of schedule · ${TODAY}`,
      link: `${base}/schedule/`,
      guid: `${base}/schedule/#${TODAY}`,
      description: `Hardest schedule left: ${m.data.teams[hard.abbr].name} (${hard.remainingDifficulty ? rating(hard.remainingDifficulty) : ""}). Easiest left: ${m.data.teams[easy.abbr].name} (${easy.remainingDifficulty ? rating(easy.remainingDifficulty) : ""}).`,
    });
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>SwishRank · NBA ratings, predictions and odds</title>
    <link>${base}/</link>
    <atom:link href="${base}/rss.xml" rel="self" type="application/rss+xml" />
    <description>NBA power rankings adjusted for who plays, daily win chances, injury-report swings, playoff odds and player ratings.</description>
    <language>en-us</language>
    <lastBuildDate>${pubDate}</lastBuildDate>
${items
  .map(
    (it) => `    <item>
      <title>${esc(it.title)}</title>
      <link>${esc(it.link)}</link>
      <guid isPermaLink="false">${esc(it.guid)}</guid>
      <pubDate>${pubDate}</pubDate>
      <description>${esc(it.description)}</description>
    </item>`,
  )
  .join("\n")}
  </channel>
</rss>
`;
  return new Response(xml, {
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
    },
  });
};
