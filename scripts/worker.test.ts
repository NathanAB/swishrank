import assert from "node:assert/strict";
import { test } from "node:test";
import {
  LIVE_TODAY_KEY,
  POSTHOG_API_HOST,
  POSTHOG_ASSET_HOST,
  buildUpstreamHeaders,
  handleFetch,
  isKvFresherOrEqual,
  parseTodayMeta,
  resolvePostHogTarget,
} from "../worker/index.ts";

const makeSlate = (overrides: {
  day?: string | null;
  updatedAt?: string;
  latestInjuryReportET?: string | null;
  sourceTag?: string;
}) =>
  JSON.stringify({
    source: "SwishRank",
    day: overrides.day === undefined ? "2026-12-17" : overrides.day,
    updatedAt: overrides.updatedAt ?? "2026-12-17T08:17:00.000Z",
    latestInjuryReportET: overrides.latestInjuryReportET === undefined ? null : overrides.latestInjuryReportET,
    tag: overrides.sourceTag ?? "test",
    games: [],
    injuries: [],
  });

test("resolvePostHogTarget splits /s/static and /s/array to asset host and events to API host", () => {
  assert.deepEqual(
    resolvePostHogTarget(new URL("https://swishrank.com/s/static/array.js?v=1")),
    { host: POSTHOG_ASSET_HOST, url: `https://${POSTHOG_ASSET_HOST}/static/array.js?v=1` },
  );
  assert.deepEqual(
    resolvePostHogTarget(new URL("https://swishrank.com/s/array/phc_abc/config.js")),
    { host: POSTHOG_ASSET_HOST, url: `https://${POSTHOG_ASSET_HOST}/array/phc_abc/config.js` },
  );
  assert.deepEqual(
    resolvePostHogTarget(new URL("https://swishrank.com/s/e/?ip=1&ver=1.0")),
    { host: POSTHOG_API_HOST, url: `https://${POSTHOG_API_HOST}/e/?ip=1&ver=1.0` },
  );
  assert.equal(resolvePostHogTarget(new URL("https://swishrank.com/schedule/")), null);
  assert.equal(resolvePostHogTarget(new URL("https://swishrank.com/search.json")), null);
  assert.equal(resolvePostHogTarget(new URL("https://swishrank.com/s")), null);
});

test("buildUpstreamHeaders strips cookies, rewrites Host, and preserves CF-Connecting-IP", () => {
  const incoming = new Headers({
    host: "swishrank.com",
    cookie: "session=secret",
    "cf-connecting-ip": "203.0.113.42",
    "user-agent": "TestBrowser/1.0",
  });
  const out = buildUpstreamHeaders(incoming, POSTHOG_API_HOST);
  assert.equal(out.get("cookie"), null);
  assert.equal(out.get("host"), POSTHOG_API_HOST);
  assert.equal(out.get("x-forwarded-for"), "203.0.113.42");
  assert.equal(out.get("user-agent"), "TestBrowser/1.0");
});

test("parseTodayMeta extracts day, updatedAt, and latestInjuryReportET and rejects invalid JSON", () => {
  assert.deepEqual(
    parseTodayMeta(makeSlate({ day: "2026-12-17", updatedAt: "2026-12-17T18:30:00Z", latestInjuryReportET: "2026-12-17T13:30" })),
    { day: "2026-12-17", updatedAt: "2026-12-17T18:30:00Z", latestInjuryReportET: "2026-12-17T13:30" },
  );
  assert.deepEqual(parseTodayMeta('{"day":null,"updatedAt":"2026-06-21T08:17:00Z"}'), {
    day: null,
    updatedAt: "2026-06-21T08:17:00Z",
    latestInjuryReportET: null,
  });
  assert.equal(parseTodayMeta("not-json"), null);
  assert.equal(parseTodayMeta("[]"), null);
  assert.equal(parseTodayMeta("null"), null);
});

