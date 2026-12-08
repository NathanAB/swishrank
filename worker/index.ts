// First-party reverse proxy for SwishRank's cookieless PostHog analytics under /s/*.
// Wrangler serves every other path directly from static assets via `assets.run_worker_first: ["/s/*"]`.
export const PROXY_PREFIX = "/s";
export const POSTHOG_API_HOST = "us.i.posthog.com";
export const POSTHOG_ASSET_HOST = "us-assets.i.posthog.com";

interface AssetsBinding {
  fetch(input: Request | string): Promise<Response>;
}

interface WorkerEnv {
  ASSETS: AssetsBinding;
}

export function resolvePostHogTarget(
  url: URL,
): { host: string; url: string } | null {
  if (!url.pathname.startsWith(`${PROXY_PREFIX}/`)) return null;
  const upstreamPath = url.pathname.slice(PROXY_PREFIX.length);
  const isAsset =
    upstreamPath.startsWith("/static/") || upstreamPath.startsWith("/array/");
  const host = isAsset ? POSTHOG_ASSET_HOST : POSTHOG_API_HOST;
  return { host, url: `https://${host}${upstreamPath}${url.search}` };
}

export function buildUpstreamHeaders(
  incoming: Headers,
  targetHost: string,
): Headers {
  const headers = new Headers(incoming);
  headers.delete("cookie");
  headers.set("host", targetHost);
  const clientIp = incoming.get("cf-connecting-ip");
  if (clientIp && !headers.has("x-forwarded-for")) {
    headers.set("x-forwarded-for", clientIp);
  }
  return headers;
}

export async function handleFetch(
  request: Request,
  env: WorkerEnv,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  const target = resolvePostHogTarget(new URL(request.url));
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
