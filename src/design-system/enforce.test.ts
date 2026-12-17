// SwishRank Design System — Automated Structural Enforcement Suite (npm run ds:check)
// Runs as part of `npm test` (gating every Cloudflare deploy). Every failure names the exact
// design system primitive or token that fixes it so AI agents self-correct in one loop.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { generateAll } from "../../scripts/ds-build.ts";

const SRC = join(fileURLToPath(new URL("..", import.meta.url)));
const DS_STYLES = "design-system/styles/";

function walk(dir: string, filter: (rel: string) => boolean): string[] {
  return (readdirSync(dir, { recursive: true }) as string[])
    .filter((f) => filter(f))
    .sort();
}

const allAstro = walk(SRC, (f) => f.endsWith(".astro"));
const allCss = walk(SRC, (f) => f.endsWith(".css"));
const allTs = walk(SRC, (f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
const dsCss = allCss.filter((f) => f.startsWith(DS_STYLES));
const dsNonGeneratedCss = dsCss.filter((f) => f !== "design-system/styles/tokens.css");

const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

// ---------------------------------------------------------------------------
// 1. Token & Manifest Freshness Gate
// ---------------------------------------------------------------------------
test("generated design-system files (tokens.css, tokens.generated.ts, manifest.json) match tokens.json", () => {
  const { css, ts, manifest } = generateAll();
  assert.equal(
    read("design-system/styles/tokens.css"),
    css,
    "src/design-system/styles/tokens.css is stale. Run `npm run ds:build`.",
  );
  assert.equal(
    read("design-system/tokens.generated.ts"),
    ts,
    "src/design-system/tokens.generated.ts is stale. Run `npm run ds:build`.",
  );
  assert.equal(
    read("design-system/manifest.json"),
    manifest,
    "src/design-system/manifest.json is stale. Run `npm run ds:build`.",
  );
});

// ---------------------------------------------------------------------------
// 2. Design System CSS Internal Discipline (100% strict)
// ---------------------------------------------------------------------------
test("design-system stylesheets never reference --primitive-* tokens directly (use semantic tokens)", () => {
  const hits = dsNonGeneratedCss.flatMap((f) =>
    [...read(f).matchAll(/--primitive-[\w-]+/g)].map((m) => `${f}: ${m[0]} -> replace with a semantic token from tokens.json`),
  );
  assert.deepEqual(hits, []);
});


test("design-system stylesheets contain zero raw color literals (#hex, rgb(), hsl(), oklch())", () => {
  const hits = dsNonGeneratedCss.flatMap((f) => {
    const clean = read(f).replace(/\/\*[\s\S]*?\*\//g, "");
    const raw = [
      ...clean.matchAll(/#[0-9a-fA-F]{3,8}\b/g),
      ...clean.matchAll(/\b(?:rgba?|hsla?|oklch)\(/g),
    ];
    return raw.map((m) => `${f}: raw color "${m[0]}" -> define a token in src/design-system/tokens.json and reference var(--...)`);
  });
  assert.deepEqual(hits, []);
});


test("design-system stylesheets use only canonical breakpoints (640px, 1024px) for viewport width media queries", () => {
  const allowed = new Set(["640px", "1024px", "1025px"]);
  const hits = dsNonGeneratedCss.flatMap((f) => {
    const clean = read(f).replace(/\/\*[\s\S]*?\*\//g, "");
    return [...clean.matchAll(/@media[^{]*\((?:max|min)-width:\s*([^)]+)\)/g)]
      .filter((m) => !allowed.has(m[1].trim()))
      .map((m) => `${f}: non-canonical breakpoint "${m[0]}" -> use 640px (sm) or 1024px (md)`);
  });
  assert.deepEqual(hits, []);
});


test("design-system stylesheets use !important only inside reset.css ([hidden] & prefers-reduced-motion)", () => {
  const hits = dsNonGeneratedCss
    .filter((f) => f !== "design-system/styles/reset.css")
    .flatMap((f) => [...read(f).matchAll(/!important/g)].map(() => `${f}: !important is forbidden outside reset.css (use @layer order)`));
  assert.deepEqual(hits, []);
});


test("design-system stylesheets tokenize all font-size declarations via var(--type-*) or container calc", () => {
  const hits = dsNonGeneratedCss.flatMap((f) => {
    const clean = read(f).replace(/\/\*[\s\S]*?\*\//g, "");
    return [...clean.matchAll(/font-size:\s*([^;}\n]+)/g)]
      .map((m) => m[1].trim())
      .filter((v) => !/^(?:var\(--type-|inherit$|calc\()/.test(v))
      .map((v) => `${f}: raw font-size "${v}" -> use var(--type-*) token`);
  });
  assert.deepEqual(hits, []);
});


test("design-system stylesheets tokenize all border-radius declarations via var(--radius-*) or var(--ds-*)", () => {
  const hits = dsNonGeneratedCss.flatMap((f) => {
    const clean = read(f).replace(/\/\*[\s\S]*?\*\//g, "");
    return [...clean.matchAll(/border-radius:\s*([^;}\n]+)/g)]
      .map((m) => m[1].trim())
      .filter((v) => !/^(?:0|inherit|var\(--(?:radius|ds-)[-\w]+\))(?:\s+(?:0|var\(--(?:radius|ds-)[-\w]+\)))*$/.test(v))
      .map((v) => `${f}: raw border-radius "${v}" -> use var(--radius-*) or var(--ds-control-radius)`);
  });
  assert.deepEqual(hits, []);
});


test("design-system stylesheets tokenize padding/margin/gap spacing via var(--space-*) or var(--layout-*)", () => {
  const hits = dsNonGeneratedCss
    .filter((f) => f !== "design-system/styles/reset.css")
    .flatMap((f) => {
      const clean = read(f).replace(/\/\*[\s\S]*?\*\//g, "");
      const found: string[] = [];
      for (const m of clean.matchAll(/\b(?:padding|margin|gap|row-gap|column-gap)(?:-(?:top|right|bottom|left|inline|block))?:\s*([^;}\n]+)/g)) {
        const val = m[1].trim();
        // Strip calc()/min()/max() expressions and allow exact -1px hairline overlap / sr-only offset.
        const stripped = val.replace(/\b(?:calc|min|max)\([^)]*\)/g, "").replace(/-1px\b/g, "");
        if (/\b[1-9]\d*(?:\.\d+)?px\b/.test(stripped)) {
          found.push(`${f}: raw px spacing "${m[0].trim()}" -> use var(--space-*) or var(--layout-*) token`);
        }
      }
      return found;
    });
  assert.deepEqual(hits, []);
});


test("zero dead .ds-* CSS classes exist in src/design-system/styles/", () => {
  const allNonCss = [...allAstro, ...allTs].map((f) => read(f)).join("\n");
  const seen = new Map<string, string>();
  for (const f of dsNonGeneratedCss) {
    const clean = read(f).replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of clean.matchAll(/\.(ds-[a-z0-9-]+)/g)) {
      if (!seen.has(m[1])) seen.set(m[1], f);
    }
  }
  const dead: string[] = [];
  for (const [cls, f] of seen) {
    const re = new RegExp(`(?<![a-z0-9-])${cls}(?![a-z0-9-])`);
    if (!re.test(allNonCss)) {
      dead.push(`${f}: unused class ".${cls}" -> delete dead CSS or wire it up`);
    }
  }
  assert.deepEqual(dead, []);
});


// ---------------------------------------------------------------------------
// 3. Owner Text-Wrapping Rules (AGENTS.md)
// ---------------------------------------------------------------------------
test("no text is capped with max-width in ch, balanced/prettified, or broken with <br> anywhere in src/", () => {
  const files = [...allAstro, ...allCss];
  const hits = files.flatMap((f) => {
    const txt = read(f);
    const bad = [
      ...txt.matchAll(/max-(?:width|inline-size):\s*[\d.]+ch\b/g),
      ...txt.matchAll(/text-wrap:\s*(?:balance|pretty)/g),
      ...txt.matchAll(/<br\s*\/?>/g),
    ];
    return bad.map((m) => `${f}: forbidden text wrapping "${m[0]}" (AGENTS.md Text rule)`);
  });
  assert.deepEqual(hits, []);
});


// ---------------------------------------------------------------------------
// 4. Site-Wide Zero-Custom-UI Enforcement Gates (Zero Exemptions)
// ---------------------------------------------------------------------------
test("zero CSS files exist outside src/design-system/styles/", () => {
  const rogue = allCss.filter((f) => !f.startsWith(DS_STYLES));
  assert.deepEqual(
    rogue.map((f) => `${f}: CSS files are forbidden outside src/design-system/styles/`),
    [],
  );
});

test("zero <style> blocks exist in any .astro file (all styling lives in src/design-system/styles/)", () => {
  const hits = allAstro.flatMap((f) => {
    const blocks = [...read(f).matchAll(/<style[\s>]/g)];
    return blocks.map(
      () => `${f}: <style> blocks are forbidden in .astro files -> compose primitives from src/design-system/ (see manifest.json)`,
    );
  });
  assert.deepEqual(hits, []);
});


const RAW_UI_TAGS: Record<string, string> = {
  button: "src/design-system/components/Button.astro (or Segmented/Tabs/SortHeader)",
  input: "src/design-system/components/SearchInput.astro or Slider.astro",
  select: "src/design-system/components/Select.astro",
  textarea: "src/design-system/components/ (create a typed DS primitive first)",
  table: "src/design-system/components/DataTable.astro",
  dialog: "src/design-system/components/Dialog.astro",
  details: "src/design-system/components/Disclosure.astro",
  hr: "use Panel/Stack dividers from src/design-system/",
};

const RAW_UI_TAG_ALLOWLIST: Record<string, ReadonlySet<string>> = {
  // LeagueTable embeds a chart-integrated rowspan <table> across 30 team rows.
  table: new Set(["components/viz/LeagueTable.astro"]),
};

test("zero raw HTML UI primitives (<button>, <input>, <select>, <table>, <dialog>, <details>, <hr>) outside src/design-system/", () => {
  const hits = allAstro
    .filter((f) => !f.startsWith("design-system/"))
    .flatMap((f) => {
      const txt = read(f);
      const template = txt
        .replace(/^---\n[\s\S]*?\n---/, "")
        .replace(/<script[\s\S]*?<\/script>/g, "");
      const found: string[] = [];
      for (const [tag, replacement] of Object.entries(RAW_UI_TAGS)) {
        if (RAW_UI_TAG_ALLOWLIST[tag]?.has(f)) continue;
        const re = new RegExp(`<${tag}(?=[\\s/>])`, "g");
        for (const _ of template.matchAll(re)) {
          found.push(`${f}: raw <${tag}> is forbidden outside src/design-system/ -> use ${replacement}`);
        }
      }
      return found;
    });
  assert.deepEqual(hits, []);
});


test("zero hardcoded hex/rgb/hsl/oklch colors in TypeScript or Astro files outside tokens.json and tint.ts", () => {
  const colorAllowed = new Set([
    "design-system/tokens.generated.ts",
    "lib/tint.ts",
  ]);
  const files = [...allTs, ...allAstro].filter((f) => !colorAllowed.has(f));
  const hits = files.flatMap((f) => {
    const txt = read(f).replace(/\/\*[\s\S]*?\*\//g, "");
    const found = [
      ...txt.matchAll(/["'`]#[0-9a-fA-F]{3,8}["'`]/g),
      ...txt.matchAll(/\brgba?\(\s*\d+/g),
    ];
    return found.map(
      (m) => `${f}: hardcoded color ${m[0]} -> import DS_TOKENS from src/design-system/tokens.generated.ts or use a semantic CSS token`,
    );
  });
  assert.deepEqual(hits, []);
});


test("zero ad-hoc inline style= attributes outside src/design-system/ and src/components/viz/", () => {
  const hits = allAstro
    .filter((f) => !f.startsWith("design-system/") && !f.startsWith("components/viz/"))
    .flatMap((f) => {
      const template = read(f)
        .replace(/^---\n[\s\S]*?\n---/, "")
        .replace(/<script[\s\S]*?<\/script>/g, "");
      const found = [...template.matchAll(/\bstyle=/g)];
      return found.map(
        () => `${f}: inline style= is forbidden outside src/design-system/ -> pass typed props to a DS component`,
      );
    });
  assert.deepEqual(hits, []);
});


test("design-system components forbid arbitrary class/style escape-hatch props", () => {
  const dsAstro = allAstro.filter((f) => f.startsWith("design-system/"));
  const hits = dsAstro.flatMap((f) => {
    const fm = /^---\n([\s\S]*?)\n---/.exec(read(f))?.[1] ?? "";
    const propsBlock = (/interface\s+Props(?:\s+extends[^{]+)?\s*\{([\s\S]*?)\n\}/.exec(fm)?.[1] ?? "")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
    const bad: string[] = [];
    if (/\bclass\??\s*:/.test(propsBlock)) {
      bad.push(`${f}: DS component exposes arbitrary "class" prop -> use closed variant/layout union props instead`);
    }
    if (/\bstyle\??\s*:/.test(propsBlock)) {
      bad.push(`${f}: DS component exposes arbitrary "style" prop -> use typed data props (e.g. paint, pct) instead`);
    }
    return bad;
  });
  assert.deepEqual(hits, []);
});


// ---------------------------------------------------------------------------
// 5. Unified Line Chart System Enforcement Gates
// ---------------------------------------------------------------------------
test("client scripts never hand-build raw <svg> charts (use renderLineChart from src/design-system/line-chart-client.ts)", () => {
  const scripts = allTs.filter((f) => f.startsWith("scripts/"));
  const hits = scripts.flatMap((f) => {
    const txt = read(f);
    const bad: string[] = [];
    if (/<svg[\s>]/.test(txt)) {
      bad.push(`${f}: raw <svg> markup in client script -> use renderLineChart() from src/design-system/line-chart-client.ts`);
    }
    if (/createElementNS\(\s*["'`]http:\/\/www\.w3\.org\/2000\/svg["'`]/.test(txt)) {
      bad.push(`${f}: raw SVG DOM creation in client script -> use renderLineChart() from src/design-system/line-chart-client.ts`);
    }
    return bad;
  });
  assert.deepEqual(hits, []);
});


test("src/components/viz/ line charts compose src/design-system/viz/LineChart.astro instead of raw <svg>", () => {
  // Only specialized non-fluid geometry keeps raw <svg>: square CalibrationPlot and table-integrated LeagueTable.
  const allowed = new Set([
    "components/viz/CalibrationPlot.astro",
    "components/viz/LeagueTable.astro",
  ]);
  const vizAstro = allAstro.filter((f) => f.startsWith("components/viz/") && !allowed.has(f));
  const hits = vizAstro.flatMap((f) =>
    /<svg[\s>]/.test(read(f))
      ? [`${f}: raw <svg> in viz component -> compose src/design-system/viz/LineChart.astro or a DS icon component`]
      : [],
  );
  assert.deepEqual(hits, []);
});


// ---------------------------------------------------------------------------
// 6. Boundary, Motion, Badge & Component-Coupling Gates
// ---------------------------------------------------------------------------
test("design-system primitives and stylesheets stay free of page-specific selector leaks", () => {
  const hits: string[] = [];
  for (const f of dsNonGeneratedCss) {
    const clean = read(f).replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of clean.matchAll(/\[data-cmp-[\w-]+\]/g)) {
      hits.push(`${f}: page-specific selector "${m[0]}" -> expose a typed layout prop on the DS component`);
    }
  }
  for (const f of allAstro.filter((x) => x.startsWith("design-system/"))) {
    const txt = read(f);
    for (const m of txt.matchAll(/\bds-odds-[\w-]+/g)) {
      hits.push(`${f}: DS component references page-specific class "${m[0]}" -> use canonical DS utility classes`);
    }
  }
  for (const f of allAstro.filter((x) => x !== "components/viz/CalibrationPlot.astro")) {
    if (/\bds-cal-wrap\b/.test(read(f))) {
      hits.push(`${f}: borrows CalibrationPlot's .ds-cal-wrap -> use src/design-system/components/TooltipAnchor.astro`);
    }
  }
  assert.deepEqual(hits, []);
});


test("client scripts mutate ChanceBar only through updateChanceBar() in src/design-system/client.ts", () => {
  const files = [...allTs, ...allAstro].filter((f) => !f.startsWith("design-system/"));
  const hits = files.flatMap((f) => {
    const txt = read(f);
    return /\.ds-chance-bar[\s\S]{0,200}gridTemplateColumns|gridTemplateColumns[\s\S]{0,200}\.ds-chance-bar/.test(txt)
      ? [`${f}: mutates .ds-chance-bar internals directly -> call updateChanceBar() from src/design-system/client.ts`]
      : [];
  });
  assert.deepEqual(hits, []);
});


test("JavaScript animations use DS_TOKENS.motion easings instead of hardcoded cubic-bezier strings", () => {
  const allowed = new Set(["design-system/tokens.generated.ts"]);
  const files = [...allTs, ...allAstro].filter((f) => !allowed.has(f));
  const hits = files.flatMap((f) => {
    const clean = read(f)
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
    return [...clean.matchAll(/["'`]cubic-bezier\([^"'`]+\)["'`]/g)].map(
      (m) => `${f}: hardcoded JS easing ${m[0]} -> use DS_TOKENS.motion.ease or DS_TOKENS.motion.easeOut`,
    );
  });
  assert.deepEqual(hits, []);
});


test("all player Out status badges use canonical <Badge tone=\"danger\" variant=\"subtle\"> (no outline or raw <em class=\"out\">)", () => {
  const files = [...allAstro, ...allTs];
  const hits: string[] = [];
  for (const f of files) {
    const txt = read(f);
    if (/<em\s+class="out"/.test(txt)) {
      hits.push(`${f}: raw <em class="out"> -> use <Badge tone="danger" variant="subtle">Out</Badge> or createBadge("Out", "danger")`);
    }
    for (const m of txt.matchAll(/<Badge\b([^>]*)>\s*Out\s*<\/Badge>/g)) {
      const attrs = m[1];
      if (!/tone="danger"/.test(attrs) || !/variant="subtle"/.test(attrs)) {
        hits.push(`${f}: non-canonical Out badge <Badge${attrs}>Out</Badge> -> use <Badge tone="danger" variant="subtle">Out</Badge>`);
      }
    }
  }
  assert.deepEqual(hits, []);
});


test("viz.css tokenizes all stroke-dasharray rules and never overrides .ds-tip or .ds-legend typography per chart", () => {
  const viz = read("design-system/styles/viz.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const hits: string[] = [];
  for (const m of viz.matchAll(/stroke-dasharray:\s*([^;}\n]+)/g)) {
    const val = m[1].trim();
    if (!/^var\(--ds-chart-/.test(val)) {
      hits.push(`design-system/styles/viz.css: raw stroke-dasharray "${val}" -> use var(--ds-chart-line-dash) or var(--ds-chart-marker-dash)`);
    }
  }
  for (const m of viz.matchAll(/[^{}]*\.(?:ds-tip|ds-legend)[^{]*\{[^}]*font-size:/g)) {
    hits.push(`design-system/styles/viz.css: per-chart font-size override on .ds-tip/.ds-legend ("${m[0].slice(0, 60).trim()}...") -> keep unified design-system typography`);
  }
  assert.deepEqual(hits, []);
});
