import assert from "node:assert/strict";
import { test } from "node:test";
import {
  POSTHOG_API_HOST,
  POSTHOG_ASSET_HOST,
  buildUpstreamHeaders,
  handleFetch,
  resolvePostHogTarget,
} from "../worker/index.ts";

test("resolvePostHogTarget splits /s/static and /s/array to asset host and events to API host", () => {
  assert.deepEqual(
    resolvePostHogTarget(
      new URL("https://swishrank.com/s/static/array.js?v=1"),
    ),
    {
      host: POSTHOG_ASSET_HOST,
      url: `https://${POSTHOG_ASSET_HOST}/static/array.js?v=1`,
    },
  );
  assert.deepEqual(
    resolvePostHogTarget(
      new URL("https://swishrank.com/s/array/phc_abc/config.js"),
    ),
    {
      host: POSTHOG_ASSET_HOST,
      url: `https://${POSTHOG_ASSET_HOST}/array/phc_abc/config.js`,
    },
  );
  assert.deepEqual(
    resolvePostHogTarget(new URL("https://swishrank.com/s/e/?ip=1&ver=1.0")),
    {
      host: POSTHOG_API_HOST,
      url: `https://${POSTHOG_API_HOST}/e/?ip=1&ver=1.0`,
    },
  );
  assert.equal(
    resolvePostHogTarget(new URL("https://swishrank.com/schedule/")),
    null,
  );
  assert.equal(
    resolvePostHogTarget(new URL("https://swishrank.com/search.json")),
    null,
  );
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
    return new Response('{"status":1}', {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  const proxied = await handleFetch(
    new Request("https://swishrank.com/s/e/?ver=1", {
      method: "POST",
      body: "{}",
    }),
    env,
    fakeFetch,
  );
  assert.equal(proxied.status, 200);
  assert.equal(upstreamUrl, `https://${POSTHOG_API_HOST}/e/?ver=1`);
  assert.equal(assetHits, 0);

  const fallback = await handleFetch(
    new Request("https://swishrank.com/today/"),
    env,
    fakeFetch,
  );
  assert.equal(await fallback.text(), "static-ok");
  assert.equal(assetHits, 1);
});
