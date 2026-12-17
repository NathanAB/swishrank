// Design System build script: compiles W3C DTCG src/design-system/tokens.json into:
//   1. src/design-system/styles/tokens.css (@layer tokens)
//   2. src/design-system/tokens.generated.ts (typed TS constants for Satori, Canvas, SVG, tint.ts, Base.astro)
//   3. src/design-system/manifest.json (machine-readable component & token catalog for AI coding agents)
//
// Run via: npm run ds:build
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DS_DIR = join(ROOT, "src/design-system");
const TOKENS_JSON = join(DS_DIR, "tokens.json");
const TOKENS_CSS = join(DS_DIR, "styles/tokens.css");
const TOKENS_TS = join(DS_DIR, "tokens.generated.ts");
const MANIFEST_JSON = join(DS_DIR, "manifest.json");

type TokenLeaf = {
  $value: string;
  $type: string;
  $description?: string;
  $mobile?: string;
};

type TokenTree = { [k: string]: TokenLeaf | TokenTree | string | undefined };

const isLeaf = (v: unknown): v is TokenLeaf =>
  typeof v === "object" && v !== null && "$value" in v && "$type" in v;

const camelToKebab = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();

function flatten(tree: TokenTree, prefix: string[] = []): Map<string, TokenLeaf> {
  const out = new Map<string, TokenLeaf>();
  for (const [k, v] of Object.entries(tree)) {
    if (k.startsWith("$") || v === undefined || typeof v === "string") continue;
    const path = [...prefix, k];
    if (isLeaf(v)) out.set(path.join("."), v);
    else for (const [ck, cv] of flatten(v, path)) out.set(ck, cv);
  }
  return out;
}

/** Converts a dot path like `semantic.color.bg.ground` to its CSS custom property name `--bg-ground`. */
export function cssVarName(dotPath: string): string {
  const parts = dotPath.split(".").map(camelToKebab);
  if (parts[0] === "primitive") return `--primitive-${parts.slice(1).join("-")}`;
  if (parts[0] === "semantic") {
    const rest = parts[1] === "color" ? parts.slice(2) : parts.slice(1);
    return `--${rest.join("-")}`;
  }
  if (parts[0] === "component") return `--ds-${parts.slice(1).join("-")}`;
  return `--${parts.join("-")}`;
}

const ALIAS_RE = /\{([a-zA-Z0-9._-]+)\}/g;

function toCssValue(raw: string, all: Map<string, TokenLeaf>, path: string): string {
  return raw.replace(ALIAS_RE, (_, ref: string) => {
    if (!all.has(ref)) throw new Error(`tokens.json: ${path} references unknown token {${ref}}`);
    return `var(${cssVarName(ref)})`;
  });
}

function resolveRaw(raw: string, all: Map<string, TokenLeaf>, seen = new Set<string>()): string {
  return raw.replace(ALIAS_RE, (_, ref: string) => {
    if (seen.has(ref)) throw new Error(`tokens.json: circular token reference at {${ref}}`);
    const leaf = all.get(ref);
    if (!leaf) throw new Error(`tokens.json: unknown token reference {${ref}}`);
    const next = new Set(seen);
    next.add(ref);
    return resolveRaw(leaf.$value, all, next);
  });
}