test("isKvFresherOrEqual prefers newer day, then newer injury report, then newer/equal updatedAt", () => {
  // Yesterday KV vs today asset -> stale
  assert.equal(
    isKvFresherOrEqual(
      { day: "2026-12-16", updatedAt: "2026-12-16T23:30:00Z", latestInjuryReportET: "2026-12-16T18:30" },
      { day: "2026-12-17", updatedAt: "2026-12-17T08:17:00Z", latestInjuryReportET: null },
    ),
    false,
  );
  // Tomorrow KV vs today asset -> fresh
  assert.equal(
    isKvFresherOrEqual(
      { day: "2026-12-18", updatedAt: "2026-12-18T06:00:00Z", latestInjuryReportET: null },
      { day: "2026-12-17", updatedAt: "2026-12-17T08:17:00Z", latestInjuryReportET: null },
    ),
    true,
  );
  // Same day, fresher KV updatedAt -> fresh
  assert.equal(
    isKvFresherOrEqual(
      { day: "2026-12-17", updatedAt: "2026-12-17T14:00:00Z", latestInjuryReportET: null },
      { day: "2026-12-17", updatedAt: "2026-12-17T08:17:00Z", latestInjuryReportET: null },
    ),
    true,
  );
  // Same day, fresher static asset updatedAt (same report) -> stale
  assert.equal(
    isKvFresherOrEqual(
      { day: "2026-12-17", updatedAt: "2026-12-17T08:17:00Z", latestInjuryReportET: null },
      { day: "2026-12-17", updatedAt: "2026-12-17T14:00:00Z", latestInjuryReportET: null },
    ),
    false,
  );
  // Same day midday code push: KV has live report, static built later without report -> preserve KV
  assert.equal(
    isKvFresherOrEqual(
      { day: "2026-12-17", updatedAt: "2026-12-17T18:30:00Z", latestInjuryReportET: "2026-12-17T13:30" },
      { day: "2026-12-17", updatedAt: "2026-12-17T19:00:00Z", latestInjuryReportET: null },
    ),
    true,
  );
  // Season ended (asset.day === null, newer updatedAt) -> prefer static asset
  assert.equal(
    isKvFresherOrEqual(
      { day: "2026-06-20", updatedAt: "2026-06-20T23:00:00Z", latestInjuryReportET: "2026-06-20T18:30" },
      { day: null, updatedAt: "2026-06-21T08:17:00Z", latestInjuryReportET: null },
    ),
    false,
  );
});

test("handleFetch proxies /s/* upstream and falls through to ASSETS for everything else", async () => {
  let assetHits = 0;
  let upstreamUrl = "";
  const env = {
    ASSETS: {
      async fetch() {
        assetHits++;
        return new Response("static-ok", { status: 200 });
      },
    },
  };
  const fakeFetch: typeof fetch = async (input) => {
    upstreamUrl = input instanceof Request ? input.url : String(input);
    return new Response('{"status":1}', { status: 200, headers: { "content-type": "application/json" } });
  };

  const proxied = await handleFetch(
    new Request("https://swishrank.com/s/e/?ver=1", { method: "POST", body: "{}" }),
    env,
    fakeFetch,
  );
  assert.equal(proxied.status, 200);
  assert.equal(upstreamUrl, `https://${POSTHOG_API_HOST}/e/?ver=1`);
  assert.equal(assetHits, 0);

  const fallback = await handleFetch(new Request("https://swishrank.com/today/"), env, fakeFetch);
  assert.equal(await fallback.text(), "static-ok");
  assert.equal(assetHits, 1);
});

test("handleFetch serves fresher same-day KV at /api/today.json with expected headers", async () => {
  const staticBody = makeSlate({
    day: "2026-12-17",
    updatedAt: "2026-12-17T08:17:00.000Z",
    latestInjuryReportET: null,
    sourceTag: "static",
  });
  const kvBody = makeSlate({
    day: "2026-12-17",
    updatedAt: "2026-12-17T18:30:00.000Z",
    latestInjuryReportET: "2026-12-17T13:30",
    sourceTag: "kv",
  });

  const res = await handleFetch(new Request("https://swishrank.com/api/today.json"), {
    ASSETS: { async fetch() { return new Response(staticBody, { status: 200 }); } },
    LIVE_SLATE: { async get(k) { return k === LIVE_TODAY_KEY ? kvBody : null; } },
  });

  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-swishrank-source"), "kv");
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
  assert.equal(res.headers.get("cache-control"), "public, max-age=60");
  assert.equal(res.headers.get("content-type"), "application/json; charset=utf-8");
  assert.equal(await res.text(), kvBody);
});

test("handleFetch falls back to static asset when KV holds yesterday's stale slate", async () => {
  const staticBody = makeSlate({
    day: "2026-12-17",
    updatedAt: "2026-12-17T08:17:00.000Z",
    latestInjuryReportET: null,
    sourceTag: "static-today",
  });
  const staleKvBody = makeSlate({
    day: "2026-12-16",
    updatedAt: "2026-12-16T23:30:00.000Z",
    latestInjuryReportET: "2026-12-16T18:30",
    sourceTag: "kv-yesterday",
  });

  const res = await handleFetch(new Request("https://swishrank.com/api/today.json"), {
    ASSETS: { async fetch() { return new Response(staticBody, { status: 200 }); } },
    LIVE_SLATE: { async get() { return staleKvBody; } },
  });

  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-swishrank-source"), "asset");
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
  assert.equal(res.headers.get("cache-control"), "public, max-age=60");
  assert.equal(await res.text(), staticBody);
});

