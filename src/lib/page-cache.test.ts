import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  computeBucketKey,
  finishBuildPageCache,
  initBuildPageCache,
  shouldSkipPageBucket,
  traceTemplateDeps,
} from "./page-cache.ts";

function makeTempDist(
  base: string,
  astroFiles: string[] = ["site.css", "Base.abc123.js"],
): string {
  const dist = join(base, "dist");
  mkdirSync(join(dist, "_astro"), { recursive: true });
  for (const f of astroFiles)
    writeFileSync(join(dist, "_astro", f), "/* asset */");
  return dist;
}

test("traceTemplateDeps isolates finished-games from unrelated pages and CSS", () => {
  const gameDeps = traceTemplateDeps(
    process.cwd(),
    "src/pages/[...season]/games/[day]/[matchup].astro",
    new Set([
      "src/lib/season.ts",
      "src/lib/season-odds.ts",
      "src/components/MatchupPreview.astro",
    ]),
  );
  assert.ok(gameDeps.includes("src/layouts/Base.astro"));
  assert.ok(gameDeps.includes("src/design-system/viz/RatingChart.astro"));
  assert.ok(
    !gameDeps.some((f) => f.endsWith(".css")),
    "CSS files must not invalidate HTML cache when site.css is stable",
  );
  assert.ok(
    !gameDeps.includes("src/components/MatchupPreview.astro"),
    "upcoming-only component excluded from played games",
  );
  assert.ok(!gameDeps.includes("src/pages/today.astro"));
  assert.ok(!gameDeps.includes("src/design-system/viz/HistoryList.astro"));
});

test("hardlink manifest page cache saves on miss, restores byte-for-byte on hit, and filters sitemap URLs", async () => {
  const root = mkdtempSync(join(tmpdir(), "swish-page-cache-"));
  const cacheRoot = join(root, "cache");
  const prevCache = process.env.SWISHRANK_CACHE;
  process.env.SWISHRANK_CACHE = cacheRoot;

  try {
    const finMeta = () => ({
      maxFinished: "2025-26",
      extra: "colors:BOS:008348/ffffff|links:1=/players/p-1/",
    });
    const playerMeta = () => ({
      maxFinished: "2025-26",
      extra: "cur:2026-27|playedAt:2026-12-06T00:00Z|top:1",
    });
    const gameRel = "2025-26/games/2025-10-21/gs-at-lal/index.html";
    const monthRel = "2025-26/games/2025-10/index.html";
    const teamRel = "2025-26/teams/bos/index.html";
    const playerRel = "players/p-1/index.html";

    // Build 1 (miss): Astro renders all buckets into dist1; finishBuildPageCache hardlinks them + writes manifests.
    const dist1 = makeTempDist(join(root, "b1"));
    for (const [rel, body] of [
      [gameRel, "<html>game-1</html>"],
      [monthRel, "<html>month-oct</html>"],
      [teamRel, "<html>team-bos</html>"],
      [playerRel, "<html>player-1</html>"],
    ]) {
      mkdirSync(join(dist1, rel, ".."), { recursive: true });
      writeFileSync(join(dist1, rel), body);
    }

    initBuildPageCache(dist1, "https://swishrank.com");
    assert.equal(
      shouldSkipPageBucket("finished-games", [gameRel], finMeta),
      false,
    );
    assert.equal(
      shouldSkipPageBucket("finished-months", [monthRel], finMeta),
      false,
    );
    assert.equal(
      shouldSkipPageBucket("finished-teams", [teamRel], finMeta),
      false,
    );
    assert.equal(
      shouldSkipPageBucket("players", [playerRel], playerMeta),
      false,
    );
    const saved = await finishBuildPageCache();
    assert.equal(saved.saved, 4);
    assert.equal(saved.restored, 0);

    // Build 2 (hit): Astro skips all 4 buckets; finishBuildPageCache hardlink-restores them and omits finished-games from sitemap URLs.
    const dist2 = makeTempDist(join(root, "b2"));
    initBuildPageCache(dist2, "https://swishrank.com");
    assert.equal(
      shouldSkipPageBucket("finished-games", [gameRel], finMeta),
      true,
    );
    assert.equal(
      shouldSkipPageBucket("finished-months", [monthRel], finMeta),
      true,
    );
    assert.equal(
      shouldSkipPageBucket("finished-teams", [teamRel], finMeta),
      true,
    );
    assert.equal(
      shouldSkipPageBucket("players", [playerRel], playerMeta),
      true,
    );
    const restored = await finishBuildPageCache();
    assert.equal(restored.restored, 4);
    assert.equal(restored.saved, 0);
    assert.equal(
      readFileSync(join(dist2, gameRel), "utf8"),
      "<html>game-1</html>",
    );
    assert.equal(
      readFileSync(join(dist2, monthRel), "utf8"),
      "<html>month-oct</html>",
    );
    assert.equal(
      readFileSync(join(dist2, teamRel), "utf8"),
      "<html>team-bos</html>",
    );
    assert.equal(
      readFileSync(join(dist2, playerRel), "utf8"),
      "<html>player-1</html>",
    );
    assert.deepEqual(restored.restoredUrls.sort(), [
      "https://swishrank.com/2025-26/games/2025-10/",
      "https://swishrank.com/2025-26/teams/bos/",
      "https://swishrank.com/players/p-1/",
    ]);

    // Build 3: unrelated page JS bundle (today.astro_...) must not invalidate finished-games, while shared Base JS must.
    const dist3 = makeTempDist(join(root, "b3"), [
      "site.css",
      "Base.abc123.js",
      "today.astro_abc.js",
    ]);
    const dist4 = makeTempDist(join(root, "b4"), [
      "site.css",
      "Base.def456.js",
    ]);
    const k1 = computeBucketKey({
      bucket: "finished-games",
      maxFinished: "2025-26",
      extra: "x",
      outDir: dist1,
    });
    const k3 = computeBucketKey({
      bucket: "finished-games",
      maxFinished: "2025-26",
      extra: "x",
      outDir: dist3,
    });
    const k4 = computeBucketKey({
      bucket: "finished-games",
      maxFinished: "2025-26",
      extra: "x",
      outDir: dist4,
    });
    assert.equal(
      k1,
      k3,
      "unrelated today.astro script hash must not invalidate finished-games",
    );
    assert.ok(
      k1 && k4 && k1 !== k4,
      "shared Base JS chunk hash change must invalidate finished-games",
    );
  } finally {
    if (prevCache === undefined) delete process.env.SWISHRANK_CACHE;
    else process.env.SWISHRANK_CACHE = prevCache;
    rmSync(root, { recursive: true, force: true });
  }
});
