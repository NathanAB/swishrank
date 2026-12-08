// npm run alerts [-- --min-swing=4 --post]:
// Compares the previous git commit's NBA injury report archive against the current one, detects any
// upcoming game whose win probability shifted by >= min-swing percentage points, and optionally posts
// breaking lineup-swing alerts to X via Composio (COMPOSIO_API_KEY), Bluesky
// (BLUESKY_HANDLE + BLUESKY_APP_PASSWORD), and/or Discord (DISCORD_WEBHOOK_URL) when configured.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import type { DraftFile } from "../src/lib/draft.ts";
import {
  compute,
  dayKey,
  played,
  winProb,
  type Game,
  type SeasonData,
} from "../src/lib/elo.ts";
import { pct } from "../src/lib/format.ts";
import { siteInputs } from "../src/lib/inputs.ts";
import { reportClock } from "../src/lib/matchup.ts";
import { parseNbaArchive, type NbaArchive } from "../src/lib/nba-report.ts";
import { gameSlug } from "../src/lib/routes.ts";
import { postToXViaComposio, redactSecrets } from "./composio.ts";

const minSwing = Number(
  process.argv.find((a) => a.startsWith("--min-swing="))?.split("=")[1] ?? "4",
);
const shouldPost = process.argv.includes("--post");

// Capture secrets once and scrub from process.env before spawning child processes (e.g. git).
const discordUrl = process.env.DISCORD_WEBHOOK_URL ?? "";
const blueskyHandle = process.env.BLUESKY_HANDLE ?? "";
const blueskyPassword = process.env.BLUESKY_APP_PASSWORD ?? "";
const composioKey = process.env.COMPOSIO_API_KEY ?? "";
delete process.env.DISCORD_WEBHOOK_URL;
delete process.env.BLUESKY_HANDLE;
delete process.env.BLUESKY_APP_PASSWORD;
delete process.env.COMPOSIO_API_KEY;

const read = (path: string): unknown => {
  const url = new URL(`../src/data/${path}`, import.meta.url);
  return existsSync(url) ? JSON.parse(readFileSync(url, "utf8")) : undefined;
};

const list = read("seasons.json") as { id: string; end?: string }[];
const cur = list.find((s) => !s.end);
if (!cur) throw new Error("No active season in src/data/seasons.json");
const ids = list.map((s) => s.id).sort();
const names = (read("players.json") as Record<string, string>) ?? {};

const relReport = `src/data/nba-reports/${cur.id}.json`;
let prevRaw: unknown;
try {
  const prevText = execFileSync("git", ["show", `HEAD~1:${relReport}`], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  prevRaw = JSON.parse(prevText);
} catch {
  console.log("No previous injury report commit to diff against.");
  process.exit(0);
}

const curRaw = read(`nba-reports/${cur.id}.json`);
if (!curRaw) {
  console.log("No current NBA injury report file.");
  process.exit(0);
}

const curArchive: NbaArchive = parseNbaArchive(curRaw, cur.id);
const prevArchive: NbaArchive = parseNbaArchive(prevRaw, cur.id);
const curGames = (read(`games/${cur.id}.json`) as SeasonData).games;
const today = dayKey(new Date().toISOString());

const changedIds = new Set<string>();
for (const g of curGames) {
  if (g.final || dayKey(g.t) < today) continue;
  if (
    JSON.stringify(prevArchive.games[g.id] ?? null) !==
    JSON.stringify(curArchive.games[g.id] ?? null)
  ) {
    changedIds.add(g.id);
  }
}

if (changedIds.size === 0) {
  console.log(
    "No upcoming game's NBA injury report changed since the previous commit.",
  );
  process.exit(0);
}

const baseFiles = ids.map((id) => ({
  id,
  data: read(`games/${id}.json`) as SeasonData,
  box: read(`box/${id}.json`),
  preseason: read(`preseason/${id}.json`),
  injuries: read(`injuries/${id}.json`),
  nbaReports: read(`nba-reports/${id}.json`),
}));

const prevFiles = baseFiles.map((f) =>
  f.id === cur.id ? { ...f, nbaReports: prevRaw } : f,
);
const draft = read("draft.json") as DraftFile;

const curModel = compute(
  baseFiles.find((f) => f.id === cur.id)!.data,
  siteInputs(baseFiles, draft).get(cur.id),
);
const prevModel = compute(
  prevFiles.find((f) => f.id === cur.id)!.data,
  siteInputs(prevFiles, draft).get(cur.id),
);

type SwingAlert = {
  game: Game;
  text: string;
  url: string;
  swingPct: number;
};

const alerts: SwingAlert[] = [];

for (const g of curModel.upcoming) {
  if (!changedIds.has(g.id)) continue;
  const gPrev = prevModel.gaps[g.id];
  const gNow = curModel.gaps[g.id];
  if (gPrev === undefined || gNow === undefined) continue;
  const nPlayed = played(curModel.log, g);
  const pPrev = winProb(gPrev, nPlayed);
  const pNow = winProb(gNow, nPlayed);
  const swingPct = Math.round(Math.abs(pNow - pPrev) * 1000) / 10;
  if (swingPct < minSwing) continue;

  const rPrev = prevArchive.games[g.id];
  const rNow = curArchive.games[g.id];
  const changes: string[] = [];
  for (const side of ["away", "home"] as const) {
    const abbr = side === "home" ? g.home : g.away;
    const before = rPrev?.[side] ?? {};
    const after = rNow?.[side] ?? {};
    const allIds = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const id of allIds) {
      if (before[id] !== after[id]) {
        const nm = names[id] ?? `Player ${id}`;
        changes.push(
          `${nm} (${abbr}): ${before[id] ?? "Unlisted"} -> ${after[id] ?? "Cleared"}`,
        );
      }
    }
  }

  const awayShort = curModel.data.teams[g.away].short;
  const homeShort = curModel.data.teams[g.home].short;
  const { day, matchup } = gameSlug(g);
  const url = `https://swishrank.com/games/${day}/${matchup}/`;
  const clock = rNow?.published ? ` (${reportClock(rNow.published)})` : "";
  const dir =
    pNow > pPrev
      ? `${homeShort} ${pct(pPrev)} -> ${pct(pNow)}`
      : `${awayShort} ${pct(1 - pPrev)} -> ${pct(1 - pNow)}`;
  const detail = changes.slice(0, 3).join("; ");
  const text = `NBA injury swing${clock}: ${awayShort} at ${homeShort} moved ${swingPct.toFixed(1)}% (${dir}).${detail ? ` ${detail}.` : ""} ${url}`;
  alerts.push({ game: g, text, url, swingPct });
}

