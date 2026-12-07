import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cachedByKey, fileContentHash, finishedModelFingerprint, modelFingerprint, resetCacheMemo } from "./dev-cache.ts";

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

test("finishedModelFingerprint is stable and distinct from full modelFingerprint", () => {
  resetCacheMemo();
  const fin = finishedModelFingerprint("2025-26");
  const full = modelFingerprint();
  assert.equal(fin.length, 24);
  assert.equal(full.length, 24);
  assert.notEqual(fin, full);
  resetCacheMemo();
  assert.equal(finishedModelFingerprint("2025-26"), fin, "deterministic across cold resets");
});
