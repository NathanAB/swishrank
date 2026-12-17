// Team colours across the site: a curated official [primary, alternate] palette for all 30 current NBA franchises
// (with ESPN's raw colours as fallback for defunct or expansion teams), unified across both chart lines (--tint)
// and game/team blocks (--fill + --tint). Matchups stay primary-first and only switch to an alternate when two
// rendered blocks would sit too close in OKLab.
import { DS_SURFACE_HEX } from "../design-system/tokens.generated.ts";
import type { Abbr, Team } from "./elo.ts";

/**
 * Curated official primary and alternate colours for every current NBA franchise (six hex digits without "#").
 * Every colour is an official team colour, ordered so gold, orange, teal, lime, and silver stay visible across
 * the league instead of collapsing into blue and red.
 */
export const TEAM_COLOURS: Readonly<Record<Abbr, { readonly color: string; readonly alternateColor: string }>> = {
  ATL: { color: "c8102e", alternateColor: "fdb927" },
  BKN: { color: "16161b", alternateColor: "e8eaee" },
  BOS: { color: "00994f", alternateColor: "d8dce0" },
  CHA: { color: "009cb8", alternateColor: "4e2a84" },
  CHI: { color: "d61642", alternateColor: "18181d" },
  CLE: { color: "8f1343", alternateColor: "bc945c" },
  DAL: { color: "0064b1", alternateColor: "bbc4ca" },
  DEN: { color: "fec524", alternateColor: "0e2240" },
  DET: { color: "1d4ed8", alternateColor: "c8102e" },
  GS: { color: "fdb927", alternateColor: "1d428a" },
  HOU: { color: "ce0e2d", alternateColor: "a0a6af" },
  IND: { color: "ffd520", alternateColor: "0c2340" },
  LAC: { color: "1e2d5c", alternateColor: "d42038" },
  LAL: { color: "6e3fa3", alternateColor: "fdb927" },
  MEM: { color: "6798cc", alternateColor: "f5b112" },
  MIA: { color: "a60b34", alternateColor: "f9a01b" },
  MIL: { color: "176b3b", alternateColor: "e5d4b3" },
  MIN: { color: "79bc43", alternateColor: "266092" },
  NO: { color: "c8a964", alternateColor: "0a2240" },
  NY: { color: "f58426", alternateColor: "006bb6" },
  OKC: { color: "0090d4", alternateColor: "ef3b24" },
  ORL: { color: "0070e0", alternateColor: "9ca0a3" },
  PHI: { color: "1d428a", alternateColor: "e01234" },
  PHX: { color: "e56020", alternateColor: "4b2394" },
  POR: { color: "e03a3e", alternateColor: "18181d" },
  SA: { color: "b8c2ca", alternateColor: "16161b" },
  SAC: { color: "6c33a8", alternateColor: "8e9aa3" },
  TOR: { color: "d91244", alternateColor: "18181d" },
  UTAH: { color: "8624db", alternateColor: "79a3dc" },
  WSH: { color: "e31837", alternateColor: "002b5c" },
};

/** The chart's surface: semantic.color.bg.surface from src/design-system/tokens.json. */
export const SURFACE = DS_SURFACE_HEX;
/** Below this contrast against the surface a line is hard to pick out: WCAG's minimum for graphics. */
const MIN_CONTRAST = 3;

const channels = (hex: string): [number, number, number] => [
  parseInt(hex.slice(0, 2), 16) / 255,
  parseInt(hex.slice(2, 4), 16) / 255,
  parseInt(hex.slice(4, 6), 16) / 255,
];
const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number) => Math.max(0, Math.min(1, c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));

const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/** Below this HSL saturation a colour reads as grey, and a lighter shade of it is only a lighter grey. */
const MIN_SATURATION = 0.15;

const toHsl = (hex: string) => {
  const [r, g, b] = channels(hex);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
};
const fromHsl = (h: number, s: number, l: number) => {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [r, g, b].map((v) => Math.round((v + l - c / 2) * 255).toString(16).padStart(2, "0")).join("");
};

