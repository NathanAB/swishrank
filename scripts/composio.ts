// Zero-dependency Streamable HTTP MCP client for Composio Connect (https://connect.composio.dev/mcp).
// Security model (public repo):
//   - COMPOSIO_API_KEY is read ONLY from env (never CLI args), held in an ES private field (#apiKey)
//     invisible to JSON.stringify / Object.keys / util.inspect, and NEVER printed.
//   - Every log line and thrown error passes through redactSecrets() to strip keys, tokens,
//     session/account IDs, OAuth redirect URLs, and email addresses before reaching stdout/stderr.
//
// CLI usage:
//   node scripts/composio.ts status
//   node scripts/composio.ts post-today [--dry-run]
//   node scripts/composio.ts gsc-sitemap [--dry-run]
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
    const variants = [secret, encodeURIComponent(secret), Buffer.from(secret, "utf8").toString("base64")];
    for (const v of variants) {
      if (v.length >= 4) out = out.split(v).join("[REDACTED]");
    }
  }
  out = out
    .replace(/\b(?:ck|ak|sk)_[A-Za-z0-9._-]{6,}\b/g, "[REDACTED_KEY]")
    .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, "[REDACTED_AUTH]")
    .replace(/https?:\/\/[^\s"'<>]*composio\.dev[^\s"'<>]*/gi, "[REDACTED_COMPOSIO_URL]")
    .replace(
      /("?(?:x-consumer-api-key|x-api-key|authorization|access_token|refresh_token|id_token|api_key|apikey|client_secret|session_id|connected_account_id|redirect_url|auth_url|oauth_token|token|secret|password)"?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s"',}\]]+)/gi,
      '$1"[REDACTED]"',
    )
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[REDACTED_EMAIL]");
  return out;
}

/** Parses either a plain JSON response or an SSE (text/event-stream) payload from an MCP server. */
export function parseMcpBody(text: string, contentType = ""): JsonRpcResponse {
  const trimmed = text.trim();
  if (!trimmed) return {};
  if (contentType.includes("text/event-stream") || trimmed.startsWith("event:") || trimmed.startsWith("data:")) {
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
    return messages.find((m) => m.result !== undefined || m.error !== undefined) ?? messages.at(-1) ?? {};
  }
  return JSON.parse(trimmed) as JsonRpcResponse;
}

/** Extracts text or JSON data from an MCP tools/call result object. */
export function unwrapToolResult(result: unknown): { text: string; parsed: unknown } {
  if (typeof result !== "object" || result === null) return { text: String(result ?? ""), parsed: result };
  const rec = result as { content?: { type?: string; text?: string }[]; structuredContent?: unknown };
  if (rec.structuredContent !== undefined) {
    return { text: JSON.stringify(rec.structuredContent), parsed: rec.structuredContent };
  }
  const text = (rec.content ?? []).map((c) => c.text ?? "").filter(Boolean).join("\n");
  try {
    return { text, parsed: JSON.parse(text) };
  } catch {
    return { text, parsed: text };
  }
}

/** Extracts ONLY safe { toolkit, connected } pairs (never account IDs, emails, or redirect URLs). */
export function extractToolkitStatuses(parsed: unknown): { toolkit: string; connected: boolean }[] {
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
        seen.set(slug.toLowerCase(), Boolean(seen.get(slug.toLowerCase()) || connected));
      }
    }
    for (const val of Object.values(rec)) visit(val, depth + 1);
  };
  visit(parsed);
  return [...seen.entries()].map(([toolkit, connected]) => ({ toolkit, connected }));
}

export type McpTool = { name: string; description?: string; inputSchema?: Record<string, unknown> };

export class ComposioMcpClient {
  #apiKey: string;
  #endpoint: string;
  #sessionId: string | null = null;
  #nextId = 1;

  constructor(apiKey: string, endpoint = COMPOSIO_MCP_URL) {
    if (!apiKey) throw new Error("COMPOSIO_API_KEY is required");
    this.#apiKey = apiKey;
    this.#endpoint = endpoint;
  }

