// Client-side renderer for the unified SwishRank LineChart (.ds-lc).
// Produces the exact same DOM structure and CSS classes as src/design-system/viz/LineChart.astro so
// dynamic charts (PlayerCareerChart, CompareChart) stay visually indistinguishable from SSR charts.
import { createEl } from "./client.ts";
import {
  LC_VIEWBOX_W,
  type LineChartBand,
  type LineChartMarker,
  type LineChartSeries,
  type LineChartXTick,
  type LineChartYTick,
} from "./line-chart.ts";

const SVG_NS = "http://www.w3.org/2000/svg";

export interface ClientLineChartSpec {
  ariaLabel: string;
  height: number;
  mobileHeight?: number;
  fillHeight?: boolean;
  yLane?: number;
  yTicks: readonly LineChartYTick[];
  xTicks: readonly LineChartXTick[];
  bands?: readonly LineChartBand[];
  markers?: readonly LineChartMarker[];
  series: readonly LineChartSeries[];
  focusable?: boolean;
}

export interface MountedLineChart {
  root: HTMLElement;
  plot: HTMLElement;
  cross: HTMLElement;
  dotsLayer: HTMLElement;
  setCrosshair: (xPct: number | null) => void;
  setHoverDots: (dots: readonly { xPct: number; yPct: number; tint: string; hollow?: boolean }[]) => void;
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number | undefined>,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined) node.setAttribute(k, String(v));
  }
  return node;
}

/**
 * Renders a complete `.ds-lc` line chart DOM tree inside `host` (keeping any existing `<Tooltip />` node
 * in `host` untouched when passed as `tip`). Returns handles to the plot, crosshair, and hover-dot layer.
 */
