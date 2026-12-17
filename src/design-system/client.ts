// Shared client-side Design System tokens, CSS class constants, and tiny DOM helpers.
// Every browser script in src/scripts/*.ts and inline <script> imports from here so dynamic DOM
// uses the exact same ds-* classes and DTCG tokens as server-rendered Astro components.
import { DS_TOKENS } from "./tokens.generated.ts";

export { DS_TOKENS };

/** Canonical CSS classes shared between SSR Astro primitives and client-rendered DOM. */
export const DS_CLASS = {
  num: "ds-num",
  muted: "ds-muted",
  strong: "ds-strong",
  val: "ds-val",
  link: "ds-link",
  text: "ds-text",
  alignRight: "ds-cell-r",
  alignCenter: "ds-cell-c",
  hideSm: "ds-hide-sm",
  onlySm: "ds-only-sm",
  dot: "ds-dot",
  badge: "ds-badge",
  badgeText: "ds-badge-text",
  chip: "ds-chip",
  chipMeta: "ds-chip-meta",
  chipRemove: "ds-chip-rm",
  pbar: "ds-pbar",
  pbarFill: "ds-pbar-fill",
  sbar: "ds-sbar",
  sbarSeg: "ds-sbar-seg",
  chanceBar: "ds-chance-bar",
  tip: "ds-tip",
  tipWho: "ds-tip-who",
  tipPart: "ds-tip-part",
  tipFoot: "ds-tip-foot",
  empty: "ds-empty",
  teamId: "ds-team-id",
  teamIdName: "ds-team-id-name",
  teamIdMeta: "ds-team-id-meta",
  teamIdSub: "ds-team-id-sub",
  searchGroup: "ds-search-group",
  searchHead: "ds-search-ghead",
  searchHit: "ds-search-hit",
  searchLeft: "ds-search-left",
  searchName: "ds-search-nm",
  searchSub: "ds-search-sub",
  searchRight: "ds-search-right",
  menuHit: "ds-menu-hit",
  menuLeft: "ds-menu-left",
  menuSub: "ds-menu-sub",
  menuEmpty: "ds-menu-empty",
} as const;

export function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

export function createColorDot(color?: string): HTMLElement {
  const dot = createEl("i", DS_CLASS.dot);
  dot.setAttribute("aria-hidden", "true");
  if (color) dot.style.setProperty("--tint", color);
  return dot;
}

export function createBadge(
  text: string,
  tone: "neutral" | "accent" | "positive" | "warning" | "danger" = "neutral",
  variant: "subtle" | "outline" | "solid" = "subtle",
): HTMLElement {
  const el = createEl("span", DS_CLASS.badge);
  el.dataset.tone = tone;
  el.dataset.variant = variant;
  el.append(createEl("span", DS_CLASS.badgeText, text));
  return el;
}

export function createProgressBar(
  pct: number,
  opts: {
    tint?: string;
    tone?: "tint" | "accent" | "muted";
    full?: boolean;
    size?: "sm" | "md";
  } = {},
): HTMLElement {
  const clamped = Math.max(0, Math.min(100, pct));
  const bar = createEl("span", DS_CLASS.pbar);
  bar.setAttribute("aria-hidden", "true");
  if (opts.full) bar.dataset.full = "true";
  bar.dataset.size = opts.size ?? (opts.full ? "md" : "sm");
  if (opts.tint) bar.style.setProperty("--tint", opts.tint);
  const fill = createEl("i", DS_CLASS.pbarFill);
  if (opts.tone && opts.tone !== "tint") fill.dataset.tone = opts.tone;
  fill.style.width = `${clamped.toFixed(1)}%`;
  bar.append(fill);
  return bar;
}

export interface ChanceBarUpdate {
  awayPct: string;
  homePct: string;
  awayShare: number;
  homeShare: number;
  awayFav: boolean;
  homeFav: boolean;
  paints?: readonly [string, string];
  teams?: readonly [string, string];
}

/** Canonical client updater for ChanceBar.astro DOM (keeps gridTemplateColumns and .fav in one place). */
export function updateChanceBar(bar: HTMLElement, next: ChanceBarUpdate): void {
  bar.style.gridTemplateColumns = `minmax(max-content, ${(next.awayShare * 100).toFixed(2)}fr) minmax(max-content, ${(next.homeShare * 100).toFixed(2)}fr)`;
  const spans = bar.querySelectorAll<HTMLElement>(":scope > span");
  const sides = [
    { el: spans[0], pct: next.awayPct, fav: next.awayFav, paint: next.paints?.[0], team: next.teams?.[0] },
    { el: spans[1], pct: next.homePct, fav: next.homeFav, paint: next.paints?.[1], team: next.teams?.[1] },
  ];
  for (const s of sides) {
    if (!s.el) continue;
    s.el.textContent = s.pct;
    s.el.classList.toggle("fav", s.fav);
    if (s.paint !== undefined) s.el.setAttribute("style", s.paint);
    if (s.team !== undefined) s.el.dataset.team = s.team;
  }
}

/** Canonical client updater for StackedBar.astro segment flex shares. */
export function updateStackedBar(bar: HTMLElement, shares: readonly number[]): void {
  const segs = bar.querySelectorAll<HTMLElement>(`:scope > .${DS_CLASS.sbarSeg}`);
  shares.forEach((share, i) => {
    const seg = segs[i];
    if (seg) seg.style.flex = `${Math.max(0, share).toFixed(2)} 0 0`;
  });
}

export function createTipRow(
  value: string,
  label: string,
  fill: string,
  ring?: string,
  shape: "box" | "dot" = "box",
): HTMLElement {
  const row = createEl("span", DS_CLASS.tipPart);
  const swatch = createEl("i");
  swatch.dataset.shape = shape;
  swatch.style.background = fill;
  if (ring) swatch.style.boxShadow = ring;
  row.append(swatch, createEl("strong", undefined, value), createEl("b", undefined, label));
  return row;
}

export interface ChartTipRow {
  value: string;
  label: string;
  fill: string;
  ring?: string;
}

/** Canonical line-chart tooltip renderer: date/context header on top, circular-dot data rows below. */
export function renderChartTip(tip: HTMLElement, header: string, rows: readonly ChartTipRow[]): void {
  const nodes: HTMLElement[] = [createEl("span", DS_CLASS.tipWho, header)];
  for (const r of rows) {
    nodes.push(createTipRow(r.value, r.label, r.fill, r.ring, "dot"));
  }
  tip.replaceChildren(...nodes);
}
