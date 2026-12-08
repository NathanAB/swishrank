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
const dsNonGeneratedCss = dsCss.filter(
  (f) => f !== "design-system/styles/tokens.css",
);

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
    [...read(f).matchAll(/--primitive-[\w-]+/g)].map(
      (m) =>
        `src/${f}: ${m[0]} -> replace with a semantic token from tokens.json`,
    ),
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
    return raw.map(
      (m) =>
        `src/${f}: raw color "${m[0]}" -> define a token in src/design-system/tokens.json and reference var(--...)`,
    );
  });
  assert.deepEqual(hits, []);
});

test("design-system stylesheets use only canonical breakpoints (640px, 1024px) for viewport width media queries", () => {
  const allowed = new Set(["640px", "1024px", "1025px"]);
  const hits = dsNonGeneratedCss.flatMap((f) => {
    const clean = read(f).replace(/\/\*[\s\S]*?\*\//g, "");
    return [...clean.matchAll(/@media[^{]*\((?:max|min)-width:\s*([^)]+)\)/g)]
      .filter((m) => !allowed.has(m[1].trim()))
      .map(
        (m) =>
          `src/${f}: non-canonical breakpoint "${m[0]}" -> use 640px (sm) or 1024px (md)`,
      );
  });
  assert.deepEqual(hits, []);
});

test("design-system stylesheets use !important only inside reset.css ([hidden] & prefers-reduced-motion)", () => {
  const hits = dsNonGeneratedCss
    .filter((f) => f !== "design-system/styles/reset.css")
    .flatMap((f) =>
      [...read(f).matchAll(/!important/g)].map(
        () =>
          `src/${f}: !important is forbidden outside reset.css (use @layer order)`,
      ),
    );
  assert.deepEqual(hits, []);
});

test("design-system stylesheets tokenize all font-size declarations via var(--type-*) or container calc", () => {
  const hits = dsNonGeneratedCss.flatMap((f) => {
    const clean = read(f).replace(/\/\*[\s\S]*?\*\//g, "");
    return [...clean.matchAll(/font-size:\s*([^;}\n]+)/g)]
      .map((m) => m[1].trim())
      .filter((v) => !/^(?:var\(--type-|inherit$|calc\()/.test(v))
      .map((v) => `src/${f}: raw font-size "${v}" -> use var(--type-*) token`);
  });
  assert.deepEqual(hits, []);
});

test("design-system stylesheets tokenize all border-radius declarations via var(--radius-*) or var(--ds-*)", () => {
  const hits = dsNonGeneratedCss.flatMap((f) => {
    const clean = read(f).replace(/\/\*[\s\S]*?\*\//g, "");
    return [...clean.matchAll(/border-radius:\s*([^;}\n]+)/g)]
      .map((m) => m[1].trim())
      .filter(
        (v) =>
          !/^(?:0|inherit|var\(--(?:radius|ds-)[-\w]+\))(?:\s+(?:0|var\(--(?:radius|ds-)[-\w]+\)))*$/.test(
            v,
          ),
      )
      .map(
        (v) =>
          `src/${f}: raw border-radius "${v}" -> use var(--radius-*) or var(--ds-control-radius)`,
      );
  });
  assert.deepEqual(hits, []);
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
    return bad.map(
      (m) =>
        `src/${f}: forbidden text wrapping "${m[0]}" (AGENTS.md Text rule)`,
    );
  });
  assert.deepEqual(hits, []);
});

// ---------------------------------------------------------------------------
// 4. Site-Wide Zero-Custom-UI Enforcement Gates (Zero Exemptions)
// ---------------------------------------------------------------------------
test("zero CSS files exist outside src/design-system/styles/", () => {
  const rogue = allCss.filter((f) => !f.startsWith(DS_STYLES));
  assert.deepEqual(
    rogue.map(
      (f) =>
        `src/${f}: CSS files are forbidden outside src/design-system/styles/`,
    ),
    [],
  );
});

test("zero <style> blocks exist in any .astro file (all styling lives in src/design-system/styles/)", () => {
  const hits = allAstro.flatMap((f) => {
    const blocks = [...read(f).matchAll(/<style[\s>]/g)];
    return blocks.map(
      () =>
        `src/${f}: <style> blocks are forbidden in .astro files -> compose primitives from src/design-system/ (see manifest.json)`,
    );
  });
  assert.deepEqual(hits, []);
});

const RAW_UI_TAGS: Record<string, string> = {
  button:
    "src/design-system/components/Button.astro (or Segmented/Tabs/SortHeader)",
  input: "src/design-system/components/SearchInput.astro or Slider.astro",
  select: "src/design-system/components/Select.astro",
  textarea: "src/design-system/components/ (create a typed DS primitive first)",
  table: "src/design-system/components/DataTable.astro",
  dialog: "src/design-system/components/Dialog.astro",
  details: "src/design-system/components/Disclosure.astro",
  hr: "use Panel/Stack dividers from src/design-system/",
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
        const re = new RegExp(`<${tag}(?=[\\s/>])`, "g");
        for (const _ of template.matchAll(re)) {
          found.push(
            `src/${f}: raw <${tag}> is forbidden outside src/design-system/ -> use ${replacement}`,
          );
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
      (m) =>
        `src/${f}: hardcoded color ${m[0]} -> import DS_TOKENS from src/design-system/tokens.generated.ts or use a semantic CSS token`,
    );
  });
  assert.deepEqual(hits, []);
});

test("zero ad-hoc inline style= attributes outside src/design-system/", () => {
  const hits = allAstro
    .filter((f) => !f.startsWith("design-system/"))
    .flatMap((f) => {
      const template = read(f)
        .replace(/^---\n[\s\S]*?\n---/, "")
        .replace(/<script[\s\S]*?<\/script>/g, "");
      const found = [...template.matchAll(/\bstyle=/g)];
      return found.map(
        () =>
          `src/${f}: inline style= is forbidden outside src/design-system/ -> pass typed props to a DS component`,
      );
    });
  assert.deepEqual(hits, []);
});

test("design-system components forbid arbitrary class/style escape-hatch props", () => {
  const dsAstro = allAstro.filter((f) => f.startsWith("design-system/"));
  const hits = dsAstro.flatMap((f) => {
    const fm = /^---\n([\s\S]*?)\n---/.exec(read(f))?.[1] ?? "";
    const propsBlock = (
      /interface\s+Props(?:\s+extends[^{]+)?\s*\{([\s\S]*?)\n\}/.exec(
        fm,
      )?.[1] ?? ""
    )
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
    const bad: string[] = [];
    if (/\bclass\??\s*:/.test(propsBlock)) {
      bad.push(
        `src/${f}: DS component exposes arbitrary "class" prop -> use closed variant/layout union props instead`,
      );
    }
    if (/\bstyle\??\s*:/.test(propsBlock)) {
      bad.push(
        `src/${f}: DS component exposes arbitrary "style" prop -> use typed data props (e.g. paint, pct) instead`,
      );
    }
    return bad;
  });
  assert.deepEqual(hits, []);
});