/** Six hex digits lightened just enough to show on the dark surface if the colour carries real saturation. */
function shadeOf(raw: string): string {
  let hex = raw.toLowerCase();
  const [h, s, l] = toHsl(hex);
  if (s < MIN_SATURATION) return hex;
  for (let up = l; contrast(hex, SURFACE) < MIN_CONTRAST && up < 1; up += 0.005) hex = fromHsl(h, s, Math.min(up, 1));
  return hex;
}

const lineColorCache = new Map<string, string>();
/** The team's line colour on the chart's surface, as "#rrggbb". */
export function lineColor(team: Pick<Team, "color" | "alternateColor">): string {
  const key = `${team.color}|${team.alternateColor}`;
  const hit = lineColorCache.get(key);
  if (hit !== undefined) return hit;
  const shade = shadeOf(team.color);
  const primary = contrast(shade, SURFACE);
  const alt = shadeOf(team.alternateColor);
  const pick = primary >= MIN_CONTRAST || contrast(alt, SURFACE) <= primary ? shade : alt;
  const out = `#${pick.toLowerCase()}`;
  lineColorCache.set(key, out);
  return out;
}

/**
 * `teams` drawn in `now`'s colours wherever `now` has the franchise. ESPN gives each season the colours of its
 * day, so a past season would draw most teams in other colours than this one.
 */
export const coloursOf = (teams: Record<Abbr, Team>, now: Record<Abbr, Team>): Record<Abbr, Team> =>
  Object.fromEntries(Object.entries(teams).map(([a, t]) => [a, now[a] ? { ...t, color: now[a].color, alternateColor: now[a].alternateColor } : t]));

/** Apply SwishRank's curated franchise palette wherever known, preserving ESPN colours for defunct/expansion teams. */
export const curateColours = (teams: Record<Abbr, Team>): Record<Abbr, Team> =>
  Object.fromEntries(
    Object.entries(teams).map(([a, t]) => [
      a,
      TEAM_COLOURS[a] ? { ...t, color: TEAM_COLOURS[a].color, alternateColor: TEAM_COLOURS[a].alternateColor } : t,
    ]),
  );

const style = (colour: string) => `--tint: ${colour}`;

const tintStylesCache = new WeakMap<Record<Abbr, Team>, Record<Abbr, string>>();

/** Each team's style attribute for what draws it on a chart: its line colour. */
export function tintStyles(teams: Record<Abbr, Team>): Record<Abbr, string> {
  let hit = tintStylesCache.get(teams);
  if (!hit) {
    hit = Object.fromEntries(Object.entries(teams).map(([a, t]) => [a, style(lineColor(t))]));
    tintStylesCache.set(teams, hit);
  }
  return hit;
}

/** Below this distance in RGB, 0 to 441, two chart lines side by side read as one. */
const MIN_APART = 100;
const apart = (a: string, b: string) => Math.hypot(...channels(a.slice(1)).map((c, i) => (c - channels(b.slice(1))[i]) * 255));

/** Below this contrast against the surface a colour all but vanishes, as black does. */
const MIN_VISIBLE = 1.5;

/**
 * Line colours for several teams drawn side by side, such as a season's title race, in the order given. Each team
 * draws in its line colour, or in its contrast-lifted alternate where that tells it apart from the rest: of every
 * way to give each team one of its two colours, the one with the fewest pairs that read as one wins, then the one
 * with the most teams in their own line colour, then the one whose closest pair is furthest apart. A colour that
 * vanishes on the surface is never picked.
 */
