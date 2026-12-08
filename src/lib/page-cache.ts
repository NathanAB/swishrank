// Content-addressed HTML page hardlink cache with manifest indexing for deterministic static routes during `astro build`.
// Five independent buckets avoid rebuilding and re-uploading unchanged pages:
//   - finished-games (~14,168 pages)       -> .cache/pages/       (stable across scores, reports, CSS, unrelated edits)
//   - finished-teams (~330 pages)          -> .cache/pages/       (stable across scores, reports, CSS, unrelated edits)
//   - finished-months (~110 pages)         -> .cache/pages/       (stable across scores, reports, CSS, unrelated edits)
//   - current-played-games (~336-1,230)    -> .cache/daily-pages/ (stable across 30-min injury reports & CSS edits)
//   - players (~1,134 pages)               -> .cache/daily-pages/ (stable across 30-min injury reports & CSS edits)
//
// Each bucket stores its files plus a `manifest.json` file list under `<tier>/<bucket>/<key>/`.
// Restoring reads `manifest.json` (zero directory walks) and hardlinks every file into `dist/` (zero bytes copied).
// Activated only by astro.config.mjs when SWISHRANK_CACHE is set.
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { copyFile, link, mkdir } from "node:fs/promises";
import { dirname, join, normalize } from "node:path";
import {
  cacheDir,
  fileContentHash,
  finishedModelFingerprint,
  isCacheReadOnly,
  playedModelFingerprint,
} from "./dev-cache.ts";

export type PageBucket =
  | "finished-games"
  | "finished-teams"
  | "finished-months"
  | "current-played-games"
  | "players";

type BucketTier = "pages" | "daily-pages";

const BUCKET_TIER: Record<PageBucket, BucketTier> = {
  "finished-games": "pages",
  "finished-teams": "pages",
  "finished-months": "pages",
  "current-played-games": "daily-pages",
  players: "daily-pages",
};

/** Buckets whose restored URLs should be passed to `@astrojs/sitemap` (finished-games are excluded by sitemap.ts). */
const SITEMAP_BUCKETS = new Set<PageBucket>([
  "finished-teams",
  "finished-months",
  "current-played-games",
  "players",
]);

type BucketPlan = {
  bucket: PageBucket;
  key: string;
  bucketDir: string;
  keyDir: string;
  hit: boolean;
  /** Exact relative HTML file paths (`.../index.html`) this bucket covers. */
  expectedFiles: string[];
};

type BuildPageCacheState = {
  outDir: string;
  site: string;
  buckets: Map<PageBucket, BucketPlan>;
  usedShareHashes: Set<string>;
};

const SYM = Symbol.for("swishrank.pageCache");
const CONCURRENCY = 128;
const IMPORT_RE = /(?:import|from)\s+["'](\.\.?\/[^"']+)["']/g;

const getGlobalState = (): BuildPageCacheState | undefined =>
  (globalThis as Record<symbol, BuildPageCacheState | undefined>)[SYM];

const setGlobalState = (state: BuildPageCacheState | undefined) => {
  (globalThis as Record<symbol, BuildPageCacheState | undefined>)[SYM] = state;
};

/** Called by astro.config.mjs in `astro:build:start` when SWISHRANK_CACHE is set. */
export function initBuildPageCache(
  outDir: string,
  site = "https://swishrank.com",
): void {
  if (!process.env.SWISHRANK_CACHE) return;
  setGlobalState({
    outDir,
    site: site.replace(/\/$/, ""),
    buckets: new Map(),
    usedShareHashes: new Set(),
  });
}

/** Records a share PNG hash used during the current build so stale PNGs can be pruned after a full build. */
export function recordUsedShareHash(hash: string): void {
  getGlobalState()?.usedShareHashes.add(hash);
}

/** Traces transitive relative source imports from `entry`, skipping `.css` (emitted to stable `_astro/site.css`) and `skip`. */
export function traceTemplateDeps(
  root: string,
  entry: string,
  skip: ReadonlySet<string>,
): string[] {
  const seen = new Set<string>();
  const stack = [normalize(entry)];
  while (stack.length) {
    const rel = stack.pop()!;
    if (seen.has(rel) || skip.has(rel)) continue;
    const abs = join(root, rel);
    if (!existsSync(abs) || !statSync(abs).isFile()) continue;
    seen.add(rel);
    const txt = readFileSync(abs, "utf8");
    IMPORT_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = IMPORT_RE.exec(txt)) !== null) {
      const spec = m[1];
      if (spec.endsWith(".css")) continue;
      const target = normalize(join(dirname(rel), spec));
      if (!seen.has(target) && !skip.has(target)) stack.push(target);
    }
  }
  return [...seen].sort();
}

const BUCKET_TEMPLATE: Record<
  PageBucket,
  { entry: string; skip: ReadonlySet<string> }
