// Content-addressed HTML page cache for finished seasons' game and team pages during `astro build`.
// Finished seasons (2015-16 through MAX_FINISHED) account for ~14,500 of the ~16,270 static HTML pages
// and are 100% deterministic across daily score refreshes and NBA injury-report deploys.
//
// Activated only by the Astro integration in astro.config.mjs when SWISHRANK_CACHE is set. Dev servers
// and tests never call initBuildPageCache(), so this module is completely inert outside `astro build`.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { copyFile, link, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { cacheDir, fileContentHash, finishedModelFingerprint } from "./dev-cache.ts";

export type CachedPageKind = "games" | "teams";

type BuildPageCacheState = {
  outDir: string;
  key: string | null;
  hit: boolean;
  finishedSeasons: string[];
  kinds: Set<CachedPageKind>;
};

const SYM = Symbol.for("swishrank.pageCache");
const DATE_DIR = /^\d{4}-\d{2}-\d{2}$/;
const CONCURRENCY = 64;

const getGlobalState = (): BuildPageCacheState | undefined =>
  (globalThis as Record<symbol, BuildPageCacheState | undefined>)[SYM];

const setGlobalState = (state: BuildPageCacheState | undefined) => {
  (globalThis as Record<symbol, BuildPageCacheState | undefined>)[SYM] = state;
};

/** Called by astro.config.mjs in `astro:build:start` when SWISHRANK_CACHE is set. */
export function initBuildPageCache(outDir: string): void {
  if (!process.env.SWISHRANK_CACHE) return;
  setGlobalState({ outDir, key: null, hit: false, finishedSeasons: [], kinds: new Set() });
}

function walkNonTestFiles(root: string, relDir: string, out: string[]): void {
  const abs = join(root, relDir);
  if (!existsSync(abs)) return;
  const entries = readdirSync(abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const e of entries) {
    const rel = join(relDir, e.name);
    if (e.isDirectory()) walkNonTestFiles(root, rel, out);
    else if (!e.name.endsWith(".test.ts")) out.push(rel);
  }
}

export type PageCacheKeyInputs = {
  maxFinished: string;
  outDir: string;
  /** Current season's franchise colors, which coloursOf() applies to past seasons. */
  teamColors: Record<string, { color: string; alternateColor: string }>;
  /** Sorted [athleteId, url] pairs for athletes who appeared in finished seasons and have a player page. */
  finishedPlayerLinks: readonly [number, string][];
  root?: string;
};

/**
 * Deterministic fingerprint covering every input that can change a finished-season game or team page:
 * finished-season model data/code, templates/components/design-system/scripts/lib, built `_astro/` asset
 * filenames (catches any Vite CSS/JS/font hash change), franchise colors, and finished-season player links.
 */
export function computeFinishedPagesKey(inputs: PageCacheKeyInputs): string | null {
  const root = inputs.root ?? process.cwd();
  const astroDir = join(inputs.outDir, "_astro");
  if (!existsSync(astroDir)) return null;

  const hash = createHash("sha256");
  hash.update(`pages-v1:${finishedModelFingerprint(inputs.maxFinished)}\n`);

  for (const rel of ["src/data/seasons.json", "astro.config.mjs", "public/favicon.svg"]) {
    const abs = join(root, rel);
    if (existsSync(abs)) hash.update(`${rel}:${fileContentHash(abs)}\n`);
  }

  const sourceFiles: string[] = [];
  for (const dir of [
    "src/design-system",
    "src/layouts",
    "src/components",
    "src/scripts",
    "src/lib",
    "src/pages/[...season]",
  ]) {
    walkNonTestFiles(root, dir, sourceFiles);
  }
  for (const rel of sourceFiles) {
    hash.update(`${rel}:${fileContentHash(join(root, rel))}\n`);
  }

  const astroAssets = readdirSync(astroDir).sort();
  hash.update(`astro:${astroAssets.join(",")}\n`);

  const colors = Object.keys(inputs.teamColors)
    .sort()
    .map((abbr) => `${abbr}:${inputs.teamColors[abbr].color}/${inputs.teamColors[abbr].alternateColor}`);
  hash.update(`colors:${colors.join(",")}\n`);

  hash.update(`links:${inputs.finishedPlayerLinks.map(([id, url]) => `${id}=${url}`).join(",")}\n`);
  return hash.digest("hex").slice(0, 20);
}

/**
 * Resolves whether finished-season pages for `kind` can be skipped during `getStaticPaths()` and
 * restored from SWISHRANK_CACHE in `astro:build:done`. Always returns false outside `astro build`.
 */
export function shouldSkipFinishedPages(
  kind: CachedPageKind,
  finishedSeasons: readonly string[],
  buildInputs: () => Omit<PageCacheKeyInputs, "outDir"> | null,
): boolean {
  const state = getGlobalState();
  if (!state || finishedSeasons.length === 0) return false;
  state.kinds.add(kind);
  if (state.finishedSeasons.length === 0) state.finishedSeasons = [...finishedSeasons];

  if (state.key === null) {
    const baseDir = cacheDir("pages");
    const keyInputs = baseDir ? buildInputs() : null;
    if (!baseDir || !keyInputs) return false;
    const key = computeFinishedPagesKey({ ...keyInputs, outDir: state.outDir });
    if (!key) return false;
    state.key = key;
    state.hit = existsSync(join(baseDir, key, ".ready"));
  }
  return state.hit;
}