export function distinctLines(teams: readonly Pick<Team, "color" | "alternateColor">[]): string[] {
  const visible = (c: string) => contrast(c.slice(1), SURFACE) >= MIN_VISIBLE;
  const options = teams.map((t) => {
    const line = lineColor(t);
    const shade = `#${shadeOf(t.color)}`;
    const other = line === shade ? `#${shadeOf(t.alternateColor)}` : shade;
    return [line, other].filter((c, i, all) => (i === 0 || visible(c)) && all.indexOf(c) === i);
  });
  /** Whether score `x` beats `y`: lower wins, the first place they differ deciding. */
  const before = (x: number[], y: number[]) => {
    const k = x.findIndex((v, i) => v !== y[i]);
    return k >= 0 && x[k] < y[k];
  };
  let best: { pick: string[]; score: number[] } | null = null;
  const choose = (i: number, pick: string[]) => {
    if (i === teams.length) {
      let close = 0;
      let nearest = Infinity;
      for (let a = 0; a < pick.length; a++) {
        for (let b = a + 1; b < pick.length; b++) {
          const d = apart(pick[a], pick[b]);
          if (d < MIN_APART) close++;
          nearest = Math.min(nearest, d);
        }
      }
      const moved = pick.filter((c, k) => c !== options[k][0]).length;
      const score = [close, moved, -nearest];
      if (!best || before(score, best.score)) best = { pick: [...pick], score };
      return;
    }
    for (const c of options[i]) choose(i + 1, [...pick, c]);
  };
  choose(0, []);
  return (best as { pick: string[] } | null)?.pick ?? [];
}

/** A colour in OKLab: lightness 0 to 1, then the two colour axes. */
const okLab = (hex: string): [number, number, number] => {
  const [r, g, b] = channels(hex).map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};

const oklchToLinearRgb = (L: number, C: number, H: number): [number, number, number] => {
  const rad = (H * Math.PI) / 180;
  const a = C * Math.cos(rad);
  const b = C * Math.sin(rad);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
};

/** Highest OKLCH chroma that stays strictly inside the sRGB gamut at `(L, H)`. */
function maxChromaInGamut(L: number, H: number): number {
  let lo = 0;
  let hi = 0.38;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    const rgb = oklchToLinearRgb(L, mid, H);
    if (rgb[0] >= 0 && rgb[0] <= 1 && rgb[1] >= 0 && rgb[1] <= 1 && rgb[2] >= 0 && rgb[2] <= 1) lo = mid;
    else hi = mid;
  }
  return lo;
}

function oklchToHex(L: number, C: number, H: number): string {
  const c = Math.min(C, maxChromaInGamut(L, H));
  return `#${oklchToLinearRgb(L, c, H)
    .map((v) => Math.round(toSrgb(v) * 255).toString(16).padStart(2, "0"))
    .join("")}`;
}

/** Below this OKLab chroma a colour is neutral (black/charcoal or silver/white). */
const NEUTRAL_CHROMA = 0.025;
/** Below this rendered OKLab distance two blocks side by side read as one colour. */
const BLOCKS_APART = 0.05;

type Oklch = { l: number; c: number; h: number };
type BlockSpec = { fill: Oklch; tint: Oklch; vec: [number, number, number] };

const blockSpecCache = new Map<string, BlockSpec>();

/**
 * Hue-aware dark-mode block fill and vivid edge tint for one team colour:
 * - Chromatic hues keep L in [0.33, 0.44] (gently following the brand colour's natural brightness) and C <= 0.095,
 *   staying strictly above WCAG AA contrast for secondary/primary text while letting gold, orange, teal, and lime read cleanly.
 * - Neutral darks (e.g. Nets charcoal) render at L=0.30 with a crisp white edge so the bar lifts cleanly off the #141418 card,
 *   while neutral lights (e.g. Spurs silver) render at L=0.43 cool metallic slate so black-vs-silver matchups stay unmistakable.
 */
function blockSpec(raw: string): BlockSpec {
  const hex = raw.toLowerCase();
  const hit = blockSpecCache.get(hex);
  if (hit) return hit;

  const [L, a, b] = okLab(hex);
  const C = Math.hypot(a, b);
  const H = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;

  let spec: BlockSpec;
  if (C < NEUTRAL_CHROMA) {
    if (L < 0.45) {
      const fill: Oklch = { l: 0.3, c: 0.003, h: 260 };
      const tint: Oklch = { l: 0.94, c: 0.003, h: 260 };
      spec = { fill, tint, vec: [fill.l, 0, 0] };
    } else {
      const fill: Oklch = { l: 0.43, c: 0.014, h: 232 };
      const tint: Oklch = { l: 0.84, c: 0.014, h: 232 };
      spec = { fill, tint, vec: [fill.l, 0, 0] };
    }
  } else {
    const fillL = Math.max(0.33, Math.min(0.44, 0.29 + L * 0.17));
    const fillC = Math.min(C * 0.68, 0.095, maxChromaInGamut(fillL, H));
    const tintL = Math.max(L, 0.66);
    const tintC = Math.min(Math.max(C, 0.11), maxChromaInGamut(tintL, H));
    const rad = (H * Math.PI) / 180;
    spec = {
      fill: { l: fillL, c: fillC, h: H },
      tint: { l: tintL, c: tintC, h: H },
      vec: [fillL, fillC * Math.cos(rad), fillC * Math.sin(rad)],
    };
  }
  blockSpecCache.set(hex, spec);
  return spec;
}

