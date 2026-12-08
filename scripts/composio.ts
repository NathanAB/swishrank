// Zero-dependency Streamable HTTP MCP client for Composio Connect (https://connect.composio.dev/mcp).
// Security model (public repo):
//   - COMPOSIO_API_KEY is read ONLY from env (never CLI args), held in an ES private field (#apiKey)
//     invisible to JSON.stringify / Object.keys / util.inspect, and NEVER printed.
//   - Every log line and thrown error passes through redactSecrets() to strip keys, tokens,
//     session/account IDs, OAuth redirect URLs, and email addresses before reaching stdout/stderr.
//   - Google Search Console and PostHog outputs are filtered strictly to swishrank.com / SwishRank's
//     public project token (never printing any other websites, organizations, or projects).
//
// CLI usage:
//   node scripts/composio.ts status
//   node scripts/composio.ts schemas --tool=SLUG1,SLUG2
//   node scripts/composio.ts gsc-report [--inspect=/today/,/injury-report/]
//   node scripts/composio.ts gsc-sitemap [--dry-run]
//   node scripts/composio.ts posthog-report
//   node scripts/composio.ts reddit-check [--args='{"posts":[{"subreddit":"nba","id":"1ybbtqh"}]}']
//   node scripts/composio.ts daily-report
//   node scripts/composio.ts reddit-rules [--args='{"subreddits":["nba","fantasybball"]}']
//   node scripts/composio.ts reddit-post --args='{"subreddit":"nba","title":"...","text":"...","flair_id":"..."}' [--dry-run]
//   node scripts/composio.ts post-today [--dry-run]
//   node scripts/composio.ts exec --tool=<TOOL_SLUG> --args='<JSON>' [--dry-run]
import { pathToFileURL } from "node:url";

export const COMPOSIO_MCP_URL = "https://connect.composio.dev/mcp";
const SAFE_TOOL_SLUG = /^[A-Z][A-Z0-9_]{2,80}$/;

type JsonRpcResponse = {
  jsonrpc?: string;
  id?: number | string | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
};

