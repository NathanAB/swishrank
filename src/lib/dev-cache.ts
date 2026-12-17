// Permanent content-addressed disk + globalThis cache for heavy model computations in local dev
// and CI builds (whenever SWISHRANK_CACHE is set). Keys hash file contents (SHA-256), never mtimeMs,
// so fresh GitHub Actions checkouts always hit restored caches and finished seasons stay cached
// across daily score updates and half-hourly injury reports.
// Inactive during `node --test` unless SWISHRANK_CACHE is set so unit tests always run fresh math.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deserialize, serialize } from "node:v8";

/** Core src/lib modules that affect modelInputs(), compute(), or finished-season ratings. */
const CORE_MODEL_LIB = new Set([
  "box-weights.ts", "draft.ts", "elo.ts", "home.ts", "injuries.ts", "inputs.ts",
  "nba-report.ts", "on-court.ts", "players.ts", "preseason.ts", "report-lineup.ts",
  "rookies.ts", "roster-lineups.ts", "site.ts", "stints.ts", "teams.ts", "v4.ts", "v7.ts", "v8.ts",
]);

/** Core model modules plus the timeline-walk modules that affect player-timeline-finished-prefix. */
const TIMELINE_MODEL_LIB = new Set([
  ...CORE_MODEL_LIB,
  "player-chart.ts", "player-timeline.ts", "player-total.ts",
]);

/** Additional src/lib modules that affect full-model caches (timelines, odds, schedules, track record). */
const EXTENDED_MODEL_LIB = new Set([
  ...TIMELINE_MODEL_LIB,
  "injury-record.ts", "ledger.ts", "names.ts", "odds.ts", "project.ts", "record.ts",
  "returns.ts", "schedule.ts", "season-odds.ts", "season.ts", "sos.ts",
]);

/** Root cache directory, or null when caching is disabled (e.g. unit tests without SWISHRANK_CACHE). */
export function cacheDir(subdir = "v8"): string | null {
  if (process.env.SWISHRANK_CACHE) return join(process.env.SWISHRANK_CACHE, subdir);
  if (process.env.SWISHRANK_CACHE_READONLY) return join(process.env.SWISHRANK_CACHE_READONLY, subdir);
  const isDev = Boolean((import.meta as { env?: { DEV?: boolean } }).env?.DEV);
  return isDev ? join(process.cwd(), ".cache", subdir === "v8" ? "dev" : subdir) : null;
}

/** True when cache reads are enabled via SWISHRANK_CACHE_READONLY without write permission. */
export const isCacheReadOnly = (): boolean => Boolean(!process.env.SWISHRANK_CACHE && process.env.SWISHRANK_CACHE_READONLY);

type FileMemo = { size: number; mtimeMs: number; sha: string };
type JsonMemo = { size: number; mtimeMs: number; value: unknown };
type GlobalMemo = {
  fp?: { value: string; at: number };
  playedFp: Map<string, { value: string; at: number }>;
  finishedFp: Map<string, { value: string; at: number }>;
  finishedTimelineFp: Map<string, { value: string; at: number }>;
  files: Map<string, FileMemo>;
  json: Map<string, JsonMemo>;
  mem: Map<string, { key: string; value: unknown }>;
};

const globalMemo = (): GlobalMemo => {
  const g = globalThis as { __swishrankMemo?: GlobalMemo };
  if (!g.__swishrankMemo) g.__swishrankMemo = { playedFp: new Map(), finishedFp: new Map(), finishedTimelineFp: new Map(), files: new Map(), json: new Map(), mem: new Map() };
  g.__swishrankMemo.playedFp ??= new Map();
  g.__swishrankMemo.finishedFp ??= new Map();
  g.__swishrankMemo.finishedTimelineFp ??= new Map();
  g.__swishrankMemo.files ??= new Map();
  g.__swishrankMemo.json ??= new Map();
  return g.__swishrankMemo;
};

/**
 * Reads and parses a JSON file relative to the repo root, memoized in-process by `(size, mtimeMs)`
 * so dev reloads pick up edits while builds and tests parse each file at most once without Vite glob overhead.
 */
export function readRepoJson(relPath: string): unknown {
  const fullPath = join(process.cwd(), relPath);
  if (!existsSync(fullPath)) return undefined;
  const st = statSync(fullPath);
  const mtimeMs = Math.trunc(st.mtimeMs);
  const cache = globalMemo().json;
  const hit = cache.get(fullPath);
  if (hit && hit.size === st.size && hit.mtimeMs === mtimeMs) return hit.value;
  const value = JSON.parse(readFileSync(fullPath, "utf8")) as unknown;
  cache.set(fullPath, { size: st.size, mtimeMs, value });
  return value;
}