function luminance(hex: string): number {
  const clean = hex.replace(/^#/, "");
  const [r, g, b] = [0, 2, 4]
    .map((i) => parseInt(clean.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Validates WCAG AA contrast invariants on core semantic ink/surface pairings. */
function validateContrast(all: Map<string, TokenLeaf>) {
  const get = (p: string) => resolveRaw(all.get(p)!.$value, all);
  const checks: [string, string, number][] = [
    ["semantic.color.text.primary", "semantic.color.bg.ground", 10],
    ["semantic.color.text.primary", "semantic.color.bg.surface", 10],
    ["semantic.color.text.primary", "semantic.color.bg.inset", 10],
    ["semantic.color.text.muted", "semantic.color.bg.surface", 4.5],
    ["semantic.color.text.muted", "semantic.color.bg.inset", 4.5],
    ["semantic.color.text.inverse", "semantic.color.accent.default", 4.5],
    ["semantic.color.accent.default", "semantic.color.bg.surface", 4.5],
    ["semantic.color.status.positive", "semantic.color.bg.surface", 4.5],
    ["semantic.color.status.negative", "semantic.color.bg.surface", 4.5],
    ["semantic.color.status.warning", "semantic.color.bg.surface", 4.5],
    ["semantic.color.status.danger", "semantic.color.bg.surface", 4.5],
  ];
  for (const [fgPath, bgPath, min] of checks) {
    const fg = get(fgPath);
    const bg = get(bgPath);
    const ratio = contrastRatio(fg, bg);
    if (ratio < min) {
      throw new Error(`Contrast check failed: ${fgPath} (${fg}) on ${bgPath} (${bg}) is ${ratio.toFixed(2)}:1 (minimum ${min}:1)`);
    }
  }
}

export function buildTokensCss(all: Map<string, TokenLeaf>): string {
  const primitives: string[] = [];
  const semantics: string[] = [];
  const components: string[] = [];
  const mobile: string[] = [];

  for (const [path, leaf] of all) {
    const name = cssVarName(path);
    const cssVal = toCssValue(leaf.$value, all, path);
    const line = `    ${name}: ${cssVal};`;
    if (path.startsWith("primitive.")) primitives.push(line);
    else if (path.startsWith("semantic.")) semantics.push(line);
    else components.push(line);

    if (leaf.$mobile) {
      mobile.push(`      ${name}: ${toCssValue(leaf.$mobile, all, `${path}.$mobile`)};`);
    }
  }

  const smBp = resolveRaw(all.get("primitive.breakpoint.sm")!.$value, all);

  return `/* GENERATED FILE — DO NOT EDIT DIRECTLY.
 * Source: src/design-system/tokens.json
 * Rebuild: npm run ds:build
 */
@layer tokens {
  :root {
    color-scheme: dark;

    /* === Tier 1: Primitives (do not reference directly outside tokens.css) === */
${primitives.join("\n")}

    /* === Tier 2: Semantic Tokens === */
${semantics.join("\n")}

    /* === Tier 3: Component Tokens === */
${components.join("\n")}
  }

  /* Resting team-colour line shade derived from --ds-tint / --tint (set via lib/tint.ts). */
  [data-team] {
    --ds-tint-rest: color-mix(in oklab, var(--tint) var(--ds-chart-tint-mix), var(--viz-line-muted));
  }

  @media (max-width: ${smBp}) {
    :root {
${mobile.join("\n")}
    }
  }
}
`;
}

export function buildTokensTs(all: Map<string, TokenLeaf>): string {
  const r = (p: string) => {
    const leaf = all.get(p);
    if (!leaf) throw new Error(`Missing required token ${p}`);
    return resolveRaw(leaf.$value, all);
  };
  const num = (p: string) => Number(r(p));

  const obj = {
    color: {
      bgChrome: r("semantic.color.bg.chrome"),
      bgGround: r("semantic.color.bg.ground"),
      bgSurface: r("semantic.color.bg.surface"),
      bgInset: r("semantic.color.bg.inset"),
      bgElevated: r("semantic.color.bg.elevated"),
      bgHover: r("semantic.color.bg.hover"),
      textPrimary: r("semantic.color.text.primary"),
      textSecondary: r("semantic.color.text.secondary"),
      textMuted: r("semantic.color.text.muted"),
      textInverse: r("semantic.color.text.inverse"),
      borderSubtle: r("semantic.color.border.subtle"),
      borderDefault: r("semantic.color.border.default"),
      borderStrong: r("semantic.color.border.strong"),
      accent: r("semantic.color.accent.default"),
      accentHover: r("semantic.color.accent.hover"),
      positive: r("semantic.color.status.positive"),
      negative: r("semantic.color.status.negative"),
      warning: r("semantic.color.status.warning"),
      danger: r("semantic.color.status.danger"),
      vizGrid: r("semantic.color.viz.grid"),
      vizAxis: r("semantic.color.viz.axis"),
      vizBand: r("semantic.color.viz.band"),
      vizLineMuted: r("semantic.color.viz.lineMuted"),
      vizBarMuted: r("semantic.color.viz.barMuted"),
      vizTitle: r("semantic.color.viz.title"),
      vizFinals: r("semantic.color.viz.finals"),
      vizTop6: r("semantic.color.viz.top6"),
      vizPlayin: r("semantic.color.viz.playin"),
      vizLottery: r("semantic.color.viz.lottery"),
      vizSeries: [
        r("semantic.color.viz.series1"),
        r("semantic.color.viz.series2"),
        r("semantic.color.viz.series3"),
        r("semantic.color.viz.series4"),
      ] as const,
    },
    chart: {
      tintMix: Number(r("component.chart.tintMix").replace("%", "")) / 100,
      lineFaded: num("component.chart.lineFaded"),
      lineDim: num("component.chart.lineDim"),
      bgOpacity: num("component.chart.bgOpacity"),
      crosshairOpacity: num("component.chart.crosshairOpacity"),
      lineDash: r("component.chart.lineDash"),
      markerDash: r("component.chart.markerDash"),
      strokePrimary: num("component.chart.strokePrimary"),
      strokeHover: num("component.chart.strokeHover"),
      strokeSecondary: num("component.chart.strokeSecondary"),
      strokeBg: num("component.chart.strokeBg"),
      dotSize: Number(r("component.chart.dotSize").replace("px", "")),
      dotRing: Number(r("component.chart.dotRing").replace("px", "")),
      yLane: Number(r("component.chart.yLane").replace("px", "")),
      xHeight: Number(r("component.chart.xHeight").replace("px", "")),
    },
    font: {
      display: "Space Grotesk, system-ui, -apple-system, sans-serif",
      body: "IBM Plex Sans, system-ui, -apple-system, sans-serif",
      mono: "IBM Plex Mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
    },
    breakpoint: {
      sm: Number(r("primitive.breakpoint.sm").replace("px", "")),
      md: Number(r("primitive.breakpoint.md").replace("px", "")),
    },
    motion: {
      fast: Number(r("semantic.motion.fast").replace("ms", "")),
      base: Number(r("semantic.motion.base").replace("ms", "")),
      slow: Number(r("semantic.motion.slow").replace("ms", "")),
      reveal: Number(r("semantic.motion.reveal").replace("ms", "")),
      ease: r("semantic.motion.ease"),
      easeOut: r("semantic.motion.easeOut"),
    },
  };

  return `// GENERATED FILE — DO NOT EDIT DIRECTLY.
// Source: src/design-system/tokens.json
// Rebuild: npm run ds:build

export const DS_TOKENS = ${JSON.stringify(obj, null, 2)} as const;

export const DS_SURFACE_HEX = DS_TOKENS.color.bgSurface.slice(1);
`;
}

type ComponentManifestEntry = {
  name: string;
  tier: "primitive" | "component" | "viz";
  importPath: string;
  description: string;
  props: { name: string; type: string; optional: boolean; description?: string }[];
  slots: string[];
};

function scanComponents(): ComponentManifestEntry[] {
  const tiers: { dir: string; tier: "primitive" | "component" | "viz" }[] = [
    { dir: "primitives", tier: "primitive" },
    { dir: "components", tier: "component" },
    { dir: "viz", tier: "viz" },
  ];
  const entries: ComponentManifestEntry[] = [];

  for (const { dir, tier } of tiers) {
    const absDir = join(DS_DIR, dir);
    if (!existsSync(absDir)) continue;
    for (const file of readdirSync(absDir).filter((f) => f.endsWith(".astro")).sort()) {
      const abs = join(absDir, file);
      const src = readFileSync(abs, "utf8");
      const fmMatch = /^---\n([\s\S]*?)\n---/.exec(src);
      const fm = fmMatch?.[1] ?? "";
      const body = fmMatch ? src.slice(fmMatch[0].length) : src;

      // Leading comment lines at top of frontmatter
      const descLines: string[] = [];
      for (const line of fm.split("\n")) {
        const m = /^\s*\/\/\s?(.*)$/.exec(line);
        if (m) descLines.push(m[1].trim());
        else if (line.trim() !== "") break;
      }

      // Extract interface Props { ... }
      const props: ComponentManifestEntry["props"] = [];
      const propsMatch = /interface\s+Props(?:\s+extends[^{]+)?\s*\{([\s\S]*?)\n\}/.exec(fm);
      if (propsMatch) {
        let pendingDoc: string | undefined;
        for (const rawLine of propsMatch[1].split("\n")) {
          const line = rawLine.trim();
          const docM = /^\/\*\*\s*(.*?)\s*\*\/$/.exec(line);
          if (docM) {
            pendingDoc = docM[1];
            continue;
          }
          const propM = /^([a-zA-Z0-9_]+)(\?)?:\s*(.+?);$/.exec(line);
          if (propM) {
            props.push({
              name: propM[1],
              optional: Boolean(propM[2]),
              type: propM[3].trim(),
              ...(pendingDoc ? { description: pendingDoc } : {}),
            });
            pendingDoc = undefined;
          }
        }
      }

      // Extract slot names from template
      const slotSet = new Set<string>();
      for (const sm of body.matchAll(/<slot(?:\s+name="([^"]+)")?/g)) {
        slotSet.add(sm[1] ?? "default");
      }

      entries.push({
        name: basename(file, ".astro"),
        tier,
        importPath: `src/${relative(join(ROOT, "src"), abs)}`,
        description: descLines.join(" "),
        props,
        slots: [...slotSet].sort(),
      });
    }
  }
  return entries;
}

export function buildManifestJson(all: Map<string, TokenLeaf>): string {
  const semanticTokens: Record<string, { cssVar: string; value: string; type: string; mobile?: string; description?: string }> = {};
  for (const [path, leaf] of all) {
    if (path.startsWith("primitive.")) continue;
    semanticTokens[path] = {
      cssVar: cssVarName(path),
      value: resolveRaw(leaf.$value, all),
      type: leaf.$type,
      ...(leaf.$mobile ? { mobile: resolveRaw(leaf.$mobile, all) } : {}),
      ...(leaf.$description ? { description: leaf.$description } : {}),
    };
  }

  const manifest = {
    $generated: "Run `npm run ds:build` after editing tokens.json or src/design-system/**/*.astro.",
    rules: [
      "Zero <style> blocks in any .astro file anywhere in src/.",
      "Zero CSS files outside src/design-system/styles/.",
      "Zero raw <button>, <input>, <select>, <textarea>, <table>, <dialog>, <details>, <hr> outside src/design-system/ (except LeagueTable's chart-integrated <table>).",
      "Zero hardcoded colors (#hex, rgb, hsl, oklch) anywhere outside tokens.json and src/lib/tint.ts.",
      "Zero ad-hoc style= attributes outside src/design-system/.",
      "Only canonical breakpoints: 640px (sm) and 1024px (md).",
      "Never wrap text with max-width: Nch, text-wrap: balance/pretty, or manual <br>.",
      "Every line chart composes src/design-system/viz/LineChart.astro (SSR) or src/design-system/line-chart-client.ts (client) with unified .ds-lc axes, tokens, and renderChartTip().",
      "Every horizontal bar, diverging bar, waterfall, and column chart composes src/design-system/viz/ primitives (ProgressBar, DivergingBar, StackedBar, Waterfall, ColumnChart) with --ds-bar-* tokens.",
      "All player Out / injury status tags use canonical <Badge tone={statusTone(s)} variant=\"subtle\"> and --ds-row-out-opacity.",
    ],
    breakpoints: {
      sm: resolveRaw(all.get("primitive.breakpoint.sm")!.$value, all),
      md: resolveRaw(all.get("primitive.breakpoint.md")!.$value, all),
    },
    tokens: semanticTokens,
    components: scanComponents(),
  };

  return `${JSON.stringify(manifest, null, 2)}\n`;
}

export function generateAll(): { css: string; ts: string; manifest: string } {
  const raw = JSON.parse(readFileSync(TOKENS_JSON, "utf8")) as TokenTree;
  const all = flatten(raw);
  validateContrast(all);
  return {
    css: buildTokensCss(all),
    ts: buildTokensTs(all),
    manifest: buildManifestJson(all),
  };
}

function writeIfChanged(path: string, content: string): boolean {
  if (existsSync(path) && readFileSync(path, "utf8") === content) return false;
  writeFileSync(path, content);
  return true;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { css, ts, manifest } = generateAll();
  mkdirSync(dirname(TOKENS_CSS), { recursive: true });
  writeIfChanged(TOKENS_CSS, css);
  writeIfChanged(TOKENS_TS, ts);
  writeIfChanged(MANIFEST_JSON, manifest);
  console.log(`Generated:\n  - ${relative(ROOT, TOKENS_CSS)}\n  - ${relative(ROOT, TOKENS_TS)}\n  - ${relative(ROOT, MANIFEST_JSON)}`);
}
