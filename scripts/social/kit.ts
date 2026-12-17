// Shared rendering kit for SwishRank social graphics (Satori + Sharp).
// All surfaces, borders, text inks, and brand accents come strictly from DS_TOKENS,
// and game-bar fills/tints delegate directly to SwishRank's OKLab gamePaintHex() in src/lib/tint.ts.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import satori, { type Font, type FontWeight } from "satori";
import sharp from "sharp";
import { DS_TOKENS } from "../../src/design-system/tokens.generated.ts";
import { gamePaintHex, type TeamBarPaint } from "../../src/lib/tint.ts";

export const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const FONT_CACHE_DIR = join(REPO_ROOT, ".cache", "social-fonts");
const TMP_FONT_DIR = "/tmp/swishrank-fonts";

export interface SatoriNode {
  type: string;
  props: Record<string, unknown>;
}
export type SatoriChild = SatoriNode | string | number | null | undefined | false;

/** Lightweight JSX-free element builder for Satori trees. */
export function h(type: string, props: Record<string, unknown> | null, ...children: SatoriChild[]): SatoriNode {
  const flat = children.filter((c): c is SatoriNode | string | number => c !== null && c !== undefined && c !== false);
  return {
    type,
    props: {
      ...(props ?? {}),
      children: flat.length === 1 ? flat[0] : flat.length ? flat : undefined,
    },
  };
}

/** Semantic color tokens pulled directly from SwishRank's closed design system. */
export const COLORS = {
  ground: DS_TOKENS.color.bgGround,
  surface: DS_TOKENS.color.bgSurface,
  inset: DS_TOKENS.color.bgInset,
  borderDefault: DS_TOKENS.color.borderDefault,
  borderSubtle: DS_TOKENS.color.borderSubtle,
  borderStrong: DS_TOKENS.color.borderStrong,
  textPrimary: DS_TOKENS.color.textPrimary,
  textSecondary: DS_TOKENS.color.textSecondary,
  textMuted: DS_TOKENS.color.textMuted,
  accent: DS_TOKENS.color.accent,
  grid: DS_TOKENS.color.vizGrid,
  metaOnFill: "rgba(250,250,250,0.72)",
} as const;

const FAVICON_DATA_URI =
  "data:image/svg+xml;base64," + readFileSync(join(REPO_ROOT, "public", "favicon.svg")).toString("base64");

/** Single canonical SwishRank header mark (never duplicate with a footer URL). */
export function brandLockup(iconSize = 25, fontSize = 20): SatoriNode {
  return h(
    "div",
    { style: { display: "flex", alignItems: "center", gap: 10, flexShrink: 0 } },
    h("img", { src: FAVICON_DATA_URI, width: iconSize, height: iconSize }),
    h(
      "div",
      {
        style: {
          display: "flex",
          fontFamily: "Space Grotesk",
          fontSize,
          fontWeight: 700,
          letterSpacing: "0.06em",
          lineHeight: 1,
        },
      },
      h("span", { style: { color: COLORS.textPrimary } }, "SWISH"),
      h("span", { style: { color: COLORS.accent } }, "RANK"),
    ),
  );
}

export type { TeamBarPaint };

/** Exact SwishRank game-page bar fill and edge tint for an away/home pair. */
export const gameBarPaint = gamePaintHex;

// ---------------------------------------------------------------------------
// Font loading (Space Grotesk, IBM Plex Sans, IBM Plex Mono .woff for Satori)
// ---------------------------------------------------------------------------
interface FontSpec {
  file: string;
  family: string;
  weight: FontWeight;
  googleFamily: string;
}

const FONT_SPECS: readonly FontSpec[] = [
  { file: "sg-500.woff", family: "Space Grotesk", weight: 500, googleFamily: "Space+Grotesk:wght@500" },
  { file: "sg-600.woff", family: "Space Grotesk", weight: 600, googleFamily: "Space+Grotesk:wght@600" },
  { file: "sg-700.woff", family: "Space Grotesk", weight: 700, googleFamily: "Space+Grotesk:wght@700" },
  { file: "ips-400.woff", family: "IBM Plex Sans", weight: 400, googleFamily: "IBM+Plex+Sans:wght@400" },
  { file: "ips-500.woff", family: "IBM Plex Sans", weight: 500, googleFamily: "IBM+Plex+Sans:wght@500" },
  { file: "ips-600.woff", family: "IBM Plex Sans", weight: 600, googleFamily: "IBM+Plex+Sans:wght@600" },
  { file: "ips-700.woff", family: "IBM Plex Sans", weight: 700, googleFamily: "IBM+Plex+Sans:wght@700" },
  { file: "ipm-400.woff", family: "IBM Plex Mono", weight: 400, googleFamily: "IBM+Plex+Mono:wght@400" },
  { file: "ipm-500.woff", family: "IBM Plex Mono", weight: 500, googleFamily: "IBM+Plex+Mono:wght@500" },
  { file: "ipm-600.woff", family: "IBM Plex Mono", weight: 600, googleFamily: "IBM+Plex+Mono:wght@600" },
  { file: "ipm-700.woff", family: "IBM Plex Mono", weight: 700, googleFamily: "IBM+Plex+Mono:wght@700" },
];

let cachedFonts: Promise<Font[]> | undefined;

async function ensureWoff(spec: FontSpec): Promise<Buffer> {
  const cached = join(FONT_CACHE_DIR, spec.file);
  if (existsSync(cached)) return readFileSync(cached);

  mkdirSync(FONT_CACHE_DIR, { recursive: true });
  const tmpCopy = join(TMP_FONT_DIR, spec.file);
  if (existsSync(tmpCopy)) {
    copyFileSync(tmpCopy, cached);
    return readFileSync(cached);
  }

  // Request legacy woff (not woff2) using an older UA string that Google Fonts serves .woff to.
  const cssUrl = `https://fonts.googleapis.com/css2?family=${spec.googleFamily}&display=swap`;
  const css = await fetch(cssUrl, {
    headers: { "User-Agent": "Mozilla/5.0 (Windows NT 6.1; Trident/7.0; rv:11.0) like Gecko" },
  }).then((r) => {
    if (!r.ok) throw new Error(`Failed to fetch font CSS ${cssUrl}: ${r.status}`);
    return r.text();
  });
  const urlMatch = css.match(/src:\s*url\(([^)]+\.woff)\)/);
  if (!urlMatch) throw new Error(`No .woff URL found in Google Fonts CSS for ${spec.family} ${spec.weight}`);
  const fontRes = await fetch(urlMatch[1]);
  if (!fontRes.ok) throw new Error(`Failed to fetch font ${urlMatch[1]}: ${fontRes.status}`);
  const buf = Buffer.from(await fontRes.bytes());
  writeFileSync(cached, buf);
  return buf;
}

export function loadSocialFonts(): Promise<Font[]> {
  return (cachedFonts ??= Promise.all(
    FONT_SPECS.map(async (spec) => ({
      name: spec.family,
      weight: spec.weight,
      style: "normal" as const,
      data: await ensureWoff(spec),
    })),
  ));
}

export async function renderCardBuffer(tree: SatoriNode, width: number, height: number): Promise<Buffer> {
  const fonts = await loadSocialFonts();
  const svg = await satori(tree as unknown as Parameters<typeof satori>[0], { width, height, fonts });
  return sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer();
}

export async function renderCardToFile(tree: SatoriNode, width: number, height: number, outPath: string): Promise<number> {
  const png = await renderCardBuffer(tree, width, height);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, png);
  return png.byteLength;
}