  async #rpc(method: string, params?: Record<string, unknown>, isNotification = false): Promise<unknown> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "x-consumer-api-key": this.#apiKey,
    };
    if (this.#sessionId) headers["mcp-session-id"] = this.#sessionId;

    const payload = isNotification
      ? { jsonrpc: "2.0", method, ...(params ? { params } : {}) }
      : { jsonrpc: "2.0", id: this.#nextId++, method, ...(params ? { params } : {}) };

    let res: Response;
    try {
      res = await fetch(this.#endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Composio MCP network error: ${redactSecrets(msg, this.#apiKey)}`);
    }

    const sid = res.headers.get("mcp-session-id");
    if (sid) this.#sessionId = sid;

    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Composio MCP HTTP ${res.status}: ${redactSecrets(text.slice(0, 200), this.#apiKey)}`);
    }
    if (isNotification || res.status === 202) return undefined;

    const body = parseMcpBody(text, res.headers.get("content-type") ?? "");
    if (body.error) {
      throw new Error(`Composio MCP error ${body.error.code}: ${redactSecrets(body.error.message, this.#apiKey)}`);
    }
    return body.result;
  }

  async initialize(): Promise<void> {
    await this.#rpc("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "swishrank-growth", version: "1.0.0" },
    });
    await this.#rpc("notifications/initialized", undefined, true).catch(() => {});
  }

  async listTools(): Promise<McpTool[]> {
    const res = (await this.#rpc("tools/list", {})) as { tools?: McpTool[] } | undefined;
    return res?.tools ?? [];
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<{ text: string; parsed: unknown }> {
    const res = await this.#rpc("tools/call", { name, arguments: args });
    return unwrapToolResult(res);
  }

  /** Uses Composio Tool Router's search meta-tool to discover tools and active connection statuses. */
  async searchTools(queries: { use_case: string; known_fields?: string }[]): Promise<{ text: string; parsed: unknown }> {
    const tools = await this.listTools();
    const search = tools.find((t) => /SEARCH_TOOLS/i.test(t.name));
    if (!search) return { text: "", parsed: { availableMetaTools: tools.map((t) => t.name) } };
    return this.callTool(search.name, { queries });
  }

  /** Executes a Composio tool slug via COMPOSIO_MULTI_EXECUTE_TOOL (or direct MCP tool if exposed). */
  async execute(toolSlug: string, args: Record<string, unknown>, sessionId?: string): Promise<{ text: string; parsed: unknown }> {
    if (!SAFE_TOOL_SLUG.test(toolSlug)) throw new Error(`Invalid Composio tool slug: ${toolSlug}`);
    const tools = await this.listTools();
    const direct = tools.find((t) => t.name === toolSlug);
    if (direct) return this.callTool(direct.name, args);

    const multi = tools.find((t) => /MULTI_EXECUTE_TOOL/i.test(t.name));
    if (!multi) throw new Error(`Composio tool ${toolSlug} not found; meta-tools: ${tools.map((t) => t.name).join(", ")}`);
    const payload: Record<string, unknown> = {
      tools: [{ tool_slug: toolSlug, arguments: args }],
    };
    if (sessionId) payload.session_id = sessionId;
    return this.callTool(multi.name, payload);
  }
}

/** Summarizes a tool execution result safely for public CI logs (no raw bodies, tokens, or PII). */
export function summarizeExecution(res: { text: string; parsed: unknown }, apiKey?: string): { ok: boolean; summary: string } {
  const failed =
    /(?:unauthorized|not connected|invalid|failed|error_code|isError":\s*true)/i.test(res.text) &&
    !/"successful"\s*:\s*true/i.test(res.text);
  const idMatch = /"(?:id|post_id|tweet_id|draft_id)"\s*:\s*"([A-Za-z0-9_-]{3,40})"/.exec(res.text);
  const errMatch = /"(?:error|message)"\s*:\s*"([^"]{1,160})"/.exec(res.text);
  const parts = [`ok=${!failed}`];
  if (idMatch) parts.push(`id=${idMatch[1]}`);
  if (failed && errMatch) parts.push(`reason=${redactSecrets(errMatch[1], apiKey)}`);
  return { ok: !failed, summary: parts.join(" ") };
}

/** Posts a short text update to X (Twitter) via Composio Tool Router. */
export async function postToXViaComposio(apiKey: string, text: string): Promise<{ ok: boolean; summary: string }> {
  const client = new ComposioMcpClient(apiKey);
  await client.initialize();
  const discovered = await client.searchTools([{ use_case: "post a tweet on X Twitter" }]);
  const raw = discovered.text;
  const sessionMatch = /"session_id"\s*:\s*"([^"]+)"/.exec(raw);
  const slugMatch = /"(TWITTER_CREATION_OF_A_POST|X_CREATE_POST|TWITTER_POST_TWEET)"/.exec(raw);
  const slug = slugMatch?.[1] ?? "TWITTER_CREATION_OF_A_POST";
  const res = await client.execute(slug, { text: text.slice(0, 280) }, sessionMatch?.[1]);
  return summarizeExecution(res, apiKey);
}

