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
  alignRight: "ds-cell-r",
  alignCenter: "ds-cell-c",
  dot: "ds-dot",
  badge: "ds-badge",
  chip: "ds-chip",
  chipMeta: "ds-chip-meta",
  chipRemove: "ds-chip-rm",
  tip: "ds-tip",
  tipWho: "ds-tip-who",
  tipPart: "ds-tip-part",
  tipFoot: "ds-tip-foot",
  empty: "ds-empty",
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
): HTMLElement {
  const el = createEl("span", DS_CLASS.badge, text);
  el.dataset.tone = tone;
  el.dataset.variant = "outline";
  return el;
}

export function createTipRow(
  value: string,
  label: string,
  fill: string,
  ring?: string,
): HTMLElement {
  const row = createEl("span", DS_CLASS.tipPart);
  const swatch = createEl("i");
  swatch.style.background = fill;
  if (ring) swatch.style.boxShadow = ring;
  row.append(
    swatch,
    createEl("strong", undefined, value),
    createEl("b", undefined, label),
  );
  return row;
}
