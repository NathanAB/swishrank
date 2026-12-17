// Cloudflare Worker for SwishRank:
// 1. Serves live 30-minute injury & matchup slate snapshots from Cloudflare KV at /api/today.json (falling back to static assets).
// 2. First-party reverse proxy for cookieless PostHog analytics under /s/*.
export const PROXY_PREFIX = "/s";
export const LIVE_TODAY_PATH = "/api/today.json";
export const LIVE_TODAY_KEY = "today";
export const POSTHOG_API_HOST = "us.i.posthog.com";
export const POSTHOG_ASSET_HOST = "us-assets.i.posthog.com";

interface AssetsBinding {
  fetch(input: Request | string): Promise<Response>;
}

interface KvBinding {
  get(key: string): Promise<string | null>;
}

interface WorkerEnv {
  ASSETS: AssetsBinding;
  LIVE_SLATE?: KvBinding;
}

export function resolvePostHogTarget(url: URL): { host: string; url: string } | null {
  if (!url.pathname.startsWith(`${PROXY_PREFIX}/`)) return null;
  const upstreamPath = url.pathname.slice(PROXY_PREFIX.length);
  const isAsset = upstreamPath.startsWith("/static/") || upstreamPath.startsWith("/array/");
  const host = isAsset ? POSTHOG_ASSET_HOST : POSTHOG_API_HOST;
  return { host, url: `https://${host}${upstreamPath}${url.search}` };
}

export function buildUpstreamHeaders(incoming: Headers, targetHost: string): Headers {
  const headers = new Headers(incoming);
  headers.delete("cookie");
  headers.set("host", targetHost);
  const clientIp = incoming.get("cf-connecting-ip");
  if (clientIp && !headers.has("x-forwarded-for")) {
    headers.set("x-forwarded-for", clientIp);
  }
  return headers;
}

export interface TodayMeta {
  day: string | null;
  updatedAt: string;
  latestInjuryReportET: string | null;
}

export function parseTodayMeta(raw: string): TodayMeta | null {
  try {
    const data = JSON.parse(raw) as unknown;
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    const obj = data as Record<string, unknown>;
    const day = typeof obj.day === "string" && obj.day.length > 0 ? obj.day : null;
    const updatedAt = typeof obj.updatedAt === "string" ? obj.updatedAt : "";
    const latestInjuryReportET =
      typeof obj.latestInjuryReportET === "string" && obj.latestInjuryReportET.length > 0
        ? obj.latestInjuryReportET
        : null;
    return { day, updatedAt, latestInjuryReportET };
  } catch {
    return null;
  }
}

export function isKvFresherOrEqual(kv: TodayMeta, asset: TodayMeta): boolean {
  if (kv.day !== null && asset.day !== null) {
    if (kv.day !== asset.day) return kv.day > asset.day;
    const kvReport = kv.latestInjuryReportET ?? "";
    const assetReport = asset.latestInjuryReportET ?? "";
    if (kvReport !== assetReport) return kvReport > assetReport;
  }
  return kv.updatedAt >= asset.updatedAt;
}

function todayJsonResponse(body: string | null, source: "kv" | "asset"): Response {
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=60",
      "X-SwishRank-Source": source,
    },
  });
}

export async function handleFetch(
  request: Request,
  env: WorkerEnv,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  const url = new URL(request.url);

  if (url.pathname === LIVE_TODAY_PATH && (request.method === "GET" || request.method === "HEAD") && env.LIVE_SLATE) {
    const isHead = request.method === "HEAD";
    const assetReq = new Request(`${url.origin}${LIVE_TODAY_PATH}`, { method: "GET" });
    const [live, assetRes] = await Promise.all([
      env.LIVE_SLATE.get(LIVE_TODAY_KEY).catch(() => null),
      env.ASSETS.fetch(assetReq).catch(() => null),
    ]);
    const assetText = assetRes?.ok ? await assetRes.text() : null;
    const kvMeta = live ? parseTodayMeta(live) : null;
    const assetMeta = assetText ? parseTodayMeta(assetText) : null;

    if (live && kvMeta && (!assetMeta || isKvFresherOrEqual(kvMeta, assetMeta))) {
      return todayJsonResponse(isHead ? null : live, "kv");
    }
    if (assetText !== null) {
      return todayJsonResponse(isHead ? null : assetText, "asset");
    }
    if (assetRes) {
      return new Response(isHead ? null : assetRes.body, {
        status: assetRes.status,
        statusText: assetRes.statusText,
        headers: assetRes.headers,
      });
    }
    return env.ASSETS.fetch(request);
  }

  const target = resolvePostHogTarget(url);
  if (!target) return env.ASSETS.fetch(request);

  const method = request.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";
  const upstream = new Request(target.url, {
    method,
    headers: buildUpstreamHeaders(request.headers, target.host),
    body: hasBody ? await request.arrayBuffer() : undefined,
    redirect: "follow",
  });

  const res = await fetcher(upstream);
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
}

export default {
  fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return handleFetch(request, env);
  },
};