/** Scrubs API keys, bearer tokens, Composio auth URLs, session IDs, and emails from log/error text. */
export function redactSecrets(input: string, secret?: string): string {
  let out = input;
  if (secret && secret.length >= 4) {
    const variants = [
      secret,
      encodeURIComponent(secret),
      Buffer.from(secret, "utf8").toString("base64"),
    ];
    for (const v of variants) {
      if (v.length >= 4) out = out.split(v).join("[REDACTED]");
    }
  }
  out = out
    .replace(/\b(?:ck|ak|sk|ca)_[A-Za-z0-9._-]{6,}\b/g, "[REDACTED_KEY]")
    .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, "[REDACTED_AUTH]")
    .replace(
      /https?:\/\/[^\s"'<>]*composio\.dev[^\s"'<>]*/gi,
      "[REDACTED_COMPOSIO_URL]",
    )
    .replace(
      /(Specify which to use via the 'account' field:)[\s\S]*/gi,
      "$1 [REDACTED_ACCOUNTS]",
    )
    .replace(
      /("?(?:x-consumer-api-key|x-api-key|authorization|access_token|refresh_token|id_token|api_key|apikey|client_secret|session_id|connected_account_id|redirect_url|auth_url|oauth_token|token|secret|password)"?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s"',}\]]+)/gi,
      '$1"[REDACTED]"',
    )
    .replace(
      /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
      "[REDACTED_EMAIL]",
    );
  return out;
}

/** Parses either a plain JSON response or an SSE (text/event-stream) payload from an MCP server. */
export function parseMcpBody(text: string, contentType = ""): JsonRpcResponse {
  const trimmed = text.trim();
  if (!trimmed) return {};
  if (
    contentType.includes("text/event-stream") ||
    trimmed.startsWith("event:") ||
    trimmed.startsWith("data:")
  ) {
    const messages: JsonRpcResponse[] = [];
    let buf: string[] = [];
    const flush = () => {
      if (!buf.length) return;
      const raw = buf.join("\n").trim();
      buf = [];
      if (!raw || raw === "[DONE]") return;
      try {
        messages.push(JSON.parse(raw) as JsonRpcResponse);
      } catch {
        // Ignore non-JSON SSE keepalives.
      }
    };
    for (const line of trimmed.split(/\r?\n/)) {
      if (line === "") flush();
      else if (line.startsWith("data:")) buf.push(line.slice(5).trimStart());
    }
    flush();
    return (
      messages.find((m) => m.result !== undefined || m.error !== undefined) ??
      messages.at(-1) ??
      {}
    );
  }
  return JSON.parse(trimmed) as JsonRpcResponse;
}

/** Extracts text or JSON data from an MCP tools/call result object. */
export function unwrapToolResult(result: unknown): {
  text: string;
  parsed: unknown;
} {
  if (typeof result !== "object" || result === null)
    return { text: String(result ?? ""), parsed: result };
  const rec = result as {
    content?: { type?: string; text?: string }[];
    structuredContent?: unknown;
  };
  if (rec.structuredContent !== undefined) {
    return {
      text: JSON.stringify(rec.structuredContent),
      parsed: rec.structuredContent,
    };
  }
  const text = (rec.content ?? [])
    .map((c) => c.text ?? "")
    .filter(Boolean)
    .join("\n");
  try {
    return { text, parsed: JSON.parse(text) };
  } catch {
    return { text, parsed: text };
  }
}

/** Filters Google Search Console site entries strictly to swishrank.com so unrelated sites never appear in public logs. */
export function filterSwishRankSites(
  parsed: unknown,
): { siteUrl: string; permissionLevel?: string }[] {
  const out: { siteUrl: string; permissionLevel?: string }[] = [];
  const seen = new Set<string>();
  const visit = (node: unknown, depth = 0): void => {
    if (depth > 8 || !node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    const rec = node as Record<string, unknown>;
    const siteUrl =
      typeof rec.siteUrl === "string"
        ? rec.siteUrl
        : typeof rec.site_url === "string"
          ? rec.site_url
          : null;
    if (
      siteUrl &&
      /(?:^sc-domain:|https?:\/\/(?:www\.)?)swishrank\.com/i.test(siteUrl) &&
      !seen.has(siteUrl)
    ) {
      seen.add(siteUrl);
      out.push({
        siteUrl,
        ...(typeof rec.permissionLevel === "string"
          ? { permissionLevel: rec.permissionLevel }
          : {}),
      });
    }
    for (const val of Object.values(rec)) visit(val, depth + 1);
  };
  visit(parsed);
  return out;
}

/** Extracts ONLY safe { toolkit, connected } pairs (never account IDs, emails, or redirect URLs). */
export function extractToolkitStatuses(
  parsed: unknown,
): { toolkit: string; connected: boolean }[] {
  const seen = new Map<string, boolean>();
  const visit = (node: unknown, depth = 0): void => {
    if (depth > 8 || !node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    const rec = node as Record<string, unknown>;
    const slug =
      typeof rec.toolkit === "string"
        ? rec.toolkit
        : typeof rec.toolkit_slug === "string"
          ? rec.toolkit_slug
          : typeof rec.app === "string"
            ? rec.app
            : null;
    if (slug && /^[a-z0-9_-]{2,40}$/i.test(slug)) {
      const hasConnField =
        "has_active_connection" in rec ||
        "active_connection" in rec ||
        "is_connected" in rec ||
        "connected" in rec ||
        "status" in rec;
      if (hasConnField) {
        const connected =
          rec.has_active_connection === true ||
          rec.active_connection === true ||
          rec.is_connected === true ||
          rec.connected === true ||
          String(rec.status ?? "").toUpperCase() === "ACTIVE";
        seen.set(
          slug.toLowerCase(),
          Boolean(seen.get(slug.toLowerCase()) || connected),
        );
      }
    }
    for (const val of Object.values(rec)) visit(val, depth + 1);
  };
  visit(parsed);
  return [...seen.entries()].map(([toolkit, connected]) => ({
    toolkit,
    connected,
  }));
}

/** Public PostHog project ingestion token from src/components/PostHog.astro (used strictly to identify SwishRank's own project). */
export const SWISHRANK_POSTHOG_TOKEN =
  "phc_y8L9yxguhk9NucrNxFDTRfZ9fcCyrktNjZQnJpGDah6F";

/** Filters PostHog project listings strictly to SwishRank's project so unrelated orgs/projects never appear in public logs. */
export function filterSwishRankPostHogProject(
  parsed: unknown,
  publicToken = SWISHRANK_POSTHOG_TOKEN,
): { id: string; matchedBy: "token" | "name" } | null {
  let byName: { id: string; matchedBy: "name" } | null = null;
  let byToken: { id: string; matchedBy: "token" } | null = null;
  const visit = (node: unknown, depth = 0): void => {
    if (depth > 10 || !node || typeof node !== "object" || byToken) return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    const rec = node as Record<string, unknown>;
    const rawId = rec.id ?? rec.project_id ?? rec.team_id;
    const id =
      typeof rawId === "number" ||
      (typeof rawId === "string" && /^\d+$/.test(rawId))
        ? String(rawId)
        : null;
    if (id) {
      if (typeof rec.api_token === "string" && rec.api_token === publicToken) {
        byToken = { id, matchedBy: "token" };
        return;
      }
      if (
        !byName &&
        typeof rec.name === "string" &&
        /\bswishrank\b/i.test(rec.name)
      ) {
        byName = { id, matchedBy: "name" };
      }
    }
    for (const val of Object.values(rec)) visit(val, depth + 1);
  };
  visit(parsed);
  return byToken ?? byName;
}

/** Extracts { columns, results } from a PostHog Query API / HogQL response. */
export function extractHogQlTable(
  parsed: unknown,
): { columns: string[]; results: unknown[][] } | null {
  const visit = (
    node: unknown,
    depth = 0,
  ): { columns: string[]; results: unknown[][] } | null => {
    if (depth > 8 || !node || typeof node !== "object") return null;
    if (Array.isArray(node)) {
      for (const item of node) {
        const hit = visit(item, depth + 1);
        if (hit) return hit;
      }
      return null;
    }
    const rec = node as Record<string, unknown>;
    if (Array.isArray(rec.results) && Array.isArray(rec.columns)) {
      return {
        columns: rec.columns.map((c) => String(c)),
        results: rec.results.filter(Array.isArray) as unknown[][],
      };
    }
    for (const val of Object.values(rec)) {
      const hit = visit(val, depth + 1);
      if (hit) return hit;
    }
    return null;
  };
  return visit(parsed);
}

/** Extracts ONLY public aggregate metrics for a Reddit post (never user emails or private tokens). */
export function extractRedditPostMetrics(
  parsed: unknown,
  expectedId?: string,
): {
  id: string;
  subreddit: string;
  title: string;
  score: number;
  upvoteRatio: number | null;
  numComments: number;
  removedByCategory: string | null;
  locked: boolean;
  permalink: string;
} | null {
  let best: ReturnType<typeof extractRedditPostMetrics> = null;
  const visit = (node: unknown, depth = 0): void => {
    if (depth > 12 || !node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    const rec = node as Record<string, unknown>;
    const id = typeof rec.id === "string" ? rec.id : null;
    const hasPostFields =
      typeof rec.score === "number" &&
      (typeof rec.num_comments === "number" ||
        typeof rec.upvote_ratio === "number" ||
        typeof rec.title === "string");
    if (
      id &&
      hasPostFields &&
      (!expectedId || id === expectedId || rec.name === `t3_${expectedId}`)
    ) {
      const cand = {
        id,
        subreddit: String(rec.subreddit ?? "?"),
        title: String(rec.title ?? "").slice(0, 120),
        score: rec.score as number,
        upvoteRatio:
          typeof rec.upvote_ratio === "number" ? rec.upvote_ratio : null,
        numComments:
          typeof rec.num_comments === "number" ? rec.num_comments : 0,
        removedByCategory:
          typeof rec.removed_by_category === "string"
            ? rec.removed_by_category
            : null,
        locked: rec.locked === true,
        permalink: typeof rec.permalink === "string" ? rec.permalink : "",
      };
      if (!best || (expectedId && cand.id === expectedId)) best = cand;
    }
    for (const val of Object.values(rec)) visit(val, depth + 1);
  };
  visit(parsed);
  return best;
}

/** Extracts top public comment snippets (thingId + score + redacted text, no usernames) from a Reddit comments payload. */
export function extractRedditTopComments(
  parsed: unknown,
  limit = 20,
): { thingId: string; score: number; snippet: string }[] {
  const seen = new Set<string>();
  const comments: { thingId: string; score: number; snippet: string }[] = [];
  const visit = (node: unknown, depth = 0): void => {
    if (depth > 14 || !node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    const rec = node as Record<string, unknown>;
    if (
      typeof rec.body === "string" &&
      typeof rec.score === "number" &&
      typeof rec.title !== "string"
    ) {
      const rawId =
        typeof rec.name === "string"
          ? rec.name
          : typeof rec.id === "string"
            ? `t1_${rec.id}`
            : "";
      const cid = rawId || rec.body.slice(0, 40);
      const clean = rec.body.replace(/\s+/g, " ").trim();
      if (
        clean &&
        clean !== "[deleted]" &&
        clean !== "[removed]" &&
        !seen.has(cid)
      ) {
        seen.add(cid);
        comments.push({
          thingId: rawId || "?",
          score: rec.score,
          snippet: clean.slice(0, 180),
        });
      }
    }
    for (const val of Object.values(rec)) visit(val, depth + 1);
  };
  visit(parsed);
  return comments.sort((a, b) => b.score - a.score).slice(0, limit);
}

/** Extracts parameter schemas keyed by uppercase tool slug from Composio GET_TOOL_SCHEMAS or SEARCH_TOOLS payloads. */
export function extractToolSchemas(
  parsed: unknown,
  wantedSlugs?: string[],
): Record<string, { required: string[]; props: Record<string, string> }> {
  const wanted = wantedSlugs?.length ? new Set(wantedSlugs) : null;
  const summaries: Record<
    string,
    { required: string[]; props: Record<string, string> }
  > = {};
  const recordSchema = (slug: string, schema: unknown) => {
    if (!SAFE_TOOL_SLUG.test(slug)) return;
    if (wanted && !wanted.has(slug)) return;
    if (!schema || typeof schema !== "object") return;
    const s = schema as {
      required?: unknown;
      properties?: Record<string, { type?: unknown }>;
    };
    if (!s.properties || typeof s.properties !== "object") return;
    const props: Record<string, string> = {};
    for (const [k, v] of Object.entries(s.properties))
      props[k] = String(v?.type ?? "any");
    summaries[slug] = {
      required: Array.isArray(s.required) ? s.required.map(String) : [],
      props,
    };
  };
  const visit = (node: unknown, depth = 0): void => {
    if (depth > 10 || !node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    const rec = node as Record<string, unknown>;
    const slug =
      typeof rec.slug === "string"
        ? rec.slug
        : typeof rec.tool_slug === "string"
          ? rec.tool_slug
          : typeof rec.name === "string"
            ? rec.name
            : null;
    const schema =
      rec.input_schema ??
      rec.input_parameters ??
      rec.inputSchema ??
      rec.parameters;
    if (slug && schema) recordSchema(slug, schema);
    for (const [key, val] of Object.entries(rec)) {
      if (SAFE_TOOL_SLUG.test(key) && val && typeof val === "object") {
        const inner = val as Record<string, unknown>;
        recordSchema(
          key,
          inner.input_schema ??
            inner.input_parameters ??
            inner.inputSchema ??
            inner.parameters ??
            inner,
        );
      }
      visit(val, depth + 1);
    }
  };
  visit(parsed);
  return summaries;
}

/** Walks a parsed MCP tool response to locate the first array under any of the candidate key names. */
function findNestedArray(
  parsed: unknown,
  keys: string[],
  depth = 0,
): unknown[] {
  if (depth > 8 || !parsed || typeof parsed !== "object") return [];
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      const found = findNestedArray(item, keys, depth + 1);
      if (found.length) return found;
    }
    return [];
  }
  const rec = parsed as Record<string, unknown>;
  for (const k of keys) {
    if (Array.isArray(rec[k])) return rec[k] as unknown[];
  }
  for (const val of Object.values(rec)) {
    const found = findNestedArray(val, keys, depth + 1);
    if (found.length) return found;
  }
  return [];
}

/** Extracts the session_id from a COMPOSIO_SEARCH_TOOLS result in memory (never logged). */
function extractSessionId(rawText: string): string | undefined {
  return /"session_id"\s*:\s*"([^"]+)"/.exec(rawText)?.[1];
}

export type McpTool = {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
};

export class ComposioMcpClient {
  #apiKey: string;
  #endpoint: string;
  #sessionId: string | null = null;
  #nextId = 1;
  #cachedTools: McpTool[] | null = null;

  constructor(apiKey: string, endpoint = COMPOSIO_MCP_URL) {
    if (!apiKey) throw new Error("COMPOSIO_API_KEY is required");
    this.#apiKey = apiKey;
    this.#endpoint = endpoint;
  }

  async #rpc(
    method: string,
    params?: Record<string, unknown>,
    isNotification = false,
  ): Promise<unknown> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "x-consumer-api-key": this.#apiKey,
    };
    if (this.#sessionId) headers["mcp-session-id"] = this.#sessionId;

    const payload = isNotification
      ? { jsonrpc: "2.0", method, ...(params ? { params } : {}) }
      : {
          jsonrpc: "2.0",
          id: this.#nextId++,
          method,
          ...(params ? { params } : {}),
        };

    let res: Response;
    try {
      res = await fetch(this.#endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Composio MCP network error: ${redactSecrets(msg, this.#apiKey)}`,
      );
    }

    const sid = res.headers.get("mcp-session-id");
    if (sid) this.#sessionId = sid;

    const text = await res.text();
    if (!res.ok) {
      throw new Error(
        `Composio MCP HTTP ${res.status}: ${redactSecrets(text.slice(0, 200), this.#apiKey)}`,
      );
    }
    if (isNotification || res.status === 202) return undefined;

    const body = parseMcpBody(text, res.headers.get("content-type") ?? "");
    if (body.error) {
      throw new Error(
        `Composio MCP error ${body.error.code}: ${redactSecrets(body.error.message, this.#apiKey)}`,
      );
    }
    return body.result;
  }

  async initialize(): Promise<void> {
    await this.#rpc("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "swishrank-growth", version: "1.0.0" },
    });
    await this.#rpc("notifications/initialized", undefined, true).catch(
      () => {},
    );
  }

  async listTools(): Promise<McpTool[]> {
    if (this.#cachedTools) return this.#cachedTools;
    const res = (await this.#rpc("tools/list", {})) as
      { tools?: McpTool[] } | undefined;
    this.#cachedTools = res?.tools ?? [];
    return this.#cachedTools;
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
  ): Promise<{ text: string; parsed: unknown }> {
    const res = await this.#rpc("tools/call", { name, arguments: args });
    return unwrapToolResult(res);
  }

  /** Uses Composio Tool Router's search meta-tool to discover tools and active connection statuses. */
  async searchTools(
    queries: { use_case: string; known_fields?: string }[],
  ): Promise<{ text: string; parsed: unknown }> {
    const tools = await this.listTools();
    const search = tools.find((t) => /SEARCH_TOOLS/i.test(t.name));
    if (!search)
      return {
        text: "",
        parsed: { availableMetaTools: tools.map((t) => t.name) },
      };
    return this.callTool(search.name, { queries });
  }

  /** Fetches parameter schemas for specific Composio tool slugs. */
  async getToolSchemas(
    toolSlugs: string[],
    sessionId?: string,
  ): Promise<{ text: string; parsed: unknown }> {
    const tools = await this.listTools();
    const getter = tools.find((t) => /GET_TOOL_SCHEMAS/i.test(t.name));
    if (!getter) throw new Error("COMPOSIO_GET_TOOL_SCHEMAS not exposed");
    const args: Record<string, unknown> = { tool_slugs: toolSlugs };
    if (sessionId) args.session_id = sessionId;
    return this.callTool(getter.name, args);
  }

  /** Executes a Composio tool slug via COMPOSIO_MULTI_EXECUTE_TOOL (or direct MCP tool if exposed). */
  async execute(
    toolSlug: string,
    args: Record<string, unknown>,
    sessionId?: string,
    account?: string,
  ): Promise<{ text: string; parsed: unknown }> {
    if (!SAFE_TOOL_SLUG.test(toolSlug))
      throw new Error(`Invalid Composio tool slug: ${toolSlug}`);
    const tools = await this.listTools();
    const direct = tools.find((t) => t.name === toolSlug);
    if (direct) return this.callTool(direct.name, args);

    const multi = tools.find((t) => /MULTI_EXECUTE_TOOL/i.test(t.name));
    if (!multi)
      throw new Error(
        `Composio tool ${toolSlug} not found; meta-tools: ${tools.map((t) => t.name).join(", ")}`,
      );
    const topProps = ((
      multi.inputSchema as { properties?: Record<string, unknown> } | undefined
    )?.properties ?? {}) as Record<string, unknown>;
    const toolItemProps = ((
      topProps.tools as
        { items?: { properties?: Record<string, unknown> } } | undefined
    )?.items?.properties ?? {}) as Record<string, unknown>;
    const toolCall: Record<string, unknown> = {
      tool_slug: toolSlug,
      arguments: args,
    };
    const payload: Record<string, unknown> = { tools: [toolCall] };
    if (account) {
      if ("account" in toolItemProps || !("account" in topProps))
        toolCall.account = account;
      else payload.account = account;
    }
    if (sessionId) payload.session_id = sessionId;
    return this.callTool(multi.name, payload);
  }
}

/** Summarizes a tool execution result safely for public CI logs (no raw bodies, tokens, or PII). */
export function summarizeExecution(
  res: { text: string; parsed: unknown },
  apiKey?: string,
): { ok: boolean; summary: string } {
  const failed =
    /(?:unauthorized|not connected|invalid|failed|error_code|"error"\s*:\s*"[^"]+|isError":\s*true)/i.test(
      res.text,
    ) && !/"successful"\s*:\s*true/i.test(res.text);
  const idMatch =
    /"(?:id|post_id|tweet_id|draft_id|name)"\s*:\s*"([A-Za-z0-9_-]{3,40})"/.exec(
      res.text,
    );
  const urlMatch =
    /"url"\s*:\s*"(https:\/\/(?:www\.)?(?:reddit\.com|x\.com|swishrank\.com)[^"]{1,160})"/.exec(
      res.text,
    );
  const errMatch = /"(?:error|message|detail)"\s*:\s*"([^"]{1,180})"/.exec(
    res.text,
  );
  const parts = [`ok=${!failed}`];
  if (idMatch) parts.push(`id=${idMatch[1]}`);
  if (urlMatch) parts.push(`url=${urlMatch[1]}`);
  if (failed && errMatch)
    parts.push(`reason=${redactSecrets(errMatch[1], apiKey)}`);
  else if (failed)
    parts.push(
      `detail=${redactSecrets(res.text.replace(/\s+/g, " ").slice(0, 180), apiKey)}`,
    );
  return { ok: !failed, summary: parts.join(" ") };
}

