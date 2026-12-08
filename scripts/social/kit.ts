// Shared rendering kit for SwishRank social graphics (Satori + Sharp).
// All surfaces, borders, text inks, and brand accents come strictly from DS_TOKENS,
// and game-bar fills/tints use SwishRank's exact OKLab gameColours() logic from src/lib/tint.ts.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import satori, { type Font, type FontWeight } from "satori";
import sharp from "sharp";
import { DS_TOKENS } from "../../src/design-system/tokens.generated.ts";
import type { Team } from "../../src/lib/elo.ts";
import { gameColours } from "../../src/lib/tint.ts";

export const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const FONT_CACHE_DIR = join(REPO_ROOT, ".cache", "social-fonts");
const TMP_FONT_DIR = "/tmp/swishrank-fonts";

export interface SatoriNode {
  type: string;
  props: Record<string, unknown>;
}
export type SatoriChild =
  SatoriNode | string | number | null | undefined | false;

/** Lightweight JSX-free element builder for Satori trees. */
export function h(
  type: string,
  props: Record<string, unknown> | null,
  ...children: SatoriChild[]
): SatoriNode {
  const flat = children.filter(
    (c): c is SatoriNode | string | number =>
      c !== null && c !== undefined && c !== false,
  );
  return {
    type,
    props: {
      ...props,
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
  "data:image/svg+xml;base64," +
  readFileSync(join(REPO_ROOT, "public", "favicon.svg")).toString("base64");

/** Single canonical SwishRank header mark (never duplicate with a footer URL). */
export function brandLockup(iconSize = 25, fontSize = 20): SatoriNode {
  return h(
    "div",
    {
      style: { display: "flex", alignItems: "center", gap: 10, flexShrink: 0 },
    },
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

// ---------------------------------------------------------------------------
// OKLab game-bar fill & outer-edge tint (exact sRGB equivalent of gamePaint())
// ---------------------------------------------------------------------------
const channels = (hex: string): [number, number, number] => [
  parseInt(hex.slice(0, 2), 16) / 255,
  parseInt(hex.slice(2, 4), 16) / 255,
  parseInt(hex.slice(4, 6), 16) / 255,
];
const toLinear = (c: number) =>
  c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
const toSrgb = (c: number) =>
  Math.max(
    0,
    Math.min(1, c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055),
  );

function hexToOkLab(hex: string): [number, number, number] {
  const [r, g, b] = channels(hex).map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function okLabToHex(L: number, a: number, b: number): string {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3;
  const m = m_ ** 3;
  const s = s_ ** 3;
  const r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bl = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  return (
    "#" +
    [r, g, bl]
      .map((v) =>
        Math.round(toSrgb(v) * 255)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}

export interface TeamBarPaint {
  fill: string;
  tint: string;
}

function paintHex(hex: string): TeamBarPaint {
  const [l, a, b] = hexToOkLab(hex);
  const c = Math.hypot(a, b);
  const k = c ? Math.min(c, 0.06) / c : 0;
  return {
    fill: okLabToHex(0.34, a * k, b * k),
    tint: okLabToHex(Math.max(l, 0.62), a, b),
  };
}

/** Exact SwishRank game-page bar fill and edge tint for an away/home pair. */
export function gameBarPaint(
  away: Pick<Team, "color" | "alternateColor">,
  home: Pick<Team, "color" | "alternateColor">,
): [TeamBarPaint, TeamBarPaint] {
  const [awayHex, homeHex] = gameColours(away, home);
  return [paintHex(awayHex), paintHex(homeHex)];
}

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
  {
    file: "sg-500.woff",
    family: "Space Grotesk",
    weight: 500,
    googleFamily: "Space+Grotesk:wght@500",
  },
  {
    file: "sg-600.woff",
    family: "Space Grotesk",
    weight: 600,
    googleFamily: "Space+Grotesk:wght@600",
  },
  {
    file: "sg-700.woff",
    family: "Space Grotesk",
    weight: 700,
    googleFamily: "Space+Grotesk:wght@700",
  },
  {
    file: "ips-400.woff",
    family: "IBM Plex Sans",
    weight: 400,
    googleFamily: "IBM+Plex+Sans:wght@400",
  },
  {
    file: "ips-500.woff",
    family: "IBM Plex Sans",
    weight: 500,
    googleFamily: "IBM+Plex+Sans:wght@500",
  },
  {
    file: "ips-600.woff",
    family: "IBM Plex Sans",
    weight: 600,
    googleFamily: "IBM+Plex+Sans:wght@600",
  },
  {
    file: "ips-700.woff",
    family: "IBM Plex Sans",
    weight: 700,
    googleFamily: "IBM+Plex+Sans:wght@700",
  },
  {
    file: "ipm-400.woff",
    family: "IBM Plex Mono",
    weight: 400,
    googleFamily: "IBM+Plex+Mono:wght@400",
  },
  {
    file: "ipm-500.woff",
    family: "IBM Plex Mono",
    weight: 500,
    googleFamily: "IBM+Plex+Mono:wght@500",
  },
  {
    file: "ipm-600.woff",
    family: "IBM Plex Mono",
    weight: 600,
    googleFamily: "IBM+Plex+Mono:wght@600",
  },
  {
    file: "ipm-700.woff",
    family: "IBM Plex Mono",
    weight: 700,
    googleFamily: "IBM+Plex+Mono:wght@700",
  },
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
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 6.1; Trident/7.0; rv:11.0) like Gecko",
    },
  }).then((r) => {
    if (!r.ok)
      throw new Error(`Failed to fetch font CSS ${cssUrl}: ${r.status}`);
    return r.text();
  });
  const urlMatch = css.match(/src:\s*url\(([^)]+\.woff)\)/);
  if (!urlMatch)
    throw new Error(
      `No .woff URL found in Google Fonts CSS for ${spec.family} ${spec.weight}`,
    );
  const fontRes = await fetch(urlMatch[1]);
  if (!fontRes.ok)
    throw new Error(`Failed to fetch font ${urlMatch[1]}: ${fontRes.status}`);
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

export async function renderCardBuffer(
  tree: SatoriNode,
  width: number,
  height: number,
): Promise<Buffer> {
  const fonts = await loadSocialFonts();
  const svg = await satori(tree as unknown as Parameters<typeof satori>[0], {
    width,
    height,
    fonts,
  });
  return sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer();
}

export async function renderCardToFile(
  tree: SatoriNode,
  width: number,
  height: number,
  outPath: string,
): Promise<number> {
  const png = await renderCardBuffer(tree, width, height);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, png);
  return png.byteLength;
}