test("handleFetch serves fresher same-day static asset when KV has older updatedAt and no newer report", async () => {
  const staticBody = makeSlate({
    day: "2026-12-17",
    updatedAt: "2026-12-17T14:00:00.000Z",
    latestInjuryReportET: null,
    sourceTag: "static-newer",
  });
  const olderKvBody = makeSlate({
    day: "2026-12-17",
    updatedAt: "2026-12-17T08:17:00.000Z",
    latestInjuryReportET: null,
    sourceTag: "kv-older",
  });

  const res = await handleFetch(new Request("https://swishrank.com/api/today.json"), {
    ASSETS: { async fetch() { return new Response(staticBody, { status: 200 }); } },
    LIVE_SLATE: { async get() { return olderKvBody; } },
  });

  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-swishrank-source"), "asset");
  assert.equal(await res.text(), staticBody);
});

test("handleFetch falls back to static asset on KV miss, KV read failure, or corrupt KV JSON", async () => {
  const staticBody = makeSlate({ day: "2026-12-17", sourceTag: "static-ok" });
  const assets = { async fetch() { return new Response(staticBody, { status: 200 }); } };

  const miss = await handleFetch(new Request("https://swishrank.com/api/today.json"), {
    ASSETS: assets,
    LIVE_SLATE: { async get() { return null; } },
  });
  assert.equal(miss.status, 200);
  assert.equal(miss.headers.get("x-swishrank-source"), "asset");
  assert.equal(await miss.text(), staticBody);

  const failed = await handleFetch(new Request("https://swishrank.com/api/today.json"), {
    ASSETS: assets,
    LIVE_SLATE: { async get() { throw new Error("KV timeout"); } },
  });
  assert.equal(failed.status, 200);
  assert.equal(failed.headers.get("x-swishrank-source"), "asset");
  assert.equal(await failed.text(), staticBody);

  const corrupt = await handleFetch(new Request("https://swishrank.com/api/today.json"), {
    ASSETS: assets,
    LIVE_SLATE: { async get() { return "{broken json"; } },
  });
  assert.equal(corrupt.status, 200);
  assert.equal(corrupt.headers.get("x-swishrank-source"), "asset");
  assert.equal(await corrupt.text(), staticBody);
});

test("handleFetch supports HEAD /api/today.json for both fresh KV and stale KV asset fallback", async () => {
  const seenMethods: string[] = [];
  const staticBody = makeSlate({
    day: "2026-12-17",
    updatedAt: "2026-12-17T08:17:00.000Z",
    latestInjuryReportET: null,
  });
  const assets = {
    async fetch(input: Request | string) {
      seenMethods.push(input instanceof Request ? input.method : "GET");
      return new Response(staticBody, { status: 200 });
    },
  };

  // Fresh KV on HEAD
  const freshHead = await handleFetch(new Request("https://swishrank.com/api/today.json", { method: "HEAD" }), {
    ASSETS: assets,
    LIVE_SLATE: {
      async get() {
        return makeSlate({
          day: "2026-12-17",
          updatedAt: "2026-12-17T18:30:00.000Z",
          latestInjuryReportET: "2026-12-17T13:30",
        });
      },
    },
  });
  assert.equal(freshHead.status, 200);
  assert.equal(freshHead.headers.get("x-swishrank-source"), "kv");
  assert.equal(freshHead.headers.get("access-control-allow-origin"), "*");
  assert.equal(freshHead.headers.get("cache-control"), "public, max-age=60");
  assert.equal(await freshHead.text(), "");

  // Stale yesterday KV on HEAD -> must inspect static asset via GET and return empty body with source=asset
  const staleHead = await handleFetch(new Request("https://swishrank.com/api/today.json", { method: "HEAD" }), {
    ASSETS: assets,
    LIVE_SLATE: {
      async get() {
        return makeSlate({
          day: "2026-12-16",
          updatedAt: "2026-12-16T23:30:00.000Z",
          latestInjuryReportET: "2026-12-16T18:30",
        });
      },
    },
  });
  assert.equal(staleHead.status, 200);
  assert.equal(staleHead.headers.get("x-swishrank-source"), "asset");
  assert.equal(staleHead.headers.get("access-control-allow-origin"), "*");
  assert.equal(staleHead.headers.get("cache-control"), "public, max-age=60");
  assert.equal(await staleHead.text(), "");
  assert.deepEqual(seenMethods, ["GET", "GET"]);
});

test("handleFetch serves valid KV when static asset is unavailable", async () => {
  const kvBody = makeSlate({ day: "2026-12-17", updatedAt: "2026-12-17T18:30:00.000Z" });
  const res = await handleFetch(new Request("https://swishrank.com/api/today.json"), {
    ASSETS: { async fetch() { return new Response("Not Found", { status: 404 }); } },
    LIVE_SLATE: { async get() { return kvBody; } },
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-swishrank-source"), "kv");
  assert.equal(await res.text(), kvBody);
});