alerts.sort((a, b) => b.swingPct - a.swingPct);

if (alerts.length === 0) {
  console.log(`No upcoming game moved by >= ${minSwing}% win probability.`);
  process.exit(0);
}

for (const a of alerts) console.log(a.text);

if (shouldPost) {
  if (discordUrl) {
    for (const a of alerts.slice(0, 3)) {
      await fetch(discordUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: a.text }),
      });
    }
    console.log(`Posted ${Math.min(3, alerts.length)} alert(s) to Discord.`);
  }

  if (blueskyHandle && blueskyPassword) {
    const sessRes = await fetch(
      "https://bsky.social/xrpc/com.atproto.server.createSession",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: blueskyHandle,
          password: blueskyPassword,
        }),
      },
    );
    if (sessRes.ok) {
      const sess = (await sessRes.json()) as { accessJwt: string; did: string };
      for (const a of alerts.slice(0, 3)) {
        const text = a.text.slice(0, 300);
        const start = text.indexOf(a.url);
        const facets =
          start >= 0
            ? [
                {
                  index: {
                    byteStart: Buffer.byteLength(text.slice(0, start)),
                    byteEnd: Buffer.byteLength(
                      text.slice(0, start + a.url.length),
                    ),
                  },
                  features: [
                    { $type: "app.bsky.richtext.facet#link", uri: a.url },
                  ],
                },
              ]
            : undefined;
        await fetch("https://bsky.social/xrpc/com.atproto.repo.createRecord", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${sess.accessJwt}`,
          },
          body: JSON.stringify({
            repo: sess.did,
            collection: "app.bsky.feed.post",
            record: {
              $type: "app.bsky.feed.post",
              text,
              createdAt: new Date().toISOString(),
              ...(facets ? { facets } : {}),
            },
          }),
        });
      }
      console.log(
        `Posted ${Math.min(3, alerts.length)} alert(s) to Bluesky (@${blueskyHandle}).`,
      );
    }
  }

  if (composioKey) {
    let posted = 0;
    for (const a of alerts.slice(0, 2)) {
      try {
        const res = await postToXViaComposio(composioKey, a.text);
        if (res.ok) posted++;
        console.log(`X alert via Composio: ${res.summary}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(
          `X alert via Composio failed: ${redactSecrets(msg, composioKey)}`,
        );
      }
    }
    if (posted > 0) console.log(`Posted ${posted} alert(s) to X via Composio.`);
  }
}
