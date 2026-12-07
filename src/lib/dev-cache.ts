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
  "rookies.ts", "roster-lineups.ts", "site.ts", "stints.ts", "v4.ts", "v5.ts", "v6.ts", "v7.ts",
]);

/** Additional src/lib modules that affect full-model caches (timelines, odds, schedules, track record). */
const EXTENDED_MODEL_LIB = new Set([
  ...CORE_MODEL_LIB,
  "injury-record.ts", "ledger.ts", "names.ts", "odds.ts", "player-chart.ts", "player-timeline.ts",
  "player-total.ts", "project.ts", "record.ts", "returns.ts", "schedule.ts", "season-odds.ts",
  "season.ts", "sos.ts", "teams.ts",
]);

/** Root cache directory, or null when caching is disabled (e.g. unit tests without SWISHRANK_CACHE). */
export function cacheDir(subdir = "v8"): string | null {
  if (process.env.SWISHRANK_CACHE) return join(process.env.SWISHRANK_CACHE, subdir);
  const isDev = Boolean((import.meta as { env?: { DEV?: boolean } }).env?.DEV);
  return isDev ? join(process.cwd(), ".cache", subdir === "v8" ? "dev" : subdir) : null;
}

type FileMemo = { size: number; mtimeMs: number; sha: string };
type GlobalMemo = {
  fp?: { value: string; at: number };
  finishedFp: Map<string, { value: string; at: number }>;
  files: Map<string, FileMemo>;
  mem: Map<string, { key: string; value: unknown }>;
};

const globalMemo = (): GlobalMemo => {
  const g = globalThis as { __swishrankMemo?: GlobalMemo };
  if (!g.__swishrankMemo) g.__swishrankMemo = { finishedFp: new Map(), files: new Map(), mem: new Map() };
  g.__swishrankMemo.finishedFp ??= new Map();
  g.__swishrankMemo.files ??= new Map();
  return g.__swishrankMemo;
};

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
 * Content-addressed fingerprint of ONLY finished seasons (up to `maxFinishedId`) and core model math files.
 * Remains completely stable across daily score updates, half-hourly injury reports, and UI/odds edits.
 */
export function finishedModelFingerprint(maxFinishedId: string): string {
  const memo = globalMemo();
  const now = Date.now();
  const hit = memo.finishedFp.get(maxFinishedId);
  if (hit && now - hit.at < 2_000) return hit.value;

  const root = process.cwd();
  const hash = createHash("sha256");
  hash.update(`v2-finished:${maxFinishedId}\n`);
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
  walkContent(join(root, "src", "lib"), root, hash, (n) => CORE_MODEL_LIB.has(n));

  const value = hash.digest("hex").slice(0, 24);
  memo.finishedFp.set(maxFinishedId, { value, at: now });
  return value;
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
  try {
    mkdirSync(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, serialize(record));
    renameSync(tmp, file);
  } catch {
    // Non-fatal if cache dir is read-only.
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

/** Clears in-process memoization (used by tests to exercise cold disk hits). */
export function resetCacheMemo(): void {
  const memo = globalMemo();
  memo.fp = undefined;
  memo.finishedFp.clear();
  memo.files.clear();
  memo.mem.clear();
}