/** Fetches live today.json from swishrank.com and builds clean 280-char X/social updates. */
export async function buildLiveTodayPost(baseUrl = "https://swishrank.com"): Promise<string[]> {
  const res = await fetch(`${baseUrl}/api/today.json`);
  if (!res.ok) throw new Error(`Failed to fetch ${baseUrl}/api/today.json: HTTP ${res.status}`);
  const data = (await res.json()) as {
    day: string | null;
    latestInjuryReportET: string | null;
    games: {
      away: { abbr: string; name: string; winProb: number };
      home: { abbr: string; name: string; winProb: number };
      lineupsEloEdge: number;
      maxStakeSwingPct: number;
    }[];
    injuries: { name: string; team: string; status: string; winSwingPct: number; teamWinProbIfIn: number; teamWinProbIfOut: number }[];
  };

  if (!data.day || data.games.length === 0) return [];
  const pct = (p: number) => `${Math.round(p * 100)}%`;

  const topGames = [...data.games]
    .sort((a, b) => b.maxStakeSwingPct - a.maxStakeSwingPct || Math.abs(b.lineupsEloEdge) - Math.abs(a.lineupsEloEdge))
    .slice(0, 5);

  const lines1 = [
    `NBA win probabilities (${data.day}, ${data.games.length} games, lineup-adjusted Elo):`,
    ...topGames.map((g) => {
      const fav = g.home.winProb >= g.away.winProb ? `${g.home.abbr} ${pct(g.home.winProb)}` : `${g.away.abbr} ${pct(g.away.winProb)}`;
      const shift = Math.abs(Math.round(g.lineupsEloEdge)) >= 12 ? ` (${g.lineupsEloEdge > 0 ? g.home.abbr : g.away.abbr} +${Math.abs(Math.round(g.lineupsEloEdge))} lineups)` : "";
      return `• ${g.away.abbr}@${g.home.abbr}: ${fav}${shift}`;
    }),
    `Full slate: ${baseUrl}/today/`,
  ];

  const posts = [lines1.join("\n").slice(0, 280)];

  const topInj = data.injuries.filter((i) => i.winSwingPct >= 2.5).slice(0, 4);
  if (topInj.length) {
    const lines2 = [
      `Biggest NBA injury-report win swings (${data.day}):`,
      ...topInj.map((i) => `• ${i.name} (${i.team}, ${i.status}): ±${i.winSwingPct.toFixed(1)}%`),
      `Live impact + Questionable history: ${baseUrl}/injury-report/`,
    ];
    posts.push(lines2.join("\n").slice(0, 280));
  }

  return posts;
}

