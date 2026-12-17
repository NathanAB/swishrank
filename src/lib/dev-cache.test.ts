import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cachedByKey, fileContentHash, finishedModelFingerprint, finishedTimelineFingerprint, modelFingerprint, playedModelFingerprint, resetCacheMemo } from "./dev-cache.ts";

test("fileContentHash depends on file contents, never on mtimeMs", () => {
  const dir = mkdtempSync(join(tmpdir(), "dev-cache-hash-"));
  try {
    const file = join(dir, "sample.json");
    writeFileSync(file, '{"a":1}');
    const h1 = fileContentHash(file);
    // Touch mtime forward by 10 seconds as git checkout would on a fresh CI runner.
    const future = new Date(Date.now() + 10_000);
    utimesSync(file, future, future);
    resetCacheMemo();
    assert.equal(fileContentHash(file), h1, "same bytes with newer mtime must hash identically");
    writeFileSync(file, '{"a":2}');
    resetCacheMemo();
    assert.notEqual(fileContentHash(file), h1, "different bytes must change hash");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("cachedByKey hits disk across memory resets, invalidates on key change, and recovers from corrupt files", () => {
  const dir = mkdtempSync(join(tmpdir(), "dev-cache-store-"));
  const prev = process.env.SWISHRANK_CACHE;
  process.env.SWISHRANK_CACHE = dir;
  try {
    resetCacheMemo();
    let calls = 0;
    const v1 = cachedByKey("item", "k1", () => ({ n: ++calls, data: new Float64Array([1.5, 2.5]) }));
    assert.equal(calls, 1);
    assert.equal(v1.n, 1);

    // Clear in-memory cache: must hit disk without recomputing.
    resetCacheMemo();
    const v2 = cachedByKey("item", "k1", () => ({ n: ++calls, data: new Float64Array([9]) }));
    assert.equal(calls, 1, "must read from disk cache on matching key");
    assert.deepEqual(v2.data, new Float64Array([1.5, 2.5]));

    // Changing the key must recompute.
    const v3 = cachedByKey("item", "k2", () => ({ n: ++calls, data: new Float64Array([3.5]) }));
    assert.equal(calls, 2);
    assert.deepEqual(v3.data, new Float64Array([3.5]));

    // Corrupting the disk file must fall back cleanly to recomputing.
    writeFileSync(join(dir, "v8", "item.v8"), "not valid v8 bytes");
    resetCacheMemo();
    const v4 = cachedByKey("item", "k2", () => ({ n: ++calls, data: new Float64Array([4.5]) }));
    assert.equal(calls, 3);
    assert.deepEqual(v4.data, new Float64Array([4.5]));
  } finally {
    if (prev === undefined) delete process.env.SWISHRANK_CACHE;
    else process.env.SWISHRANK_CACHE = prev;
    resetCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("finishedModelFingerprint and playedModelFingerprint are deterministic and distinct from full modelFingerprint", () => {
  resetCacheMemo();
  const fin = finishedModelFingerprint("2025-26");
  const finTimeline = finishedTimelineFingerprint("2025-26");
  const played = playedModelFingerprint("2025-26");
  const full = modelFingerprint();
  assert.equal(fin.length, 24);
  assert.equal(finTimeline.length, 24);
  assert.equal(played.length, 24);
  assert.equal(full.length, 24);
  assert.notEqual(fin, full);
  assert.notEqual(finTimeline, fin);
  assert.notEqual(finTimeline, full);
  assert.notEqual(played, full);
  resetCacheMemo();
  assert.equal(finishedModelFingerprint("2025-26"), fin, "deterministic across cold resets");
  assert.equal(finishedTimelineFingerprint("2025-26"), finTimeline, "finishedTimelineFingerprint deterministic across cold resets");
  assert.equal(playedModelFingerprint("2025-26"), played, "playedModelFingerprint deterministic across cold resets");
});

test("finishedTimelineFingerprint invalidates on teams.ts and timeline modules while finishedModelFingerprint tracks teams.ts only", () => {
  const dir = mkdtempSync(join(tmpdir(), "dev-cache-fp-"));
  try {
    const lib = join(dir, "src", "lib");
    mkdirSync(lib, { recursive: true });
    for (const f of ["elo.ts", "teams.ts", "player-timeline.ts", "player-total.ts", "player-chart.ts", "unrelated.ts"]) {
      writeFileSync(join(lib, f), `export const v = "${f}:1";\n`);
    }
    const snap = () => {
      resetCacheMemo();
      return {
        model: finishedModelFingerprint("2025-26", dir),
        timeline: finishedTimelineFingerprint("2025-26", dir),
      };
    };
    const base = snap();

    // Unrelated module edit invalidates neither.
    writeFileSync(join(lib, "unrelated.ts"), `export const v = "unrelated:2";\n`);
    assert.deepEqual(snap(), base, "unrelated file must not invalidate finished fingerprints");

    // Each timeline module invalidates finishedTimelineFingerprint without busting finishedModelFingerprint.
    let prevTimeline = base.timeline;
    for (const mod of ["player-timeline.ts", "player-total.ts", "player-chart.ts"]) {
      writeFileSync(join(lib, mod), `export const v = "${mod}:2";\n`);
      const next = snap();
      assert.equal(next.model, base.model, `${mod} must not invalidate finishedModelFingerprint`);
      assert.notEqual(next.timeline, prevTimeline, `${mod} must invalidate finishedTimelineFingerprint`);
      prevTimeline = next.timeline;
    }

    // teams.ts is in CORE_MODEL_LIB so it invalidates both finishedModelFingerprint and finishedTimelineFingerprint.
    writeFileSync(join(lib, "teams.ts"), `export const v = "teams:2";\n`);
    const afterTeams = snap();
    assert.notEqual(afterTeams.model, base.model, "teams.ts must invalidate finishedModelFingerprint");
    assert.notEqual(afterTeams.timeline, prevTimeline, "teams.ts must invalidate finishedTimelineFingerprint");
  } finally {
    resetCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("SWISHRANK_CACHE_READONLY reads warm entries without writing on cache misses", () => {
  const dir = mkdtempSync(join(tmpdir(), "dev-cache-ro-"));
  const prevW = process.env.SWISHRANK_CACHE;
  const prevR = process.env.SWISHRANK_CACHE_READONLY;
  try {
    process.env.SWISHRANK_CACHE = dir;
    delete process.env.SWISHRANK_CACHE_READONLY;
    resetCacheMemo();
    cachedByKey("warm", "k1", () => ({ ok: 42 }));

    delete process.env.SWISHRANK_CACHE;
    process.env.SWISHRANK_CACHE_READONLY = dir;
    resetCacheMemo();

    let warmCalls = 0;
    const hit = cachedByKey("warm", "k1", () => ({ ok: ++warmCalls }));
    assert.equal(warmCalls, 0, "read-only mode must hit existing warm entry");
    assert.equal(hit.ok, 42);

    let missCalls = 0;
    const miss = cachedByKey("cold", "k2", () => ({ ok: ++missCalls }));
    assert.equal(missCalls, 1);
    assert.equal(miss.ok, 1);
    assert.equal(existsSync(join(dir, "v8", "cold.v8")), false, "read-only mode must never write cache files");
  } finally {
    if (prevW === undefined) delete process.env.SWISHRANK_CACHE;
    else process.env.SWISHRANK_CACHE = prevW;
    if (prevR === undefined) delete process.env.SWISHRANK_CACHE_READONLY;
    else process.env.SWISHRANK_CACHE_READONLY = prevR;
    resetCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});