const blockGap = (a: string, h: string): number => {
  const p = blockSpec(a).vec;
  const q = blockSpec(h).vec;
  return Math.hypot((p[0] - q[0]) * 0.6, p[1] - q[1], p[2] - q[2]);
};

/**
 * The colour each team takes on a game bar or game page, away then home, as six hex digits.
 * Primary-first: both teams keep their primary unless their rendered blocks sit too close in OKLab, in which
 * case the away side switches first, then home, then both — or else the furthest-apart pair wins.
 */
export function gameColours(away: Pick<Team, "color" | "alternateColor">, home: Pick<Team, "color" | "alternateColor">): [string, string] {
  const ac = away.color.toLowerCase();
  const aa = away.alternateColor.toLowerCase();
  const hc = home.color.toLowerCase();
  const ha = home.alternateColor.toLowerCase();
  const pairs: [string, string][] = [
    [ac, hc],
    [aa, hc],
    [ac, ha],
    [aa, ha],
  ];
  return (
    pairs.find(([a, h]) => blockGap(a, h) >= BLOCKS_APART) ??
    pairs.reduce((best, p) => (blockGap(p[0], p[1]) > blockGap(best[0], best[1]) ? p : best))
  );
}

/** Format a team's `--fill` and `--tint` CSS custom properties as in-gamut `oklch()` strings. */
function gameStyle(hex: string): string {
  const { fill, tint } = blockSpec(hex);
  return `--fill: oklch(${fill.l.toFixed(3)} ${fill.c.toFixed(4)} ${fill.h.toFixed(1)}); --tint: oklch(${tint.l.toFixed(3)} ${tint.c.toFixed(4)} ${tint.h.toFixed(1)})`;
}

/** Resolved sRGB hex equivalents of `--fill` and `--tint` (for Satori / SVG image renderers). */
export type TeamBarPaint = { fill: string; tint: string };

const hexPaint = (hex: string): TeamBarPaint => {
  const { fill, tint } = blockSpec(hex);
  return {
    fill: oklchToHex(fill.l, fill.c, fill.h),
    tint: oklchToHex(tint.l, tint.c, tint.h),
  };
};

const teamPaintCache = new Map<string, string>();
/** A team's style attribute on a page about it alone: its primary colour's `--fill` and `--tint`. */
export const teamPaint = (team: Pick<Team, "color" | "alternateColor">): string => {
  const key = team.color.toLowerCase();
  let hit = teamPaintCache.get(key);
  if (hit === undefined) {
    hit = gameStyle(key);
    teamPaintCache.set(key, hit);
  }
  return hit;
};

const gamePaintCache = new Map<string, [string, string]>();
/** Two teams' style attributes for a game bar or game page, away then home, in the colours gameColours picks. */
export const gamePaint = (away: Pick<Team, "color" | "alternateColor">, home: Pick<Team, "color" | "alternateColor">): [string, string] => {
  const key = `${away.color}|${away.alternateColor}|${home.color}|${home.alternateColor}`;
  let hit = gamePaintCache.get(key);
  if (!hit) {
    hit = gameColours(away, home).map(gameStyle) as [string, string];
    gamePaintCache.set(key, hit);
  }
  return hit;
};

/** Exact sRGB hex fill and edge tint for an away/home matchup (mirrors `gamePaint()` for Satori/share PNGs). */
export const gamePaintHex = (away: Pick<Team, "color" | "alternateColor">, home: Pick<Team, "color" | "alternateColor">): [TeamBarPaint, TeamBarPaint] => {
  const [a, h] = gameColours(away, home);
  return [hexPaint(a), hexPaint(h)];
};