/** Posts a short text update to X (Twitter) via Composio Tool Router. */
export async function postToXViaComposio(
  apiKey: string,
  text: string,
): Promise<{ ok: boolean; summary: string }> {
  const client = new ComposioMcpClient(apiKey);
  await client.initialize();
  const discovered = await client.searchTools([
    { use_case: "post a tweet on X Twitter" },
  ]);
  const sessionId = extractSessionId(discovered.text);
  const slugMatch =
    /"(TWITTER_CREATION_OF_A_POST|X_CREATE_POST|TWITTER_POST_TWEET)"/.exec(
      discovered.text,
    );
  const slug = slugMatch?.[1] ?? "TWITTER_CREATION_OF_A_POST";
  const res = await client.execute(
    slug,
    { text: text.slice(0, 280) },
    sessionId,
  );
  return summarizeExecution(res, apiKey);
}

/** Fetches live today.json from swishrank.com and builds clean 280-char X/social updates. */
export async function buildLiveTodayPost(
  baseUrl = "https://swishrank.com",
): Promise<string[]> {
  const res = await fetch(`${baseUrl}/api/today.json`);
  if (!res.ok)
    throw new Error(
      `Failed to fetch ${baseUrl}/api/today.json: HTTP ${res.status}`,
    );
  const data = (await res.json()) as {
    day: string | null;
    latestInjuryReportET: string | null;
    games: {
      away: { abbr: string; name: string; winProb: number };
      home: { abbr: string; name: string; winProb: number };
      lineupsEloEdge: number;
      maxStakeSwingPct: number;
    }[];
    injuries: {
      name: string;
      team: string;
      status: string;
      winSwingPct: number;
      teamWinProbIfIn: number;
      teamWinProbIfOut: number;
    }[];
  };

  if (!data.day || data.games.length === 0) return [];
  const pct = (p: number) => `${Math.round(p * 100)}%`;

  const topGames = [...data.games]
    .sort(
      (a, b) =>
        b.maxStakeSwingPct - a.maxStakeSwingPct ||
        Math.abs(b.lineupsEloEdge) - Math.abs(a.lineupsEloEdge),
    )
    .slice(0, 5);

  const lines1 = [
    `NBA win probabilities (${data.day}, ${data.games.length} games, lineup-adjusted Elo):`,
    ...topGames.map((g) => {
      const fav =
        g.home.winProb >= g.away.winProb
          ? `${g.home.abbr} ${pct(g.home.winProb)}`
          : `${g.away.abbr} ${pct(g.away.winProb)}`;
      const shift =
        Math.abs(Math.round(g.lineupsEloEdge)) >= 12
          ? ` (${g.lineupsEloEdge > 0 ? g.home.abbr : g.away.abbr} +${Math.abs(Math.round(g.lineupsEloEdge))} lineups)`
          : "";
      return `• ${g.away.abbr}@${g.home.abbr}: ${fav}${shift}`;
    }),
    `Full slate: ${baseUrl}/today/`,
  ];

  const posts = [lines1.join("\n").slice(0, 280)];

  const topInj = data.injuries.filter((i) => i.winSwingPct >= 2.5).slice(0, 4);
  if (topInj.length) {
    const lines2 = [
      `Biggest NBA injury-report win swings (${data.day}):`,
      ...topInj.map(
        (i) =>
          `• ${i.name} (${i.team}, ${i.status}): ±${i.winSwingPct.toFixed(1)}%`,
      ),
      `Live impact + Questionable history: ${baseUrl}/injury-report/`,
    ];
    posts.push(lines2.join("\n").slice(0, 280));
  }

  return posts;
}

