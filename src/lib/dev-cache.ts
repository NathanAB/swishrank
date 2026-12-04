// Permanent content-addressed disk + globalThis cache for heavy model computations in local dev
// (and whenever SWISHRANK_CACHE is set). Eliminates 15-40s Elo/BPM/stint/Monte Carlo recomputes
// across `astro dev` restarts and Vite HMR reloads, while auto-invalidating the instant any data
// file in src/data/, scripts/stints/, scripts/vegas/, or model math in src/lib/ changes.
// Inactive during `node --test` unless SWISHRANK_CACHE is set so unit tests always run fresh math.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deserialize, serialize } from "node:v8";

const UI_ONLY_LIB = new Set(["dev-cache.ts", "format.ts", "meta.ts", "routes.ts", "tint.ts"]);

function cacheRoot(): string | null {
  if (process.env.SWISHRANK_CACHE) return join(process.env.SWISHRANK_CACHE, "v8");
  const isDev = Boolean((import.meta as { env?: { DEV?: boolean } }).env?.DEV);
  return isDev ? join(process.cwd(), ".cache", "dev") : null;
}

function walkStats(dir: string, root: string, hash: ReturnType<typeof createHash>, filter?: (name: string) => boolean) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkStats(full, root, hash, filter);
    } else if (!filter || filter(entry.name)) {
      const st = statSync(full);
      hash.update(`${full.slice(root.length)}:${st.size}:${Math.trunc(st.mtimeMs)}\n`);
    }
  }
}

type GlobalMemo = {
  fp?: { value: string; at: number };
  mem: Map<string, { key: string; value: unknown }>;
};

const globalMemo = (): GlobalMemo => {
  const g = globalThis as { __swishrankMemo?: GlobalMemo };
  return (g.__swishrankMemo ??= { mem: new Map() });
};

/** Fast (~2ms) fingerprint of all model data and math source files; cached 2s in-process. */
export function modelFingerprint(): string {
  const memo = globalMemo();
  const now = Date.now();
  if (memo.fp && now - memo.fp.at < 2_000) return memo.fp.value;

  const root = process.cwd();
  const hash = createHash("sha256");
  hash.update("v1\n");
  walkStats(join(root, "src", "data"), root, hash);
  walkStats(join(root, "scripts", "stints"), root, hash);
  walkStats(join(root, "scripts", "vegas"), root, hash);
  walkStats(join(root, "src", "lib"), root, hash, (n) => n.endsWith(".ts") && !n.endsWith(".test.ts") && !UI_ONLY_LIB.has(n));

  const value = hash.digest("hex").slice(0, 24);
  memo.fp = { value, at: now };
  return value;
}

/**
 * Return a cached value for `name` (in-memory first, then permanent `.cache/dev/<name>.v8`),
 * computing and saving it atomically on a cache miss or when inputs change.
 * Outside dev / SWISHRANK_CACHE, executes `compute()` directly with zero caching side effects.
 */
export function cached<T>(name: string, compute: () => T, extraKey = ""): T {
  const dir = cacheRoot();
  if (!dir) return compute();

  const key = extraKey ? `${modelFingerprint()}:${extraKey}` : modelFingerprint();
  const memo = globalMemo();
  const hit = memo.mem.get(name);
  if (hit && hit.key === key) return hit.value as T;

  const file = join(dir, `${name}.v8`);
  if (existsSync(file)) {
    try {
      const parsed = deserialize(readFileSync(file)) as { key: string; value: T };
      if (parsed && parsed.key === key) {
        memo.mem.set(name, parsed);
        return parsed.value;
      }
    } catch {
      // Corrupt or older format: fall through and recompute.
    }
  }

  const value = compute();
  const record = { key, value };
  memo.mem.set(name, record);
  try {
    mkdirSync(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, serialize(record));
    renameSync(tmp, file);
  } catch {
    // Non-fatal if cache dir is read-only.
  }
  return value;
}
