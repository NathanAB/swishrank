// Cloudflare KV helper for SwishRank's live 30-minute injury & slate snapshots.
// Keeps half-hourly NBA injury report updates off git/static rebuilds while preserving the daily pre-tip archive.
//
// Usage:
//   node scripts/cf-kv.ts ensure                 # Find or create the "swishrank-live-slate" KV namespace and print its ID
//   node scripts/cf-kv.ts publish                # Compute today's live slate + archive from disk and write both to KV
//   node scripts/cf-kv.ts sync-today <file>      # Push a freshly built today.json to KV unless KV already holds a fresher snapshot
//   node scripts/cf-kv.ts pull-archive           # Merge KV's pre-tip archive into src/data/nba-reports/<season>.json before daily commit
//   node scripts/cf-kv.ts patch-wrangler <file>  # Write a temporary wrangler config with LIVE_SLATE KV bound for CI deploy
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseNbaArchive, type NbaArchive } from "../src/lib/nba-report.ts";
import { currentSeason } from "../src/lib/season.ts";
import { todaySlate } from "../src/lib/season-odds.ts";
import { buildTodayPayload } from "../src/lib/today-payload.ts";
import { isKvFresherOrEqual, parseTodayMeta } from "../worker/index.ts";

const NAMESPACE_TITLE = "swishrank-live-slate";
const ACCOUNT_ID = "f8a103773e6ba1a5a81e5a40b3e107a7";
const API_BASE = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/storage/kv/namespaces`;

function token(): string {
  const t = process.env.CLOUDFLARE_API_TOKEN;
  if (!t) throw new Error("CLOUDFLARE_API_TOKEN is required");
  return t;
}

async function cfJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json", ...init.headers },
  });
  const body = (await res.json()) as { success?: boolean; result?: T; errors?: { message: string }[] };
  if (!res.ok || !body.success) {
    throw new Error(`Cloudflare KV API ${res.status}: ${body.errors?.map((e) => e.message).join("; ") ?? res.statusText}`);
  }
  return body.result as T;
}

async function ensureNamespaceId(): Promise<string> {
  const list = await cfJson<{ id: string; title: string }[]>(`${API_BASE}?per_page=100`);
  const existing = list.find((n) => n.title === NAMESPACE_TITLE);
  if (existing) return existing.id;
  const created = await cfJson<{ id: string }>(API_BASE, {
    method: "POST",
    body: JSON.stringify({ title: NAMESPACE_TITLE }),
  });
  return created.id;
}

async function kvPut(nsId: string, key: string, value: string): Promise<void> {
  const res = await fetch(`${API_BASE}/${nsId}/values/${encodeURIComponent(key)}`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" },
    body: value,
  });
  if (!res.ok) throw new Error(`KV PUT ${key} failed (${res.status}): ${await res.text()}`);
}

async function kvGet(nsId: string, key: string): Promise<string | null> {
  const res = await fetch(`${API_BASE}/${nsId}/values/${encodeURIComponent(key)}`, {
    headers: { Authorization: `Bearer ${token()}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`KV GET ${key} failed (${res.status}): ${await res.text()}`);
  return res.text();
}

const [cmd, arg] = process.argv.slice(2);

if (cmd === "ensure") {
  console.log(await ensureNamespaceId());
} else if (cmd === "publish") {
  const nsId = await ensureNamespaceId();
  const season = currentSeason();
  const slate = todaySlate();
  const payload = buildTodayPayload(season, slate, new Date().toISOString());
  await kvPut(nsId, "today", JSON.stringify(payload));
  const archivePath = `src/data/nba-reports/${season.id}.json`;
  if (existsSync(archivePath)) {
    await kvPut(nsId, `archive:${season.id}`, readFileSync(archivePath, "utf8"));
  }
  console.log(`Published live slate (${payload.games.length} games, ${payload.injuries.length} injuries) + archive:${season.id} to KV ${nsId}`);
} else if (cmd === "sync-today" && arg) {
  const localRaw = readFileSync(arg, "utf8");
  const localMeta = parseTodayMeta(localRaw);
  if (!localMeta) throw new Error(`Invalid today payload JSON in ${arg}`);
  const nsId = await ensureNamespaceId();
  const remoteRaw = await kvGet(nsId, "today");
  const remoteMeta = remoteRaw ? parseTodayMeta(remoteRaw) : null;
  if (remoteMeta && isKvFresherOrEqual(remoteMeta, localMeta)) {
    console.log(
      `Keeping fresher KV slate (day=${remoteMeta.day ?? "none"}, report=${remoteMeta.latestInjuryReportET ?? "none"})`,
    );
  } else {
    await kvPut(nsId, "today", localRaw);
    console.log(`Synced ${arg} (day=${localMeta.day ?? "none"}) to KV ${nsId}`);
  }
} else if (cmd === "pull-archive") {
  const nsId = await ensureNamespaceId();
  const seasons = JSON.parse(readFileSync("src/data/seasons.json", "utf8")) as { id: string; end?: string }[];
  for (const s of seasons.filter((x) => !x.end)) {
    const raw = await kvGet(nsId, `archive:${s.id}`);
    if (!raw) continue;
    const remote = parseNbaArchive(JSON.parse(raw), s.id);
    const localPath = `src/data/nba-reports/${s.id}.json`;
    let merged: NbaArchive = { season: s.id, games: {} };
    if (existsSync(localPath)) {
      merged = parseNbaArchive(JSON.parse(readFileSync(localPath, "utf8")), s.id);
    }
    let added = 0;
    for (const [gameId, rep] of Object.entries(remote.games)) {
      const cur = merged.games[gameId];
      if (!cur || (rep.published && (!cur.published || rep.published > cur.published))) {
        merged.games[gameId] = rep;
        added++;
      }
    }
    if (added > 0) {
      mkdirSync(dirname(localPath), { recursive: true });
      writeFileSync(localPath, JSON.stringify(merged) + "\n");
      console.log(`Merged ${added} pre-tip game reports from KV into ${localPath}`);
    }
  }
} else if (cmd === "patch-wrangler" && arg) {
  const nsId = await ensureNamespaceId();
  const raw = readFileSync("wrangler.jsonc", "utf8").replace(/^\s*\/\/.*$/gm, "");
  const cfg = JSON.parse(raw) as Record<string, unknown>;
  cfg.kv_namespaces = [{ binding: "LIVE_SLATE", id: nsId }];
  writeFileSync(arg, JSON.stringify(cfg, null, 2) + "\n");
  console.log(`Wrote ${arg} with LIVE_SLATE=${nsId}`);
} else {
  console.error("Usage: node scripts/cf-kv.ts <ensure|publish|sync-today <file>|pull-archive|patch-wrangler <out>>");
  process.exit(1);
}
