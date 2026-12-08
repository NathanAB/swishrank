import { test } from "node:test";
import assert from "node:assert/strict";
import { inspect } from "node:util";
import {
  ComposioMcpClient,
  SWISHRANK_POSTHOG_TOKEN,
  extractAccountCandidates,
  extractHogQlTable,
  extractRedditPostMetrics,
  extractRedditTopComments,
  extractToolSchemas,
  extractToolkitStatuses,
  filterSwishRankPostHogProject,
  filterSwishRankSites,
  parseMcpBody,
  redactSecrets,
  summarizeExecution,
  unwrapToolResult,
} from "./composio.ts";

test("parseMcpBody handles both plain JSON and SSE text/event-stream responses", () => {
  const json = parseMcpBody(
    '{"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"COMPOSIO_SEARCH_TOOLS"}]}}',
    "application/json",
  );
  assert.deepEqual(
    (json.result as { tools: { name: string }[] }).tools[0].name,
    "COMPOSIO_SEARCH_TOOLS",
  );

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
  assert.ok(
    !clean.includes("connect.composio.dev"),
    "composio auth URL leaked",
  );
  assert.ok(!clean.includes("owner@example.com"), "email leaked");
});

test("ComposioMcpClient never exposes apiKey through JSON serialization or inspection", () => {
  const fakeKey = ["ck", "private_field_check_98765"].join("_");
  const client = new ComposioMcpClient(fakeKey);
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
        {
          siteUrl: "sc-domain:private-client.com",
          permissionLevel: "siteOwner",
        },
        { siteUrl: "https://swishrank.com/", permissionLevel: "siteOwner" },
        { siteUrl: "sc-domain:swishrank.com", permissionLevel: "siteOwner" },
        {
          siteUrl: "https://evil-swishrank.com/",
          permissionLevel: "siteOwner",
        },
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

test("filterSwishRankPostHogProject matches strictly by SwishRank token or name and ignores unrelated projects", () => {
  const sample = {
    data: {
      results: [
        {
          id: 101,
          name: "Private SaaS App",
          api_token: "phc_private_other_123",
        },
        {
          id: 202,
          name: "Default project",
          api_token: SWISHRANK_POSTHOG_TOKEN,
        },
        { id: 303, name: "Another Private Org", api_token: "phc_other_999" },
      ],
    },
  };
  const hit = filterSwishRankPostHogProject(sample);
  assert.deepEqual(hit, { id: "202", matchedBy: "token" });

  const nameOnly = {
    results: [
      { id: 404, name: "SwishRank Prod" },
      { id: 505, name: "Secret Project" },
    ],
  };
  assert.deepEqual(filterSwishRankPostHogProject(nameOnly), {
    id: "404",
    matchedBy: "name",
  });
  assert.equal(
    filterSwishRankPostHogProject({
      results: [{ id: 606, name: "Unrelated" }],
    }),
    null,
  );
});

test("extractHogQlTable, extractRedditPostMetrics, extractRedditTopComments, and extractToolSchemas parse real shapes", () => {
  const hog = extractHogQlTable({
    data: {
      columns: ["day", "views", "visitors"],
      results: [["2026-12-02", 420, 180]],
    },
  });
  assert.deepEqual(hog, {
    columns: ["day", "views", "visitors"],
    results: [["2026-12-02", 420, 180]],
  });

  const redditPayload = [
    {
      data: {
        children: [
          {
            data: {
              id: "1ybbtqh",
              subreddit: "nba",
              title: "[OC] Injury report study",
              score: 142,
              upvote_ratio: 0.94,
              num_comments: 39,
              removed_by_category: null,
              locked: false,
              permalink: "/r/nba/comments/1ybbtqh/oc/",
            },
          },
        ],
      },
    },
    {
      data: {
        children: [
          {
            data: {
              id: "c1",
              author: "private_user_name",
              score: 45,
              body: "Great analysis on LeBron questionable!",
            },
          },
          {
            data: {
              id: "c2",
              author: "another_user",
              score: 12,
              body: "[deleted]",
            },
          },
        ],
      },
    },
  ];
  const metrics = extractRedditPostMetrics(redditPayload, "1ybbtqh");
  assert.equal(metrics?.score, 142);
  assert.equal(metrics?.numComments, 39);
  assert.equal(metrics?.removedByCategory, null);

  const comments = extractRedditTopComments(redditPayload, 5);
  assert.deepEqual(comments, [
    {
      thingId: "t1_c1",
      score: 45,
      snippet: "Great analysis on LeBron questionable!",
    },
  ]);
  assert.ok(!JSON.stringify(comments).includes("private_user_name"));

  const schemas = extractToolSchemas(
    {
      data: {
        tool_schemas: {
          POSTHOG_CREATE_QUERY_IN_PROJECT_BY_ID: {
            input_schema: {
              required: ["project_id"],
              properties: {
                project_id: { type: "string" },
                query: { type: "object" },
              },
            },
          },
        },
      },
    },
    ["POSTHOG_CREATE_QUERY_IN_PROJECT_BY_ID"],
  );
  assert.deepEqual(schemas, {
    POSTHOG_CREATE_QUERY_IN_PROJECT_BY_ID: {
      required: ["project_id"],
      props: { project_id: "string", query: "object" },
    },
  });
});

test("extractAccountCandidates parses multi-account disambiguation text and redactSecrets scrubs it", () => {
  const err = `Multiple posthog accounts connected. Specify which to use via the 'account' field:\n- "private_acct" (ca_secret123456)\n- "swish_acct" (ca_swish999999)`;
  const cands = extractAccountCandidates({ error: err }, err, "posthog");
  assert.ok(cands.includes("private_acct"));
  assert.ok(cands.includes("ca_secret123456"));
  assert.ok(cands.includes("swish_acct"));
  const scrubbed = redactSecrets(err);
  assert.ok(!scrubbed.includes("private_acct"));
  assert.ok(!scrubbed.includes("ca_secret123456"));
  assert.ok(!scrubbed.includes("swish_acct"));
});