async function main() {
  const [argCmd, ...rest] = process.argv.slice(2);
  const cmd = argCmd || process.env.COMPOSIO_ACTION || "status";
  const dryRun = rest.includes("--dry-run") || process.env.COMPOSIO_DRY_RUN === "true";
  const flag = (name: string) => rest.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");

  // Read secret strictly from env and immediately clear it from process.env so child processes/dumps can't see it.
  const apiKey = process.env.COMPOSIO_API_KEY ?? "";
  delete process.env.COMPOSIO_API_KEY;

  if (cmd === "post-today" && dryRun) {
    const posts = await buildLiveTodayPost(flag("base") ?? "https://swishrank.com");
    console.log("DRY RUN — posts:");
    posts.forEach((p, i) => console.log(`\n--- Post ${i + 1} (${p.length} chars) ---\n${p}`));
    return;
  }

  try {
    const client = new ComposioMcpClient(apiKey);
    await client.initialize();

    if (cmd === "status") {
      const tools = await client.listTools();
      console.log("Composio MCP connected. Meta-tools exposed:", tools.map((t) => t.name).join(", "));
      const res = await client.searchTools([
        { use_case: "post tweet on X Twitter" },
        { use_case: "submit post on Reddit" },
        { use_case: "Google Search Console submit sitemap and inspect search analytics" },
        { use_case: "create Gmail draft" },
        { use_case: "post message on Bluesky or Discord" },
      ]);
      const statuses = extractToolkitStatuses(res.parsed);
      const slugs = [...new Set([...res.text.matchAll(/"(?:tool_slug|slug|name)"\s*:\s*"([A-Z][A-Z0-9_]{3,60})"/g)].map((m) => m[1]))].slice(0, 40);
      console.log(
        "Toolkit connection statuses:",
        statuses.length ? statuses.map((s) => `${s.toolkit}:${s.connected ? "connected" : "not_connected"}`).join(", ") : "(none returned)",
      );
      console.log("Discovered tool slugs:", slugs.join(", ") || "(none)");
      return;
    }

    if (cmd === "post-today") {
      const posts = await buildLiveTodayPost(flag("base") ?? "https://swishrank.com");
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

    if (cmd === "gsc-sitemap") {
      const discovered = await client.searchTools([{ use_case: "Google Search Console submit sitemap and list sites" }]);
      const sessionMatch = /"session_id"\s*:\s*"([^"]+)"/.exec(discovered.text);
      const siteUrl = flag("site") ?? "sc-domain:swishrank.com";
      const feedpath = "https://swishrank.com/sitemap-index.xml";
      const slugMatch = /"(GOOGLE_SEARCH_CONSOLE_SUBMIT_SITEMAP|GOOGLESEARCHCONSOLE_SUBMIT_SITEMAP|SEARCHCONSOLE_SUBMIT_SITEMAP)"/i.exec(discovered.text);
      const slug = slugMatch?.[1];
      console.log("Discovered GSC sitemap tool:", slug ?? "(none found)");
      if (!slug) {
        const gscSlugs = [...new Set([...discovered.text.matchAll(/"([A-Z0-9_]*(?:SEARCH|SITEMAP|CONSOLE|GSC)[A-Z0-9_]*)"/g)].map((m) => m[1]))];
        console.log("Available GSC slugs:", gscSlugs.join(", "));
        return;
      }
      if (dryRun) {
        console.log(`DRY RUN — would call ${slug} with siteUrl=${siteUrl}, feedpath=${feedpath}`);
        return;
      }
      const res = await client.execute(slug, { siteUrl, feedpath }, sessionMatch?.[1]);
      console.log("GSC submit result:", summarizeExecution(res, apiKey).summary);
      return;
    }

    if (cmd === "exec") {
      const tool = flag("tool") ?? process.env.COMPOSIO_TOOL_SLUG ?? "";
      const argsRaw = flag("args") ?? process.env.COMPOSIO_ARGS_JSON ?? "{}";
      if (!SAFE_TOOL_SLUG.test(tool)) throw new Error("A valid uppercase --tool / COMPOSIO_TOOL_SLUG is required");
      const args = JSON.parse(argsRaw) as Record<string, unknown>;
      if (dryRun) {
        console.log(`DRY RUN — would execute ${tool} with argument keys: ${Object.keys(args).join(", ")}`);
        return;
      }
      const res = await client.execute(tool, args);
      console.log(`Executed ${tool}: ${summarizeExecution(res, apiKey).summary}`);
      return;
    }

    throw new Error(`Unknown command: ${cmd}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(redactSecrets(msg, apiKey));
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}
