import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  collectFinishedPageFiles,
  computeFinishedPagesKey,
  finishBuildPageCache,
  initBuildPageCache,
  shouldSkipFinishedPages,
} from "./page-cache.ts";

function makeTempDist(base: string, astroFiles: string[] = ["app.abc123.css"]): string {
  const dist = join(base, "dist");
  mkdirSync(join(dist, "_astro"), { recursive: true });
  for (const f of astroFiles) writeFileSync(join(dist, "_astro", f), "/* asset */");
  return dist;
}

test("finished page cache saves on miss, restores byte-for-byte on hit, and ignores non-date or redirect pages", async () => {
  const root = mkdtempSync(join(tmpdir(), "swish-page-cache-"));
  const cacheRoot = join(root, "cache");
  const prevCache = process.env.SWISHRANK_CACHE;
  process.env.SWISHRANK_CACHE = cacheRoot;

  try {
    const keyInputs = () => ({
      maxFinished: "2025-26",
      teamColors: { BOS: { color: "008348", alternateColor: "ffffff" } },
      finishedPlayerLinks: [[1, "/players/p-1/"] as [number, string]],
    });

    // Build 1 (miss): Astro renders finished game & team pages plus monthly/redirect pages.
    const dist1 = makeTempDist(join(root, "b1"));
    const gameRel = join("2025-26", "games", "2025-10-21", "gs-at-lal", "index.html");
    const monthRel = join("2025-26", "games", "2025-10", "index.html");
    const teamRel = join("2025-26", "teams", "bos", "index.html");
    const teamIndexRel = join("2025-26", "teams", "index.html");
    for (const [rel, body] of [
      [gameRel, "<html>game-1</html>"],
      [monthRel, "<html>month-oct</html>"],
      [teamRel, "<html>team-bos</html>"],
      [teamIndexRel, "<html>redirect</html>"],
    ]) {
      mkdirSync(join(dist1, rel, ".."), { recursive: true });
      writeFileSync(join(dist1, rel), body);
    }

    initBuildPageCache(dist1);
    assert.equal(shouldSkipFinishedPages("games", ["2025-26"], keyInputs), false);
    assert.equal(shouldSkipFinishedPages("teams", ["2025-26"], keyInputs), false);
    const saved = await finishBuildPageCache();
    assert.equal(saved.mode, "save");
    assert.equal(saved.count, 2, "only date game page and team slug page are cached, never month index or teams redirect");

    // Build 2 (hit): Astro skips finished games & teams, finishBuildPageCache restores them into fresh dist2.
    const dist2 = makeTempDist(join(root, "b2"));
    initBuildPageCache(dist2);
    assert.equal(shouldSkipFinishedPages("games", ["2025-26"], keyInputs), true);
    assert.equal(shouldSkipFinishedPages("teams", ["2025-26"], keyInputs), true);
    const restored = await finishBuildPageCache();
    assert.equal(restored.mode, "restore");
    assert.equal(restored.count, 2);
    assert.equal(readFileSync(join(dist2, gameRel), "utf8"), "<html>game-1</html>");
    assert.equal(readFileSync(join(dist2, teamRel), "utf8"), "<html>team-bos</html>");
    assert.deepEqual(
      collectFinishedPageFiles(dist2, ["2025-26"], new Set(["games", "teams"])).sort(),
      [gameRel, teamRel].sort(),
    );

    // Build 3: changing a Vite _astro asset filename invalidates the key.
    const dist3 = makeTempDist(join(root, "b3"), ["app.def456.css"]);
    const k1 = computeFinishedPagesKey({ ...keyInputs(), outDir: dist1 });
    const k3 = computeFinishedPagesKey({ ...keyInputs(), outDir: dist3 });
    assert.ok(k1 && k3 && k1 !== k3, "_astro bundle hash change must produce a new page cache key");
  } finally {
    if (prevCache === undefined) delete process.env.SWISHRANK_CACHE;
    else process.env.SWISHRANK_CACHE = prevCache;
    rmSync(root, { recursive: true, force: true });
  }
});