export function renderLineChart(
  host: HTMLElement,
  spec: ClientLineChartSpec,
  tip?: HTMLElement | null,
): MountedLineChart {
  const W = LC_VIEWBOX_W;
  const H = spec.height;
  const markers = spec.markers ?? [];
  const bands = spec.bands ?? [];
  const hasTopLabels = markers.some((m) => m.label);

  const root = createEl("div", "ds-lc");
  if (spec.fillHeight) root.dataset.fill = "true";
  root.setAttribute("role", spec.focusable ? "group" : "img");
  root.setAttribute("aria-label", spec.ariaLabel);
  if (spec.focusable) root.tabIndex = 0;
  root.style.setProperty("--lc-h", `${H}px`);
  if (spec.mobileHeight) root.style.setProperty("--lc-h-sm", `${spec.mobileHeight}px`);
  if (spec.yLane) root.style.setProperty("--lc-y", `${spec.yLane}px`);

  // Row 1: optional top marker / team stint labels
  if (hasTopLabels) {
    const top = createEl("div", "ds-lc-top");
    top.dataset.hasLabels = "true";
    top.setAttribute("aria-hidden", "true");
    for (const m of markers) {
      if (!m.label) continue;
      const lbl = createEl("span", "ds-lc-mark-label", m.label);
      lbl.dataset.align = m.labelAlign ?? "right";
      lbl.dataset.tone = m.labelTone ?? "muted";
      lbl.style.left = `${m.xPct.toFixed(2)}%`;
      top.append(lbl);
    }
    root.append(top);
  }

  // Row 2, Col 1: Y-axis HTML ticks
  const yLane = createEl("div", "ds-lc-y");
  yLane.setAttribute("aria-hidden", "true");
  for (const t of spec.yTicks) {
    const span = createEl("span", "ds-lc-ytick", t.label);
    if (t.ref) span.dataset.ref = "true";
    span.style.top = `${t.yPct.toFixed(3)}%`;
    yLane.append(span);
  }
  root.append(yLane);

  // Row 2, Col 2: Plot area (SVG + HTML overlay)
  const plot = createEl("div", "ds-lc-plot");
  const svg = svgEl("svg", {
    class: "ds-lc-svg",
    viewBox: `0 0 ${W} ${H}`,
    preserveAspectRatio: "none",
    "aria-hidden": "true",
  });

  for (const b of bands) {
    const x0 = (b.x0Pct / 100) * W;
    const w = Math.max(2, ((b.x1Pct - b.x0Pct) / 100) * W);
    svg.append(
      svgEl("rect", {
        class: "ds-lc-band",
        "data-tone": b.tone,
        x: x0.toFixed(1),
        y: 0,
        width: w.toFixed(1),
        height: H,
      }),
    );
    if (b.tone === "accent") {
      svg.append(
        svgEl("line", {
          class: "ds-lc-band-edge",
          x1: x0.toFixed(1),
          x2: (x0 + w).toFixed(1),
          y1: 0,
          y2: 0,
        }),
      );
    }
  }

  for (const t of spec.yTicks) {
    svg.append(
      svgEl("path", {
        class: "ds-lc-grid",
        "data-ref": t.ref ? "true" : undefined,
        d: `M0,${t.y.toFixed(1)}H${W}`,
      }),
    );
  }

  for (const m of markers) {
    if (m.line === false) continue;
    const mx = ((m.xPct / 100) * W).toFixed(1);
    svg.append(svgEl("path", { class: "ds-lc-marker", d: `M${mx},0V${H}` }));
  }

  const linesGroup = svgEl("g", { "data-lines": "" });
  for (const s of spec.series) {
    for (const r of s.runs) {
      const poly = svgEl("polyline", {
        class: "ds-lc-line",
        "data-tier": s.tier,
        "data-dashed": r.dashed ? "true" : undefined,
        points: r.points,
      });
      poly.style.setProperty("--tint", r.tint ?? s.tint);
      linesGroup.append(poly);
    }
  }
  svg.append(linesGroup);

  const overlay = createEl("div", "ds-lc-overlay");
  overlay.setAttribute("aria-hidden", "true");
  const cross = createEl("div", "ds-lc-cross");
  overlay.append(cross);

  for (const s of spec.series) {
    if (!s.endDot) continue;
    const dot = createEl("span", "ds-lc-dot ds-lc-end-dot");
    if (s.endDot.hollow) dot.dataset.hollow = "true";
    dot.style.setProperty("--tint", s.endDot.tint ?? s.tint);
    dot.style.left = `${s.endDot.xPct.toFixed(3)}%`;
    dot.style.top = `${s.endDot.yPct.toFixed(3)}%`;
    overlay.append(dot);
  }

  const dotsLayer = createEl("div", "ds-lc-dots");
  overlay.append(dotsLayer);
  plot.append(svg, overlay);
  root.append(plot);

  // Row 4, Col 2: X-axis HTML ticks
  const xLane = createEl("div", "ds-lc-x");
  xLane.setAttribute("aria-hidden", "true");
  for (const t of spec.xTicks) {
    const span = createEl("span", "ds-lc-xtick", t.label);
    span.dataset.anchor = t.anchor ?? "mid";
    if (t.tickMark) span.dataset.mark = "true";
    span.style.left = `${t.xPct.toFixed(3)}%`;
    xLane.append(span);
  }
  root.append(xLane);

  if (tip) {
    root.append(tip);
    host.replaceChildren(root);
  } else {
    host.replaceChildren(root);
  }

  const setCrosshair = (xPct: number | null) => {
    if (xPct === null) {
      cross.classList.remove("on");
      return;
    }
    cross.style.left = `${xPct.toFixed(3)}%`;
    cross.classList.add("on");
  };

  const setHoverDots = (dots: readonly { xPct: number; yPct: number; tint: string; hollow?: boolean }[]) => {
    dotsLayer.replaceChildren(
      ...dots.map((d) => {
        const el = createEl("span", "ds-lc-dot");
        if (d.hollow) el.dataset.hollow = "true";
        el.style.setProperty("--tint", d.tint);
        el.style.left = `${d.xPct.toFixed(3)}%`;
        el.style.top = `${d.yPct.toFixed(3)}%`;
        return el;
      }),
    );
  };

  return { root, plot, cross, dotsLayer, setCrosshair, setHoverDots };
}