> = {
  "finished-games": {
    entry: "src/pages/[...season]/games/[day]/[matchup].astro",
    skip: new Set([
      "src/lib/season.ts",
      "src/lib/season-odds.ts",
      "src/components/MatchupPreview.astro",
    ]),
  },
  "finished-teams": {
    entry: "src/pages/[...season]/teams/[team].astro",
    skip: new Set([
      "src/lib/season.ts",
      "src/lib/season-odds.ts",
      "src/components/Projections.astro",
      "src/components/FixtureList.astro",
    ]),
  },
  "finished-months": {
    entry: "src/pages/[...season]/games/[month].astro",
    skip: new Set(["src/lib/season.ts", "src/lib/season-odds.ts"]),
  },
  "current-played-games": {
    entry: "src/pages/[...season]/games/[day]/[matchup].astro",
    skip: new Set([
      "src/lib/season.ts",
      "src/lib/season-odds.ts",
      "src/components/MatchupPreview.astro",
    ]),
  },
  players: {
    entry: "src/pages/players/[player].astro",
    skip: new Set(["src/lib/season.ts", "src/lib/season-odds.ts"]),
  },
};

const UNRELATED_ASTRO_PREFIXES = [
  "404.astro_",
  "Explain",
  "OddsPage.astro_",
  "RecordPage.astro_",
  "TitleRace.astro_",
  "compare.astro_",
  "index.astro_",
  "injury-report.astro_",
  "lottery.astro_",
  "today.astro_",
];

function relevantAstroAssets(astroDir: string, bucket: PageBucket): string[] {
  return readdirSync(astroDir)
    .filter((name) => {
      if (UNRELATED_ASTRO_PREFIXES.some((p) => name.startsWith(p)))
        return false;
      if (bucket !== "players" && name.startsWith("_player_.astro_"))
        return false;
      if (bucket !== "finished-teams" && name.startsWith("Heatmap.astro_"))
        return false;
      return true;
    })
    .sort();
}

export type BucketKeyInputs = {
  bucket: PageBucket;
  maxFinished: string;
  outDir: string;
  /** Extra deterministic state (team colors, player links, active share keys, top share ids). */
  extra: string;
  root?: string;
};

/**
 * Computes a deterministic content hash for one page bucket covering:
 * - model fingerprint (`finishedModelFingerprint` for finished buckets, `playedModelFingerprint` for daily buckets)
 * - exact transitive source dependencies of the bucket's `.astro` template (excluding `.css`, which uses stable `_astro/site.css`)
 * - relevant built `_astro/` asset filenames (catches any JS chunk or font hash change)
 * - bucket-specific dynamic links/colors/share-scope metadata.
 */
export function computeBucketKey(inputs: BucketKeyInputs): string | null {
  const root = inputs.root ?? process.cwd();
  const astroDir = join(inputs.outDir, "_astro");
  if (!existsSync(astroDir)) return null;

  const { bucket, maxFinished, extra } = inputs;
  const spec = BUCKET_TEMPLATE[bucket];
  const isFinished =
    bucket === "finished-games" ||
    bucket === "finished-teams" ||
    bucket === "finished-months";
  const modelFp = isFinished
    ? finishedModelFingerprint(maxFinished)
    : playedModelFingerprint(maxFinished);

  const hash = createHash("sha256");
  hash.update(`manifest-v2:${bucket}:${modelFp}\n`);

  for (const rel of [
    "src/data/seasons.json",
    "astro.config.mjs",
    "public/favicon.svg",
  ]) {
    const abs = join(root, rel);
    if (existsSync(abs)) hash.update(`${rel}:${fileContentHash(abs)}\n`);
  }

  for (const rel of traceTemplateDeps(root, spec.entry, spec.skip)) {
    hash.update(`${rel}:${fileContentHash(join(root, rel))}\n`);
  }

  const astroAssets = relevantAstroAssets(astroDir, bucket);
  hash.update(`astro:${astroAssets.join(",")}\n`);
  hash.update(`extra:${extra}\n`);
  return hash.digest("hex").slice(0, 20);
}

/**
 * Registers `bucket` for the active build and returns true when its cached manifest exists so
 * `getStaticPaths()` can skip rendering `expectedFiles` and let `finishBuildPageCache()` hardlink-restore them.
 */
export function shouldSkipPageBucket(
  bucket: PageBucket,
  expectedFiles: string[],
  buildKey: () => { maxFinished: string; extra: string } | null,
): boolean {
  const state = getGlobalState();
  if (!state || expectedFiles.length === 0) return false;

  const existing = state.buckets.get(bucket);
  if (existing) return existing.hit;

  const baseDir = cacheDir(BUCKET_TIER[bucket]);
  const keyMeta = baseDir ? buildKey() : null;
  if (!baseDir || !keyMeta) return false;

  const key = computeBucketKey({
    bucket,
    maxFinished: keyMeta.maxFinished,
    extra: keyMeta.extra,
    outDir: state.outDir,
  });
  if (!key) return false;

  const bucketDir = join(baseDir, bucket);
  const keyDir = join(bucketDir, key);
  const hit = existsSync(join(keyDir, "manifest.json"));
  state.buckets.set(bucket, {
    bucket,
    key,
    bucketDir,
    keyDir,
    hit,
    expectedFiles,
  });
  return hit;
}