/** Content SHA-256 of one file, memoized in-process by (size, mtimeMs) so repeated checks cost <1ms without putting mtime in any cache key. */
export function fileContentHash(fullPath: string): string {
  const st = statSync(fullPath);
  const mtimeMs = Math.trunc(st.mtimeMs);
  const files = globalMemo().files;
  const hit = files.get(fullPath);
  if (hit && hit.size === st.size && hit.mtimeMs === mtimeMs) return hit.sha;
  const sha = createHash("sha256").update(readFileSync(fullPath)).digest("hex");
  files.set(fullPath, { size: st.size, mtimeMs, sha });
  return sha;
}

function walkContent(
  dir: string,
  root: string,
  hash: ReturnType<typeof createHash>,
  filter?: (name: string, fullPath: string) => boolean,
) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkContent(full, root, hash, filter);
    } else if (!filter || filter(entry.name, full)) {
      hash.update(`${full.slice(root.length)}:${fileContentHash(full)}\n`);
    }
  }
}

/** Content-addressed fingerprint of all model data and math source files; cached 2s in-process. */
export function modelFingerprint(): string {
  const memo = globalMemo();
  const now = Date.now();
  if (memo.fp && now - memo.fp.at < 2_000) return memo.fp.value;

  const root = process.cwd();
  const hash = createHash("sha256");
  hash.update("v2-content\n");
  walkContent(join(root, "src", "data"), root, hash);
  walkContent(join(root, "scripts", "stints"), root, hash);
  walkContent(join(root, "scripts", "vegas"), root, hash);
  walkContent(join(root, "src", "lib"), root, hash, (n) => EXTENDED_MODEL_LIB.has(n));

  const value = hash.digest("hex").slice(0, 24);
  memo.fp = { value, at: now };
  return value;
}

/**
 * Content-addressed fingerprint of all model data and math files EXCLUDING upcoming games' NBA injury
 * reports (for seasons after `maxFinishedId`). Remains 100% stable across 30-minute NBA injury-report
 * commits, which only attach reports to non-final games, while immediately invalidating whenever a new
 * game becomes final (daily score refresh), box scores/stints/ESPN injuries update, or model math changes.
 */
