import { test } from "node:test";
import assert from "node:assert/strict";
import { inspect } from "node:util";
import {
  ComposioMcpClient,
  extractToolkitStatuses,
  filterSwishRankSites,
  parseMcpBody,
  redactSecrets,
  summarizeExecution,
  unwrapToolResult,
} from "./composio.ts";

test("parseMcpBody handles both plain JSON and SSE text/event-stream responses", () => {
  const json = parseMcpBody('{"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"COMPOSIO_SEARCH_TOOLS"}]}}', "application/json");
  assert.deepEqual((json.result as { tools: { name: string }[] }).tools[0].name, "COMPOSIO_SEARCH_TOOLS");

  const sse = [
    "event: message",
    'data: {"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"{\\"ok\\":true}"}]}}',
    "",
  ].join("\n");
  const parsedSse = parseMcpBody(sse, "text/event-stream");
  const unwrapped = unwrapToolResult(parsedSse.result);
  assert.deepEqual(unwrapped.parsed, { ok: true });
});

test("redactSecrets strips keys, tokens, session/account IDs, Composio URLs, and emails", () => {
  const fakeKey = ["ck", "super_secret_test_key_12345"].join("_");
  const b64 = Buffer.from(fakeKey, "utf8").toString("base64");
  const raw = [
    `header x-consumer-api-key: ${fakeKey}`,
    `b64=${b64}`,
    `Bearer eyJhbGciOiJIUzI1NiJ9.abcdef`,
    `{"session_id":"sess_999","redirect_url":"https://connect.composio.dev/auth?code=xyz","email":"owner@example.com"}`,
  ].join(" | ");

  const clean = redactSecrets(raw, fakeKey);
  assert.ok(!clean.includes(fakeKey), "raw key leaked");
  assert.ok(!clean.includes(b64), "base64 key leaked");
  assert.ok(!clean.includes("eyJhbGciOiJIUzI1NiJ9"), "bearer token leaked");
  assert.ok(!clean.includes("sess_999"), "session_id leaked");
  assert.ok(!clean.includes("connect.composio.dev"), "composio auth URL leaked");
  assert.ok(!clean.includes("owner@example.com"), "email leaked");
});

test("ComposioMcpClient keeps apiKey in an uninspectable private field (#apiKey)", () => {
  const fakeKey = ["ck", "private_field_check_98765"].join("_");
  const client = new ComposioMcpClient(fakeKey);
  assert.deepEqual(Object.keys(client), []);
  assert.ok(!JSON.stringify(client).includes(fakeKey));
  assert.ok(!inspect(client, { showHidden: true, depth: 5 }).includes(fakeKey));
});

test("extractToolkitStatuses returns only toolkit slugs and connected booleans", () => {
  const sample = {
    data: {
      session_id: "secret_sess_123",
      toolkit_connection_statuses: [
        {
          toolkit: "twitter",
          has_active_connection: true,
          connected_account_id: "ca_private_1",
          redirect_url: "https://connect.composio.dev/link/abc",
          email: "user@example.com",
        },
        {
          toolkit_slug: "reddit",
          is_connected: false,
        },
      ],
    },
  };
  const statuses = extractToolkitStatuses(sample);
  assert.deepEqual(statuses, [
    { toolkit: "twitter", connected: true },
    { toolkit: "reddit", connected: false },
  ]);
  const serialized = JSON.stringify(statuses);
  assert.ok(!serialized.includes("ca_private_1"));
  assert.ok(!serialized.includes("user@example.com"));
  assert.ok(!serialized.includes("connect.composio.dev"));
});

test("summarizeExecution never leaks raw tokens or emails in failure reasons", () => {
  const fakeKey = ["ck", "exec_secret_55555"].join("_");
  const res = {
    text: JSON.stringify({
      successful: false,
      error: `Unauthorized for owner@example.com using ${fakeKey}`,
    }),
    parsed: null,
  };
  const out = summarizeExecution(res, fakeKey);
  assert.equal(out.ok, false);
  assert.ok(!out.summary.includes(fakeKey));
  assert.ok(!out.summary.includes("owner@example.com"));
});

test("filterSwishRankSites keeps only swishrank.com GSC properties and drops unrelated private sites", () => {
  const sample = {
    data: {
      siteEntry: [
        { siteUrl: "sc-domain:private-client.com", permissionLevel: "siteOwner" },
        { siteUrl: "https://swishrank.com/", permissionLevel: "siteOwner" },
        { siteUrl: "sc-domain:swishrank.com", permissionLevel: "siteOwner" },
        { siteUrl: "https://evil-swishrank.com/", permissionLevel: "siteOwner" },
      ],
    },
  };
  const kept = filterSwishRankSites(sample);
  assert.deepEqual(kept, [
    { siteUrl: "https://swishrank.com/", permissionLevel: "siteOwner" },
    { siteUrl: "sc-domain:swishrank.com", permissionLevel: "siteOwner" },
  ]);
  assert.ok(!JSON.stringify(kept).includes("private-client"));
  assert.ok(!JSON.stringify(kept).includes("evil-swishrank"));
});