/** Collects finished-season game and/or team HTML paths under `root` for `seasons`. */
export function collectFinishedPageFiles(
  root: string,
  seasons: readonly string[],
  kinds: ReadonlySet<CachedPageKind>,
): string[] {
  const out: string[] = [];
  for (const season of seasons) {
    if (kinds.has("games")) {
      const gamesDir = join(root, season, "games");
      if (existsSync(gamesDir)) {
        for (const day of readdirSync(gamesDir)) {
          if (!DATE_DIR.test(day)) continue;
          const dayDir = join(gamesDir, day);
          for (const matchup of readdirSync(dayDir)) {
            const rel = join(season, "games", day, matchup, "index.html");
            if (existsSync(join(root, rel))) out.push(rel);
          }
        }
      }
    }
    if (kinds.has("teams")) {
      const teamsDir = join(root, season, "teams");
      if (existsSync(teamsDir)) {
        for (const entry of readdirSync(teamsDir, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const rel = join(season, "teams", entry.name, "index.html");
          if (existsSync(join(root, rel))) out.push(rel);
        }
      }
    }
  }
  return out;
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
export async function transferFiles(srcRoot: string, dstRoot: string, relFiles: readonly string[]): Promise<void> {
  const dirs = new Set<string>();
  for (const rel of relFiles) dirs.add(dirname(join(dstRoot, rel)));
  const dirList = [...dirs];
  for (let i = 0; i < dirList.length; i += CONCURRENCY) {
    await Promise.all(dirList.slice(i, i + CONCURRENCY).map((d) => mkdir(d, { recursive: true })));
  }
  for (let i = 0; i < relFiles.length; i += CONCURRENCY) {
    await Promise.all(
      relFiles.slice(i, i + CONCURRENCY).map((rel) => linkOrCopy(join(srcRoot, rel), join(dstRoot, rel))),
    );
  }
}

/**
 * Called by astro.config.mjs in `astro:build:done` BEFORE `@astrojs/sitemap` runs:
 * - On hit: restores all cached finished-season HTML files into `dist/`.
 * - On miss: saves the freshly rendered finished-season HTML files into `SWISHRANK_CACHE/pages/<key>/`
 *   and prunes any stale keys so the cache stays bounded.
 */
export async function finishBuildPageCache(): Promise<{ mode: "skip" | "restore" | "save"; count: number; ms: number }> {
  const state = getGlobalState();
  setGlobalState(undefined);
  if (!state || !state.key || state.kinds.size === 0) return { mode: "skip", count: 0, ms: 0 };

  const baseDir = cacheDir("pages");
  if (!baseDir) return { mode: "skip", count: 0, ms: 0 };

  const keyDir = join(baseDir, state.key);
  const t0 = performance.now();

  if (state.hit) {
    const files = collectFinishedPageFiles(keyDir, state.finishedSeasons, state.kinds);
    await transferFiles(keyDir, state.outDir, files);
    return { mode: "restore", count: files.length, ms: performance.now() - t0 };
  }

  // Only persist a complete cache (both games and teams built) so partial scratch builds never poison it.
  if (!state.kinds.has("games") || !state.kinds.has("teams")) return { mode: "skip", count: 0, ms: 0 };

  const files = collectFinishedPageFiles(state.outDir, state.finishedSeasons, state.kinds);
  if (files.length === 0) return { mode: "skip", count: 0, ms: 0 };

  // Prune stale keys first so CI cache stays bounded to a single finished-pages snapshot.
  if (existsSync(baseDir)) {
    for (const entry of readdirSync(baseDir)) {
      if (entry !== state.key) {
        try {
          rmSync(join(baseDir, entry), { recursive: true, force: true });
        } catch {
          // Non-fatal.
        }
      }
    }
  }

  await mkdir(keyDir, { recursive: true });
  await transferFiles(state.outDir, keyDir, files);
  writeFileSync(join(keyDir, ".ready"), `${files.length}\n`);
  return { mode: "save", count: files.length, ms: performance.now() - t0 };
}

/** Reads finished-season team URLs from seasons.json + games/<id>.json for @astrojs/sitemap customPages. */
export function finishedTeamUrls(site: string, root = process.cwd()): string[] {
  const seasonsPath = join(root, "src/data/seasons.json");
  if (!existsSync(seasonsPath)) return [];
  const seasons = JSON.parse(readFileSync(seasonsPath, "utf8")) as { id: string; end?: string }[];
  const base = site.endsWith("/") ? site.slice(0, -1) : site;
  const urls: string[] = [];
  for (const s of seasons) {
    if (!s.end) continue;
    const gamesPath = join(root, "src/data/games", `${s.id}.json`);
    if (!existsSync(gamesPath)) continue;
    const data = JSON.parse(readFileSync(gamesPath, "utf8")) as { teams: Record<string, unknown> };
    for (const abbr of Object.keys(data.teams).sort()) {
      urls.push(`${base}/${s.id}/teams/${abbr.toLowerCase()}/`);
    }
  }
  return urls;
}