async function runPool<T>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    async () => {
      while (next < items.length) {
        const item = items[next++];
        await fn(item);
      }
    },
  );
  await Promise.all(workers);
}

async function linkOrCopy(src: string, dst: string): Promise<void> {
  try {
    await link(src, dst);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "EEXIST") return;
    if (code === "EXDEV" || code === "EPERM" || code === "ENOTSUP") {
      await copyFile(src, dst);
      return;
    }
    throw err;
  }
}

/** Hardlinks (falling back to copying across filesystems) `relFiles` from `srcRoot` into `dstRoot`. */
export async function transferFiles(
  srcRoot: string,
  dstRoot: string,
  relFiles: readonly string[],
): Promise<void> {
  const dirs = new Set<string>();
  for (const rel of relFiles) dirs.add(dirname(join(dstRoot, rel)));
  await runPool([...dirs], CONCURRENCY, async (d) => {
    await mkdir(d, { recursive: true });
  });
  await runPool(relFiles, CONCURRENCY, async (rel) => {
    await linkOrCopy(join(srcRoot, rel), join(dstRoot, rel));
  });
}

async function restoreBucket(
  keyDir: string,
  outDir: string,
): Promise<string[]> {
  const files = JSON.parse(
    readFileSync(join(keyDir, "manifest.json"), "utf8"),
  ) as string[];
  await transferFiles(keyDir, outDir, files);
  return files;
}

async function saveBucket(
  outDir: string,
  bucketDir: string,
  keyDir: string,
  expectedFiles: readonly string[],
): Promise<number> {
  if (isCacheReadOnly()) return 0;
  const present = expectedFiles.filter((rel) => existsSync(join(outDir, rel)));
  // Only persist complete buckets so partial scratch builds never poison the cache.
  if (present.length !== expectedFiles.length || present.length === 0) return 0;

  mkdirSync(bucketDir, { recursive: true });
  // Prune stale keys for this bucket so CI cache holds only one snapshot per bucket.
  for (const entry of readdirSync(bucketDir)) {
    const full = join(bucketDir, entry);
    if (full !== keyDir) {
      try {
        rmSync(full, { recursive: true, force: true });
      } catch {
        // Non-fatal.
      }
    }
  }

  await transferFiles(outDir, keyDir, present);
  const manifestPath = join(keyDir, "manifest.json");
  const tmp = `${manifestPath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(present));
  renameSync(tmp, manifestPath);
  return present.length;
}

function pruneStaleSharePngs(used: ReadonlySet<string>): number {
  if (isCacheReadOnly() || used.size < 300) return 0;
  const dir = cacheDir("share");
  if (!dir || !existsSync(dir)) return 0;
  let removed = 0;
  for (const entry of readdirSync(dir)) {
    if (entry.endsWith(".png")) {
      const hash = entry.slice(0, -4);
      if (used.has(hash)) continue;
    }
    try {
      rmSync(join(dir, entry), { recursive: true, force: true });
      removed++;
    } catch {
      // Non-fatal.
    }
  }
  return removed;
}

export type FinishPageCacheResult = {
  restored: number;
  saved: number;
  restoredUrls: string[];
  prunedShares: number;
  ms: number;
  details: string[];
};

/**
 * Called by astro.config.mjs in `astro:build:done` BEFORE `@astrojs/sitemap` runs:
 * - Hardlink-restores all hit buckets into `dist/` (zero bytes copied) and collects sitemap-eligible URLs.
 * - Hardlink-saves all missed buckets with `manifest.json` and prunes older keys.
 * - Prunes unused share PNGs from `.cache/share/` after full builds.
 */
export async function finishBuildPageCache(): Promise<FinishPageCacheResult> {
  const state = getGlobalState();
  setGlobalState(undefined);
  if (!state)
    return {
      restored: 0,
      saved: 0,
      restoredUrls: [],
      prunedShares: 0,
      ms: 0,
      details: [],
    };

  const t0 = performance.now();
  let restored = 0;
  let saved = 0;
  const restoredUrls: string[] = [];
  const details: string[] = [];

  for (const plan of state.buckets.values()) {
    if (plan.hit) {
      const files = await restoreBucket(plan.keyDir, state.outDir);
      restored += files.length;
      details.push(`restored ${files.length} ${plan.bucket}`);
      if (SITEMAP_BUCKETS.has(plan.bucket)) {
        for (const rel of files) {
          const clean = rel.replace(/\\/g, "/").replace(/index\.html$/, "");
          restoredUrls.push(`${state.site}/${clean}`);
        }
      }
    } else {
      const count = await saveBucket(
        state.outDir,
        plan.bucketDir,
        plan.keyDir,
        plan.expectedFiles,
      );
      if (count > 0) {
        saved += count;
        details.push(`cached ${count} ${plan.bucket}`);
      }
    }
  }

  const prunedShares = pruneStaleSharePngs(state.usedShareHashes);
  return {
    restored,
    saved,
    restoredUrls,
    prunedShares,
    ms: performance.now() - t0,
    details,
  };
}