export function playedModelFingerprint(maxFinishedId = ""): string {
  const memo = globalMemo();
  const now = Date.now();
  const hit = memo.playedFp.get(maxFinishedId);
  if (hit && now - hit.at < 2_000) return hit.value;

  const root = process.cwd();
  const hash = createHash("sha256");
  hash.update(`v2-played:${maxFinishedId}\n`);
  const nbaDir = join(root, "src", "data", "nba-reports");
  walkContent(join(root, "src", "data"), root, hash, (name, full) => {
    if (!full.startsWith(nbaDir)) return true;
    const m = /^(\d{4}-\d{2})\.json$/.exec(name);
    return m === null || (maxFinishedId !== "" && m[1] <= maxFinishedId);
  });
  // For the season(s) in progress, hash only nba-reports entries whose games are already final.
  if (existsSync(nbaDir)) {
    for (const entry of readdirSync(nbaDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const m = /^(\d{4}-\d{2})\.json$/.exec(entry.name);
      if (!m || (maxFinishedId !== "" && m[1] <= maxFinishedId)) continue;
      const seasonId = m[1];
      const gamesPath = join(root, "src", "data", "games", `${seasonId}.json`);
      const nbaPath = join(nbaDir, entry.name);
      if (!existsSync(gamesPath)) {
        hash.update(`${nbaPath.slice(root.length)}:${fileContentHash(nbaPath)}\n`);
        continue;
      }
      const gamesRaw = JSON.parse(readFileSync(gamesPath, "utf8")) as { games?: { id: string; final: boolean }[] };
      const finalIds = new Set((gamesRaw.games ?? []).filter((g) => g.final).map((g) => g.id));
      const nbaRaw = JSON.parse(readFileSync(nbaPath, "utf8")) as { games?: Record<string, unknown> };
      const finalReports: [string, unknown][] = [];
      for (const id of Object.keys(nbaRaw.games ?? {}).sort()) {
        if (finalIds.has(id)) finalReports.push([id, nbaRaw.games![id]]);
      }
      hash.update(`nba-final:${seasonId}:${JSON.stringify(finalReports)}\n`);
    }
  }
  walkContent(join(root, "scripts", "stints"), root, hash);
  walkContent(join(root, "scripts", "vegas"), root, hash);
  walkContent(join(root, "src", "lib"), root, hash, (n) => EXTENDED_MODEL_LIB.has(n));

  const value = hash.digest("hex").slice(0, 24);
  memo.playedFp.set(maxFinishedId, { value, at: now });
  return value;
}

function finishedFingerprint(
  prefix: string,
  maxFinishedId: string,
  libFiles: ReadonlySet<string>,
  memoMap: Map<string, { value: string; at: number }>,
  root: string,
): string {
  const cacheKey = `${root}\0${maxFinishedId}`;
  const now = Date.now();
  const hit = memoMap.get(cacheKey);
  if (hit && now - hit.at < 2_000) return hit.value;

  const hash = createHash("sha256");
  hash.update(`${prefix}:${maxFinishedId}\n`);
  const seasonFilter = (name: string) => {
    const m = /^(\d{4}-\d{2})\.json$/.exec(name);
    return m !== null && m[1] <= maxFinishedId;
  };
  for (const sub of ["games", "box", "preseason", "injuries", "nba-reports"]) {
    walkContent(join(root, "src", "data", sub), root, hash, seasonFilter);
  }
  walkContent(join(root, "scripts", "stints"), root, hash, seasonFilter);
  for (const fixed of [join(root, "src", "data", "seasons.json"), join(root, "src", "data", "draft.json")]) {
    if (existsSync(fixed)) hash.update(`${fixed.slice(root.length)}:${fileContentHash(fixed)}\n`);
  }
  walkContent(join(root, "src", "lib"), root, hash, (n) => libFiles.has(n));

  const value = hash.digest("hex").slice(0, 24);
  memoMap.set(cacheKey, { value, at: now });
  return value;
}

/**
 * Content-addressed fingerprint of ONLY finished seasons (up to `maxFinishedId`) and core model math files.
 * Remains completely stable across daily score updates, half-hourly injury reports, and UI/odds edits.
 */
export function finishedModelFingerprint(maxFinishedId: string, root = process.cwd()): string {
  return finishedFingerprint("v2-finished", maxFinishedId, CORE_MODEL_LIB, globalMemo().finishedFp, root);
}

/**
 * Content-addressed fingerprint of finished seasons (up to `maxFinishedId`), core model math files, and the
 * player-timeline modules (`player-timeline.ts`, `player-total.ts`, `player-chart.ts`) that build
 * `player-timeline-finished-prefix`.
 */
export function finishedTimelineFingerprint(maxFinishedId: string, root = process.cwd()): string {
  return finishedFingerprint("v2-finished-timeline", maxFinishedId, TIMELINE_MODEL_LIB, globalMemo().finishedTimelineFp, root);
}

/** Content-addressed cache lookup by an explicit key (in-memory first, then disk `<cacheDir>/<name>.v8`). */
export function cachedByKey<T>(name: string, key: string, compute: () => T): T {
  const dir = cacheDir("v8");
  if (!dir) return compute();

  const memo = globalMemo();
  const hit = memo.mem.get(name);
  if (hit && hit.key === key) return hit.value as T;

  const file = join(dir, `${name}.v8`);
  if (existsSync(file)) {
    try {
      const parsed = deserialize(readFileSync(file)) as { key: string; value: T };
      if (parsed && parsed.key === key) {
        memo.mem.set(name, parsed);
        return parsed.value;
      }
    } catch {
      // Corrupt or older format: fall through and recompute.
    }
  }

  const value = compute();
  const record = { key, value };
  memo.mem.set(name, record);
  if (!isCacheReadOnly()) {
    try {
      mkdirSync(dir, { recursive: true });
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      writeFileSync(tmp, serialize(record));
      renameSync(tmp, file);
    } catch {
      // Non-fatal if cache dir is read-only.
    }
  }
  return value;
}

/**
 * Return a cached value for `name` keyed by `modelFingerprint()` (plus optional `extraKey`),
 * computing and saving it atomically on a cache miss or when inputs change.
 * Outside dev / SWISHRANK_CACHE, executes `compute()` directly with zero caching side effects.
 */
export function cached<T>(name: string, compute: () => T, extraKey = ""): T {
  const dir = cacheDir("v8");
  if (!dir) return compute();
  const key = extraKey ? `${modelFingerprint()}:${extraKey}` : modelFingerprint();
  return cachedByKey(name, key, compute);
}

/**
 * Like `cached()`, but keyed by `playedModelFingerprint(maxFinishedId)` so 30-minute NBA injury-report
 * updates to upcoming games stay a 100% cache hit.
 */
export function cachedPlayed<T>(name: string, maxFinishedId: string | undefined, compute: () => T, extraKey = ""): T {
  const dir = cacheDir("v8");
  if (!dir) return compute();
  const fp = playedModelFingerprint(maxFinishedId ?? "");
  const key = extraKey ? `${fp}:${extraKey}` : fp;
  return cachedByKey(name, key, compute);
}

/** Clears in-process memoization (used by tests to exercise cold disk hits). */
export function resetCacheMemo(): void {
  const memo = globalMemo();
  memo.fp = undefined;
  memo.playedFp.clear();
  memo.finishedFp.clear();
  memo.finishedTimelineFp.clear();
  memo.files.clear();
  memo.mem.clear();
}