/** Resolves the SwishRank siteUrl in Google Search Console (sc-domain:swishrank.com or https://swishrank.com/). */
async function resolveSwishRankGscSite(
  client: ComposioMcpClient,
  sessionId?: string,
): Promise<string> {
  const sitesRes = await client.execute(
    "GOOGLE_SEARCH_CONSOLE_LIST_SITES",
    {},
    sessionId,
  );
  const swishSites = filterSwishRankSites(sitesRes.parsed);
  if (swishSites.length) {
    console.log(
      "SwishRank GSC properties:",
      swishSites
        .map((s) => `${s.siteUrl} (${s.permissionLevel ?? "ok"})`)
        .join(", "),
    );
    // Prefer sc-domain property if present, else https://swishrank.com/
    const domainProp = swishSites.find((s) =>
      s.siteUrl.startsWith("sc-domain:"),
    );
    return (domainProp ?? swishSites[0]).siteUrl;
  }
  console.log(
    "No swishrank.com property returned by LIST_SITES; falling back to sc-domain:swishrank.com",
  );
  return "sc-domain:swishrank.com";
}

function isoDateDaysAgo(days: number): string {
  const d = new Date(Date.now() - days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

function isoHoursAgo(hours: number): string {
  return new Date(Date.now() - hours * 3_600_000).toISOString();
}

function cleanPath(raw: unknown): string {
  const s = String(raw ?? "/")
    .split("?")[0]
    .split("#")[0]
    .trim();
  return s || "/";
}

/** Collects candidate { id, organizationId } project refs strictly in memory (never logged). */
function extractCandidateProjects(
  parsed: unknown,
): { id: string; orgId?: string }[] {
  const out: { id: string; orgId?: string }[] = [];
  const seen = new Set<string>();
  const visit = (node: unknown, depth = 0): void => {
    if (depth > 10 || !node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    const rec = node as Record<string, unknown>;
    const rawId = rec.id ?? rec.project_id ?? rec.team_id;
    const id =
      typeof rawId === "number" ||
      (typeof rawId === "string" && /^\d+$/.test(rawId))
        ? String(rawId)
        : null;
    const orgId =
      typeof rec.organization_id === "string"
        ? rec.organization_id
        : typeof rec.organization === "string"
          ? rec.organization
          : undefined;
    // Heuristic: only collect objects that look like PostHog project/team entries.
    if (
      id &&
      !seen.has(id) &&
      ("name" in rec ||
        "api_token" in rec ||
        "organization_id" in rec ||
        "product_description" in rec)
    ) {
      seen.add(id);
      out.push({ id, orgId });
    }
    for (const val of Object.values(rec)) visit(val, depth + 1);
  };
  visit(parsed);
  return out;
}

/** Extracts connected account identifiers from Composio multi-account errors or search payloads (strictly in memory, never logged). */
export function extractAccountCandidates(
  parsed: unknown,
  rawText = "",
  toolkit = "posthog",
): string[] {
  const out: string[] = [];
  const add = (val: unknown) => {
    if (typeof val !== "string") return;
    const v = val.trim();
    if (v && v.length <= 120 && !out.includes(v)) out.push(v);
  };
  const scanText = (text: string) => {
    const idx = text.toLowerCase().indexOf("via the 'account' field");
    if (idx === -1) return;
    const tail = text.slice(idx).replace(/\\n/g, "\n").replace(/\\"/g, '"');
    for (const line of tail.split(/\r?\n/)) {
      const m = /^\s*[-*•]\s+(.+)$/.exec(line);
      if (!m) continue;
      const body = m[1].trim();
      const quoted =
        /^["'`]([^"'`]+)["'`]/.exec(body) ?? /["'`]([^"'`]+)["'`]/.exec(body);
      if (quoted) add(quoted[1]);
      const caMatch = /\b(ca_[A-Za-z0-9_-]{6,})\b/.exec(body);
      if (caMatch) add(caMatch[1]);
      const head = /^([^\s:()[\],"'`]+)/.exec(body);
      if (head) add(head[1]);
    }
  };
  const visit = (node: unknown, depth = 0, inToolkit = false): void => {
    if (depth > 10 || node == null) return;
    if (typeof node === "string") {
      if (node.toLowerCase().includes("via the 'account' field"))
        scanText(node);
      return;
    }
    if (typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1, inToolkit);
      return;
    }
    const rec = node as Record<string, unknown>;
    const slug = String(
      rec.toolkit ?? rec.toolkit_slug ?? rec.app ?? "",
    ).toLowerCase();
    const matchTk = inToolkit || slug === toolkit.toLowerCase();
    if (matchTk) {
      for (const key of [
        "account",
        "alias",
        "connected_account_id",
        "account_id",
      ])
        add(rec[key]);
      if (Array.isArray(rec.accounts)) {
        for (const a of rec.accounts) {
          if (typeof a === "string") add(a);
          else if (a && typeof a === "object") {
            const ar = a as Record<string, unknown>;
            for (const key of [
              "account",
              "alias",
              "name",
              "id",
              "connected_account_id",
            ])
              add(ar[key]);
          }
        }
      }
    }
    for (const val of Object.values(rec)) visit(val, depth + 1, matchTk);
  };
  visit(parsed);
  if (rawText) scanText(rawText);
  return out;
}

/** Runs SwishRank-only PostHog analytics (strictly filtered to SwishRank's public project token / host; never logs other projects/orgs/PII). */
async function runPostHogReport(
  client: ComposioMcpClient,
  apiKey: string,
): Promise<void> {
  const discovered = await client.searchTools([
    {
      use_case:
        "PostHog list all projects across organizations, retrieve user profile and team details, retrieve organization project details, create query in project by id with HogQL, list and filter project events",
    },
  ]);
  const sessionId = extractSessionId(discovered.text);

  const diag: string[] = [];
  const accountQueue: (string | undefined)[] = [undefined];
  const enqueueAccounts = (parsed: unknown, text: string) => {
    for (const acct of extractAccountCandidates(parsed, text, "posthog")) {
      if (!accountQueue.includes(acct)) accountQueue.push(acct);
    }
  };
  enqueueAccounts(discovered.parsed, discovered.text);

  let matched: {
    id: string;
    matchedBy: "token" | "name" | "host";
    account?: string;
  } | null = null;
  let accountsChecked = 0;

  // Resolve SwishRank's own project strictly in memory (never log account names/IDs or unrelated orgs/projects/tokens).
  for (let idx = 0; idx < accountQueue.length && idx < 10 && !matched; idx++) {
    const account = accountQueue[idx];
    if (account) accountsChecked++;
    const candidates = new Map<string, { id: string; orgId?: string }>();
    const addCandidates = (parsed: unknown) => {
      for (const c of extractCandidateProjects(parsed)) {
        if (!candidates.has(c.id)) candidates.set(c.id, c);
      }
    };

    const discoveryCalls: { slug: string; args: Record<string, unknown> }[] = [
      {
        slug: "POSTHOG_RETRIEVE_USER_PROFILE_AND_TEAM_DETAILS",
        args: { uuid: "@me" },
      },
      { slug: "POSTHOG_LIST_ALL_PROJECTS_ACROSS_ORGANIZATIONS", args: {} },
    ];
    for (const call of discoveryCalls) {
      try {
        const res = await client.execute(
          call.slug,
          call.args,
          sessionId,
          account,
        );
        enqueueAccounts(res.parsed, res.text);
        const summary = summarizeExecution(res, apiKey);
        if (!summary.ok && !/Multiple .* accounts connected/i.test(res.text)) {
          diag.push(`${call.slug}:${summary.summary}`);
        }
        const hit = filterSwishRankPostHogProject(res.parsed);
        addCandidates(res.parsed);
        if (hit) {
          matched = { ...hit, account };
          break;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        enqueueAccounts(null, msg);
        if (!/Multiple .* accounts connected/i.test(msg)) {
          diag.push(
            `${call.slug}:err(${redactSecrets(msg, apiKey).slice(0, 80)})`,
          );
        }
      }
    }

    // If project listing omitted api_token, inspect project details in memory.
    if (!matched && candidates.size > 0) {
      for (const cand of [...candidates.values()].slice(0, 8)) {
        if (!cand.orgId) continue;
        try {
          const det = await client.execute(
            "POSTHOG_RETRIEVE_ORGANIZATION_PROJECT_DETAILS",
            { id: Number(cand.id), organization_id: cand.orgId },
            sessionId,
            account,
          );
          const hit = filterSwishRankPostHogProject(det.parsed);
          if (hit) {
            matched = { ...hit, account };
            break;
          }
        } catch {
          // Continue to host check below.
        }
      }
    }

    // Strict host-verification match: verify which candidate project ingests swishrank.com events.
    if (!matched && candidates.size > 0) {
      for (const cand of [...candidates.values()].slice(0, 6)) {
        try {
          const probe = await client.execute(
            "POSTHOG_CREATE_QUERY_IN_PROJECT_BY_ID",
            {
              project_id: cand.id,
              query: {
                kind: "HogQLQuery",
                query:
                  "SELECT count() FROM events WHERE properties.$host LIKE '%swishrank.com%' AND timestamp >= now() - INTERVAL 30 DAY",
              },
            },
            sessionId,
            account,
          );
          const table = extractHogQlTable(probe.parsed);
          const cnt = Number(table?.results?.[0]?.[0] ?? 0);
          if (cnt > 0) {
            matched = { id: cand.id, matchedBy: "host", account };
            break;
          }
        } catch {
          // Continue checking remaining candidates.
        }
      }
    }
  }

  if (!matched) {
    console.log(
      `PostHog: could not match SwishRank project (accountsChecked=${accountsChecked}, diag=${diag.slice(0, 4).join(" | ") || "none"}).`,
    );
    return;
  }
  console.log(
    `PostHog: SwishRank project resolved (matched=${matched.matchedBy}, multiAccount=${Boolean(matched.account)})`,
  );

  const schemaRes = await client
    .getToolSchemas(
      [
        "POSTHOG_CREATE_QUERY_IN_PROJECT_BY_ID",
        "POSTHOG_LIST_AND_FILTER_PROJECT_EVENTS",
      ],
      sessionId,
    )
    .catch(() => ({ text: "", parsed: {} }));
  const schemas = {
    ...extractToolSchemas(discovered.parsed),
    ...extractToolSchemas(schemaRes.parsed),
  };
  const querySchema = schemas.POSTHOG_CREATE_QUERY_IN_PROJECT_BY_ID;
  const projectIdVal =
    querySchema?.props?.project_id === "integer"
      ? Number(matched.id)
      : matched.id;
  const hostFilter = "properties.$host LIKE '%swishrank.com%'";

  const hogQueries: { label: string; sql: string; cleanFirstCol?: boolean }[] =
    [
      {
        label: "PostHog Daily Pageviews (last 7d)",
        sql: `SELECT toDate(timestamp) AS day, count() AS views, uniq(distinct_id) AS visitors FROM events WHERE event = '$pageview' AND ${hostFilter} AND timestamp >= now() - INTERVAL 7 DAY GROUP BY day ORDER BY day DESC`,
      },
      {
        label: "PostHog Hourly Pageviews (last 36h ET)",
        sql: `SELECT formatDateTime(toStartOfHour(timestamp), '%Y-%m-%d %H:00') AS hour_et, count() AS views, uniq(distinct_id) AS visitors FROM events WHERE event = '$pageview' AND ${hostFilter} AND timestamp >= now() - INTERVAL 36 HOUR GROUP BY hour_et ORDER BY hour_et ASC`,
      },
      {
        label: "PostHog Top Pages (last 48h)",
        sql: `SELECT properties.$pathname AS path, count() AS views, uniq(distinct_id) AS visitors FROM events WHERE event = '$pageview' AND ${hostFilter} AND timestamp >= now() - INTERVAL 48 HOUR GROUP BY path ORDER BY views DESC LIMIT 15`,
        cleanFirstCol: true,
      },
      {
        label: "PostHog Top Landing Pages (last 48h)",
        sql: `SELECT entry_path, count() AS sessions, uniq(distinct_id) AS visitors FROM (SELECT properties.$session_id AS sid, any(distinct_id) AS distinct_id, argMin(properties.$pathname, timestamp) AS entry_path FROM events WHERE event = '$pageview' AND ${hostFilter} AND timestamp >= now() - INTERVAL 48 HOUR GROUP BY sid) GROUP BY entry_path ORDER BY sessions DESC LIMIT 15`,
        cleanFirstCol: true,
      },
      {
        label: "PostHog Returning Visitors (last 14d)",
        sql: `SELECT days_visited, count() AS visitors FROM (SELECT distinct_id, uniq(toDate(timestamp)) AS days_visited FROM events WHERE event = '$pageview' AND ${hostFilter} AND timestamp >= now() - INTERVAL 14 DAY GROUP BY distinct_id) GROUP BY days_visited ORDER BY days_visited ASC`,
      },
      {
        label: "PostHog Top Referrers (last 48h)",
        sql: `SELECT coalesce(nullIf(properties.$referring_domain, ''), '(direct)') AS ref, count() AS views, uniq(distinct_id) AS visitors FROM events WHERE event = '$pageview' AND ${hostFilter} AND timestamp >= now() - INTERVAL 48 HOUR GROUP BY ref ORDER BY views DESC LIMIT 15`,
      },
      {
        label: "PostHog Custom Events (last 48h)",
        sql: `SELECT event, count() AS total, uniq(distinct_id) AS users FROM events WHERE event NOT LIKE '$%' AND ${hostFilter} AND timestamp >= now() - INTERVAL 48 HOUR GROUP BY event ORDER BY total DESC LIMIT 15`,
      },
    ];

  let hogWorked = false;
  for (const q of hogQueries) {
    try {
      const res = await client.execute(
        "POSTHOG_CREATE_QUERY_IN_PROJECT_BY_ID",
        {
          project_id: projectIdVal,
          query: { kind: "HogQLQuery", query: q.sql },
        },
        sessionId,
        matched.account,
      );
      const table = extractHogQlTable(res.parsed);
      if (table) {
        hogWorked = true;
        console.log(`\n${q.label} (${table.results.length} rows):`);
        for (const row of table.results) {
          const k = q.cleanFirstCol ? cleanPath(row[0]) : String(row[0] ?? "?");
          const restCols = row
            .slice(1)
            .map((v) => String(v ?? 0))
            .join("  ");
          console.log(`  ${redactSecrets(k.padEnd(36), apiKey)} ${restCols}`);
        }
      } else if (!hogWorked) {
        console.log(
          `PostHog HogQL query note (${q.label}): ${summarizeExecution(res, apiKey).summary} schemaProps=${Object.keys(querySchema?.props ?? {}).join(",")}`,
        );
        break;
      }
    } catch (err) {
      console.log(
        `PostHog HogQL error (${q.label}): ${redactSecrets(err instanceof Error ? err.message : String(err), apiKey)}`,
      );
      break;
    }
  }

  // Fallback: pull recent events via POSTHOG_LIST_AND_FILTER_PROJECT_EVENTS and aggregate safely in memory.
  if (!hogWorked) {
    const eventsSchema = schemas.POSTHOG_LIST_AND_FILTER_PROJECT_EVENTS;
    const evProjId =
      eventsSchema?.props?.project_id === "integer"
        ? Number(matched.id)
        : matched.id;
    const evRes = await client.execute(
      "POSTHOG_LIST_AND_FILTER_PROJECT_EVENTS",
      { project_id: evProjId, after: isoHoursAgo(48), limit: 100 },
      sessionId,
      matched.account,
    );
    const events = findNestedArray(evRes.parsed, ["results", "events"]);
    if (!events.length) {
      console.log(
        `PostHog fallback events: 0 (${summarizeExecution(evRes, apiKey).summary})`,
      );
      return;
    }
    const byEvent = new Map<string, number>();
    const byPath = new Map<string, number>();
    const byRef = new Map<string, number>();
    const visitors = new Set<string>();
    for (const item of events) {
      if (!item || typeof item !== "object") continue;
      const e = item as {
        event?: string;
        distinct_id?: string;
        properties?: Record<string, unknown>;
      };
      const host = String(e.properties?.$host ?? "");
      if (host && !host.includes("swishrank.com")) continue;
      const name = String(e.event ?? "?");
      byEvent.set(name, (byEvent.get(name) ?? 0) + 1);
      if (e.distinct_id) visitors.add(e.distinct_id);
      if (name === "$pageview") {
        const p = cleanPath(e.properties?.$pathname);
        byPath.set(p, (byPath.get(p) ?? 0) + 1);
        const ref = String(e.properties?.$referring_domain || "(direct)");
        byRef.set(ref, (byRef.get(ref) ?? 0) + 1);
      }
    }
    console.log(
      `\nPostHog Recent Events Fallback (sample=${events.length}, uniqVisitors=${visitors.size}):`,
    );
    console.log(
      "  Events:",
      [...byEvent.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => `${k}=${v}`)
        .join(", "),
    );
    console.log(
      "  Top paths:",
      [...byPath.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([k, v]) => `${k}=${v}`)
        .join(", "),
    );
    console.log(
      "  Top referrers:",
      [...byRef.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([k, v]) => `${k}=${v}`)
        .join(", "),
    );
  }
}

/** Fetches live public metrics & top comment snippets for SwishRank Reddit posts. */
async function runRedditCheck(
  client: ComposioMcpClient,
  apiKey: string,
  posts: { subreddit: string; id: string }[],
): Promise<void> {
  const discovered = await client.searchTools([
    {
      use_case:
        "Reddit retrieve post details and retrieve post comments by post id",
    },
  ]);
  const sessionId = extractSessionId(discovered.text);
  const schemaRes = await client
    .getToolSchemas(
      ["REDDIT_RETRIEVE_REDDIT_POST", "REDDIT_RETRIEVE_POST_COMMENTS"],
      sessionId,
    )
    .catch(() => ({ text: "", parsed: {} }));
  const schemas = {
    ...extractToolSchemas(discovered.parsed),
    ...extractToolSchemas(schemaRes.parsed),
  };

  const buildArgs = (
    slug: string,
    post: { subreddit: string; id: string },
    withPrefix: boolean,
  ): Record<string, unknown> => {
    const props = Object.keys(schemas[slug]?.props ?? {});
    const val = withPrefix ? `t3_${post.id}` : post.id;
    if (!props.length) return { post_id: val, subreddit: post.subreddit };
    const args: Record<string, unknown> = {};
    for (const k of props) {
      if (k === "subreddit") args[k] = post.subreddit;
      else if (
        k === "post_id" ||
        k === "article" ||
        k === "id" ||
        k === "link_id" ||
        k === "thing_id"
      )
        args[k] = val;
    }
    if (!Object.keys(args).length) args.post_id = val;
    return args;
  };

  console.log("\nReddit Post Metrics:");
  for (const post of posts.slice(0, 6)) {
    let metrics: ReturnType<typeof extractRedditPostMetrics> = null;
    let comments: { thingId: string; score: number; snippet: string }[] = [];

    // Try REDDIT_RETRIEVE_POST_COMMENTS first because Reddit's comments endpoint returns BOTH live post metrics AND comments.
    for (const withPrefix of [false, true]) {
      try {
        const cRes = await client.execute(
          "REDDIT_RETRIEVE_POST_COMMENTS",
          buildArgs("REDDIT_RETRIEVE_POST_COMMENTS", post, withPrefix),
          sessionId,
        );
        const m = extractRedditPostMetrics(cRes.parsed, post.id);
        const c = extractRedditTopComments(cRes.parsed, 25);
        if (m) metrics = m;
        if (c.length) comments = c;
        if (metrics || comments.length) break;
      } catch {
        // Fallback to post endpoint below.
      }
    }

    if (!metrics) {
      for (const withPrefix of [false, true]) {
        try {
          const pRes = await client.execute(
            "REDDIT_RETRIEVE_REDDIT_POST",
            buildArgs("REDDIT_RETRIEVE_REDDIT_POST", post, withPrefix),
            sessionId,
          );
          const m = extractRedditPostMetrics(pRes.parsed, post.id);
          if (m) {
            metrics = m;
            break;
          }
          if (withPrefix) {
            console.log(
              `  r/${post.subreddit} (${post.id}): unavailable (${summarizeExecution(pRes, apiKey).summary})`,
            );
          }
        } catch (err) {
          if (withPrefix) {
            console.log(
              `  r/${post.subreddit} (${post.id}): error (${redactSecrets(err instanceof Error ? err.message : String(err), apiKey)})`,
            );
          }
        }
      }
    }

    if (metrics) {
      const ratio =
        metrics.upvoteRatio != null
          ? `${Math.round(metrics.upvoteRatio * 100)}%`
          : "?";
      const status = metrics.removedByCategory
        ? `REMOVED(${metrics.removedByCategory})`
        : metrics.locked
          ? "LOCKED"
          : "LIVE";
      console.log(
        `  r/${metrics.subreddit} (${metrics.id}) [${status}]: score=${metrics.score} upvote_ratio=${ratio} comments=${metrics.numComments}`,
      );
      if (comments.length) {
        console.log(
          `  Top comments on r/${metrics.subreddit} (${metrics.id}):`,
        );
        for (const c of comments.slice(0, 20)) {
          console.log(
            `    [${c.score}] (${c.thingId}) ${redactSecrets(c.snippet, apiKey)}`,
          );
        }
      }
    }
  }
}

async function main() {
  const [argCmd, ...rest] = process.argv.slice(2);
  const cmd = argCmd || process.env.COMPOSIO_ACTION || "status";
  const dryRun =
    rest.includes("--dry-run") || process.env.COMPOSIO_DRY_RUN === "true";
  const flag = (name: string) =>
    rest
      .find((a) => a.startsWith(`--${name}=`))
      ?.split("=")
      .slice(1)
      .join("=");

  // Read secret strictly from env and immediately clear it from process.env so child processes/dumps can't see it.
  const apiKey = process.env.COMPOSIO_API_KEY ?? "";
  delete process.env.COMPOSIO_API_KEY;

  if (cmd === "post-today" && dryRun) {
    const posts = await buildLiveTodayPost(
      flag("base") ?? "https://swishrank.com",
    );
    console.log("DRY RUN — posts:");
    posts.forEach((p, i) =>
      console.log(`\n--- Post ${i + 1} (${p.length} chars) ---\n${p}`),
    );
    return;
  }

  try {
    const client = new ComposioMcpClient(apiKey);
    await client.initialize();

    if (cmd === "status") {
      const tools = await client.listTools();
      console.log(
        "Composio MCP connected. Meta-tools exposed:",
        tools.map((t) => t.name).join(", "),
      );
      const res = await client.searchTools([
        { use_case: "post tweet on X Twitter" },
        { use_case: "submit post on Reddit" },
        {
          use_case:
            "Google Search Console submit sitemap and inspect search analytics",
        },
        { use_case: "create Gmail draft" },
        { use_case: "post message on Bluesky, Discord, Threads, or LinkedIn" },
        { use_case: "query PostHog or Google Analytics traffic metrics" },
        {
          use_case:
            "manage Cloudflare DNS or pages or newsletter on Substack or Beehiiv",
        },
      ]);
      const statuses = extractToolkitStatuses(res.parsed);
      const slugs = [
        ...new Set(
          [
            ...res.text.matchAll(
              /"(?:tool_slug|slug|name)"\s*:\s*"([A-Z][A-Z0-9_]{3,60})"/g,
            ),
          ].map((m) => m[1]),
        ),
      ].slice(0, 50);
      console.log(
        "Toolkit connection statuses:",
        statuses.length
          ? statuses
              .map(
                (s) =>
                  `${s.toolkit}:${s.connected ? "connected" : "not_connected"}`,
              )
              .join(", ")
          : "(none returned)",
      );
      console.log("Discovered tool slugs:", slugs.join(", ") || "(none)");
      return;
    }

    if (cmd === "schemas") {
      const rawSlugs = (flag("tool") ?? process.env.COMPOSIO_TOOL_SLUG ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (!rawSlugs.length || rawSlugs.some((s) => !SAFE_TOOL_SLUG.test(s))) {
        throw new Error(
          "Provide comma-separated uppercase tool slugs via --tool / COMPOSIO_TOOL_SLUG",
        );
      }
      const discovered = await client.searchTools([
        { use_case: rawSlugs.join(" ") },
      ]);
      const sessionId = extractSessionId(discovered.text);
      const res = await client.getToolSchemas(rawSlugs, sessionId);
      const summaries = {
        ...extractToolSchemas(discovered.parsed, rawSlugs),
        ...extractToolSchemas(res.parsed, rawSlugs),
      };
      console.log(
        "Tool schemas:",
        redactSecrets(JSON.stringify(summaries), apiKey),
      );
      return;
    }

    if (cmd === "posthog-report") {
      await runPostHogReport(client, apiKey);
      return;
    }

    if (cmd === "reddit-check") {
      const args = JSON.parse(
        flag("args") ?? process.env.COMPOSIO_ARGS_JSON ?? "{}",
      ) as {
        posts?: { subreddit: string; id: string }[];
      };
      const posts =
        Array.isArray(args.posts) && args.posts.length
          ? args.posts
          : [
              { subreddit: "nbadiscussion", id: "1ybbsbk" },
              { subreddit: "nba", id: "1ybbtqh" },
            ];
      await runRedditCheck(client, apiKey, posts);
      return;
    }

    if (cmd === "daily-report") {
      const args = JSON.parse(
        flag("args") ?? process.env.COMPOSIO_ARGS_JSON ?? "{}",
      ) as {
        posts?: { subreddit: string; id: string }[];
      };
      const posts =
        Array.isArray(args.posts) && args.posts.length
          ? args.posts
          : [
              { subreddit: "nbadiscussion", id: "1ybbsbk" },
              { subreddit: "nba", id: "1ybbtqh" },
            ];
      await runPostHogReport(client, apiKey);
      await runRedditCheck(client, apiKey, posts);
      return;
    }

    if (cmd === "gsc-report") {
      const discovered = await client.searchTools([
        {
          use_case:
            "Google Search Console list sites, list sitemaps, query search analytics, inspect url",
        },
      ]);
      const sessionId = extractSessionId(discovered.text);
      const siteUrl = await resolveSwishRankGscSite(client, sessionId);

      // 1. Sitemaps
      const smRes = await client.execute(
        "GOOGLE_SEARCH_CONSOLE_LIST_SITEMAPS",
        { siteUrl },
        sessionId,
      );
      const sitemaps = findNestedArray(smRes.parsed, ["sitemap", "sitemaps"]);
      console.log(
        "GSC Sitemaps:",
        sitemaps.length
          ? sitemaps
              .map((s) => {
                const r = s as Record<string, unknown>;
                return `${r.path ?? "?"} (submitted=${r.lastSubmitted ?? "?"}, errors=${r.errors ?? 0}, warnings=${r.warnings ?? 0})`;
              })
              .join(" | ")
          : `none (${summarizeExecution(smRes, apiKey).summary})`,
      );

      // 2. Top 25 Search Queries (last 28 days)
      const startDate = isoDateDaysAgo(30);
      const endDate = isoDateDaysAgo(2);
      const qRes = await client.execute(
        "GOOGLE_SEARCH_CONSOLE_SEARCH_ANALYTICS_QUERY",
        { siteUrl, startDate, endDate, dimensions: ["query"], rowLimit: 25 },
        sessionId,
      );
      const qRows = findNestedArray(qRes.parsed, ["rows"]);
      console.log(
        `GSC Top Queries (${startDate}..${endDate}, ${qRows.length} rows):`,
      );
      for (const row of qRows.slice(0, 25)) {
        const r = row as {
          keys?: string[];
          clicks?: number;
          impressions?: number;
          ctr?: number;
          position?: number;
        };
        console.log(
          `  ${(r.keys?.[0] ?? "").padEnd(42)} clicks=${r.clicks ?? 0} impr=${r.impressions ?? 0} ctr=${((r.ctr ?? 0) * 100).toFixed(1)}% pos=${(r.position ?? 0).toFixed(1)}`,
        );
      }

      // 3. Top 20 Pages (last 28 days)
      const pRes = await client.execute(
        "GOOGLE_SEARCH_CONSOLE_SEARCH_ANALYTICS_QUERY",
        { siteUrl, startDate, endDate, dimensions: ["page"], rowLimit: 20 },
        sessionId,
      );
      const pRows = findNestedArray(pRes.parsed, ["rows"]);
      console.log(
        `GSC Top Pages (${startDate}..${endDate}, ${pRows.length} rows):`,
      );
      for (const row of pRows.slice(0, 20)) {
        const r = row as {
          keys?: string[];
          clicks?: number;
          impressions?: number;
          ctr?: number;
          position?: number;
        };
        const p =
          (r.keys?.[0] ?? "").replace(/^https:\/\/swishrank\.com/i, "") || "/";
        console.log(
          `  ${p.padEnd(42)} clicks=${r.clicks ?? 0} impr=${r.impressions ?? 0} ctr=${((r.ctr ?? 0) * 100).toFixed(1)}% pos=${(r.position ?? 0).toFixed(1)}`,
        );
      }

      // 4. Optional URL inspections from args JSON {"inspect": ["/today/", ...]}
      const extraArgs = JSON.parse(
        flag("args") ?? process.env.COMPOSIO_ARGS_JSON ?? "{}",
      ) as { inspect?: string[] };
      if (Array.isArray(extraArgs.inspect)) {
        for (const pathPart of extraArgs.inspect.slice(0, 8)) {
          const inspectionUrl = pathPart.startsWith("http")
            ? pathPart
            : `https://swishrank.com${pathPart}`;
          const iRes = await client.execute(
            "GOOGLE_SEARCH_CONSOLE_INSPECT_URL",
            { siteUrl, inspectionUrl },
            sessionId,
          );
          const verdict =
            /"verdict"\s*:\s*"([^"]+)"/.exec(iRes.text)?.[1] ?? "?";
          const coverage =
            /"coverageState"\s*:\s*"([^"]+)"/.exec(iRes.text)?.[1] ?? "?";
          console.log(
            `GSC Inspect ${pathPart}: verdict=${verdict} coverage=${coverage}`,
          );
        }
      }
      return;
    }

    if (cmd === "gsc-sitemap") {
      const discovered = await client.searchTools([
        { use_case: "Google Search Console submit sitemap and list sites" },
      ]);
      const sessionId = extractSessionId(discovered.text);
      const siteUrl =
        flag("site") ?? (await resolveSwishRankGscSite(client, sessionId));
      const feedpath = "https://swishrank.com/sitemap-index.xml";
      if (dryRun) {
        console.log(`DRY RUN — would submit ${feedpath} to ${siteUrl}`);
        return;
      }
      const res = await client.execute(
        "GOOGLE_SEARCH_CONSOLE_SUBMIT_SITEMAP",
        { siteUrl, feedpath },
        sessionId,
      );
      console.log(
        `GSC sitemap submit (${siteUrl}):`,
        summarizeExecution(res, apiKey).summary,
      );
      return;
    }

    if (cmd === "reddit-rules") {
      const discovered = await client.searchTools([
        { use_case: "Reddit get subreddit rules and list post flairs" },
      ]);
      const sessionId = extractSessionId(discovered.text);
      const args = JSON.parse(
        flag("args") ?? process.env.COMPOSIO_ARGS_JSON ?? "{}",
      ) as { subreddits?: string[] };
      const subs =
        Array.isArray(args.subreddits) && args.subreddits.length
          ? args.subreddits
          : ["nba", "fantasybball", "nbadiscussion"];
      for (const subreddit of subs.slice(0, 5)) {
        const rulesRes = await client.execute(
          "REDDIT_GET_SUBREDDIT_RULES",
          { subreddit },
          sessionId,
        );
        const rules = findNestedArray(rulesRes.parsed, ["rules"]);
        console.log(`\nr/${subreddit} rules (${rules.length}):`);
        for (const r of rules.slice(0, 12)) {
          const rec = r as Record<string, unknown>;
          console.log(
            `  - ${redactSecrets(String(rec.short_name ?? rec.title ?? "?"), apiKey)}`,
          );
        }
        const flairRes = await client.execute(
          "REDDIT_LIST_SUBREDDIT_POST_FLAIRS",
          { subreddit },
          sessionId,
        );
        const flairs = findNestedArray(flairRes.parsed, [
          "flairs",
          "choices",
          "data",
        ]);
        console.log(
          `r/${subreddit} flairs:`,
          flairs.length
            ? flairs
                .slice(0, 15)
                .map((f) => {
                  const rec = f as Record<string, unknown>;
                  return `${String(rec.text ?? rec.flair_text ?? "?")} (${String(rec.id ?? rec.flair_template_id ?? "")})`;
                })
                .join(", ")
            : `(${summarizeExecution(flairRes, apiKey).summary})`,
        );
      }
      return;
    }

    if (cmd === "reddit-post") {
      const discovered = await client.searchTools([
        { use_case: "submit text post on Reddit" },
      ]);
      const sessionId = extractSessionId(discovered.text);
      const args = JSON.parse(
        flag("args") ?? process.env.COMPOSIO_ARGS_JSON ?? "{}",
      ) as Record<string, unknown>;
      if (dryRun) {
        console.log(
          "DRY RUN — reddit-post:",
          redactSecrets(
            JSON.stringify({
              subreddit: args.subreddit,
              title: args.title,
              flair_id: args.flair_id,
              kind: args.kind,
            }),
            apiKey,
          ),
        );
        return;
      }
      const res = await client.execute(
        "REDDIT_CREATE_REDDIT_POST",
        args,
        sessionId,
      );
      console.log(
        "Reddit post result:",
        summarizeExecution(res, apiKey).summary,
      );
      return;
    }

    if (cmd === "post-today") {
      const posts = await buildLiveTodayPost(
        flag("base") ?? "https://swishrank.com",
      );
      if (!posts.length) {
        console.log("No active games on today.json; skipping post.");
        return;
      }
      for (const [i, text] of posts.entries()) {
        const res = await postToXViaComposio(apiKey, text);
        console.log(`Post ${i + 1}: ${res.summary}`);
      }
      return;
    }

    if (cmd === "exec") {
      const tool = flag("tool") ?? process.env.COMPOSIO_TOOL_SLUG ?? "";
      const argsRaw = flag("args") ?? process.env.COMPOSIO_ARGS_JSON ?? "{}";
      if (!SAFE_TOOL_SLUG.test(tool))
        throw new Error(
          "A valid uppercase --tool / COMPOSIO_TOOL_SLUG is required",
        );
      const args = JSON.parse(argsRaw) as Record<string, unknown>;
      if (dryRun) {
        console.log(
          `DRY RUN — would execute ${tool} with argument keys: ${Object.keys(args).join(", ")}`,
        );
        return;
      }
      const discovered = await client.searchTools([{ use_case: tool }]);
      const sessionId = extractSessionId(discovered.text);
      const res = await client.execute(tool, args, sessionId);
      console.log(
        `Executed ${tool}: ${summarizeExecution(res, apiKey).summary}`,
      );
      return;
    }

    throw new Error(`Unknown command: ${cmd}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(redactSecrets(msg, apiKey));
    process.exit(1);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  void main();
}
