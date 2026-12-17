// Unified geometry, axis-tick formatting, and label-spreading primitives for every SwishRank line chart.
// Browser-safe (zero Node/server imports) so SSR Astro components (LineChart.astro) and client renderers
// (line-chart-client.ts, player.ts, compare.ts, players.ts) produce the exact same coordinates and date labels.
import { monthShort, shortDay } from "../lib/format.ts";

/** Canonical SVG viewBox horizontal coordinate space across all fluid-width line charts. */
export const LC_VIEWBOX_W = 1000;

/** Canonical horizontal width of the direct-label leader elbow in px. */
export const LC_LEADER_W = 18;

export interface LineChartYTick {
  /** Y position as a percentage (0 = top, 100 = bottom) or px when rendered on a fixed-height plot. */
  yPct: number;
  /** Y coordinate inside the plot's viewBox height. */
  y: number;
  /** Formatted tick text (e.g. "1000", "40%", "150"). */
  label: string;
  /** True for a meaningful reference baseline (e.g. 1000 league avg, 0 replacement, 0% floor). */
  ref?: boolean;
}

export interface LineChartXTick {
  /** Horizontal position as a percentage (0..100). */
  xPct: number;
  /** Formatted tick text (e.g. "Nov 1", "Dec", "’24"). */
  label: string;
  /** Text alignment relative to xPct. */
  anchor?: "start" | "mid" | "end";
  /** Draw a 4px vertical tick mark anchored to the bottom of the plot (multi-season axes). */
  tickMark?: boolean;
  /** Optional container-query `data-fit` steps (used by PlayerTimelineChart). */
  fit?: string;
}

export interface LineChartBand {
  /** Start horizontal position as a percentage (0..100). */
  x0Pct: number;
  /** End horizontal position as a percentage (0..100). */
  x1Pct: number;
  /** Band semantic tone: subtle alternating season shading or accent No. 1 highlight. */
  tone: "season" | "accent";
}

export interface LineChartMarker {
  /** Horizontal position as a percentage (0..100). */
  xPct: number;
  /** Optional top-of-plot label text (e.g. "This game", "Regular season ends Apr 12", "Lakers"). */
  label?: string;
  /** Where the top label sits relative to xPct. */
  labelAlign?: "start" | "left" | "right";
  /** Label emphasis: muted for date markers, primary for team stint headers. */
  labelTone?: "muted" | "primary";
  /** Draw the vertical dashed marker line (default true; set false for an initial team stint header at x=0). */
  line?: boolean;
}

interface LineChartRun {
  /** SVG polyline points string in `0..LC_VIEWBOX_W` x `0..height` coordinates. */
  points: string;
  /** Render with unified dotted absence/trail pattern (`--ds-chart-line-dash`). */
  dashed?: boolean;
  /** Optional per-run color override (e.g. player traded mid-career). */
  tint?: string;
}

export interface LineChartSeries {
  /** Stable identifier (e.g. team abbr, player id/slug). */
  id: string;
  /** Human-readable series name. */
  name: string;
  /** Series line color (`#hex` or `var(--...)`) or CSS `--tint` value. */
  tint: string;
  /** Visual weight tier: primary (2px), dense (1.5px tinted rest), secondary (1.5px muted). */
  tier?: "primary" | "dense" | "secondary";
  /** One or more runs (solid + optional dotted trail/absence segments). */
  runs: readonly LineChartRun[];
  /** Optional end dot coordinate (xPct in 0..100, yPct in 0..100). */
  endDot?: { xPct: number; yPct: number; tint?: string; hollow?: boolean };
  /** Optional hyperlink when clicking a hovered series (e.g. RatingChart). */
  href?: string;
  /** Optional serialized daily rank string for highlight.ts (`data-ranks`). */
  ranks?: string;
  /** Optional data-team hook for site-wide cross-highlighting (`highlight.ts`). */
  teamAttr?: string;
  /** Optional data-abbr hook (`ExplainSeasonFan`, `TitleRace`). */
  abbrAttr?: string;
  /** Optional extra CSS class on polylines (e.g. `"named"` / `"other"` for ExplainSeasonFan). */
  lineClass?: string;
}

export interface LineChartEndLabel {
  /** Series id matching LineChartSeries.id. */
  id: string;
  /** Exact Y position of the line's endpoint (0..height). */
  y: number;
  /** Collision-resolved Y position of the label (0..height). */
  ly: number;
  /** Full desktop label text (e.g. "Spurs"). */
  text: string;
  /** Optional compact mobile text (e.g. "SA"). */
  shortText?: string;
  /** Optional trailing tabular figure (e.g. "27%", "1159"). */
  value?: string;
  /** Series color for leader line. */
  tint?: string;
  /** Optional column index (0 or 1) for dense 2-column staggered labels. */
  col?: number;
  /** Optional data-team attribute for highlight.ts. */
  teamAttr?: string;
  /** Optional data-abbr attribute. */
  abbrAttr?: string;
  /** Enable hover preview on the label (`data-preview`). */
  preview?: boolean;
}

/**
 * Canonical vertical collision-spreading algorithm for direct series labels.
 * Keeps every label as close to its true endpoint `y` as possible, separated by at least `pitch` px,
 * and clamped strictly within `[pad, height - pad]`.
 */
export function spreadLabels(ys: readonly number[], pitch: number, height: number, pad = Math.min(10, pitch / 2)): number[] {
  if (ys.length === 0) return [];
  type Item = { idx: number; y: number };
  type Cluster = { items: Item[]; sum: number; top: number; bot: number };

  const place = (c: Cluster) => {
    const span = (c.items.length - 1) * pitch;
    const minTop = pad;
    const maxTop = Math.max(minTop, height - pad - span);
    c.top = Math.min(Math.max(c.sum / c.items.length - span / 2, minTop), maxTop);
    c.bot = c.top + span;
  };

  const clusters: Cluster[] = ys
    .map((y, idx) => ({ idx, y }))
    .sort((a, b) => a.y - b.y || a.idx - b.idx)
    .map((item) => {
      const c: Cluster = { items: [item], sum: item.y, top: 0, bot: 0 };
      place(c);
      return c;
    });

  for (let merged = true; merged; ) {
    merged = false;
    for (let i = 0; i < clusters.length - 1; i++) {
      if (clusters[i].bot + pitch > clusters[i + 1].top + 0.01) {
        const next: Cluster = {
          items: [...clusters[i].items, ...clusters[i + 1].items],
          sum: clusters[i].sum + clusters[i + 1].sum,
          top: 0,
          bot: 0,
        };
        place(next);
        clusters.splice(i, 2, next);
        merged = true;
        break;
      }
    }
  }

  const out = new Array<number>(ys.length);
  for (const c of clusters) {
    c.items.forEach((item, k) => {
      out[item.idx] = c.top + k * pitch;
    });
  }
  return out;
}

/**
 * Canonical single-season X-axis date ticks shared by every single-season line chart.
 * - Short season (<= 60 calendar days): evenly stepped `MMM D` dates ending on the latest day.
 * - Full season (> 60 calendar days): month starts (`Nov`, `Dec`, `Jan`…), thinned cleanly when narrow.
 * Works identically for contiguous daily arrays and irregularly spaced calendar-day timelines (`u` positions).
 */
export function seasonDateTicks(
  days: readonly string[],
  minShare: number,
  positions?: readonly number[],
): LineChartXTick[] {
  const n = days.length;
  if (n < 2) return [];
  const u = positions ?? days.map((_, i) => i);
  const lo = u[0];
  const span = Math.max(1, u[n - 1] - lo);
  const xPctOf = (i: number) => ((u[i] - lo) / span) * 100;
  const epochDays = (Date.parse(days[n - 1]) - Date.parse(days[0])) / 86_400_000;

  if (epochDays > 60) {
    const firsts: number[] = [];
    let lastMonth = days[0].slice(0, 7);
    for (let i = 1; i < n; i++) {
      const m = days[i].slice(0, 7);
      if (m !== lastMonth) {
        lastMonth = m;
        // Pick the 1st of the month (or earliest sample in that month on weekly/sparse series).
        if (Number(days[i].slice(8)) <= 7) firsts.push(i);
      }
    }
    const maxLabels = Math.max(2, Math.min(6, Math.floor(1 / Math.max(0.12, minShare * 1.4))));
    const stride = Math.max(1, Math.ceil(firsts.length / maxLabels));
    const out: LineChartXTick[] = [];
    firsts.forEach((idx, j) => {
      if (j % stride !== 0) return;
      const pct = xPctOf(idx);
      if (pct < 4 || pct > 96) return;
      out.push({ xPct: pct, label: monthShort(days[idx].slice(0, 7)), anchor: "mid" });
    });
    return out;
  }

  // Short season (<= 60 calendar days): step back from the last day on clean calendar intervals.
  const k = Math.max(1, Math.ceil((n - 1) / 4), Math.ceil(2 * minShare * (n - 1)));
  const picks: number[] = [];
  for (let i = n - 1; i >= 1; i -= k) picks.unshift(i);
  // Ensure picked labels respect minShare in timeline space too (for non-uniform positions).
  const out: LineChartXTick[] = [];
  let prevPct = -Infinity;
  for (const idx of picks) {
    const pct = xPctOf(idx);
    const isLast = idx === n - 1;
    if (!isLast && pct < minShare * 50) continue;
    if (pct - prevPct < minShare * 115) {
      if (isLast && out.length) out.pop();
      else continue;
    }
    out.push({
      xPct: pct,
      label: shortDay(days[idx]),
      anchor: idx === 0 ? "start" : isLast ? "end" : "mid",
    });
    prevPct = pct;
  }
  return out;
}

/**
 * Canonical multi-season X-axis ticks (`’15`, `’16`, …) with 4px tick marks aligned to season starts.
 * Uses a uniform integer season stride when space is tight so labels step evenly (e.g. ’15, ’17, ’19, ’21).
 */
export function multiSeasonTicks(
  seasons: readonly { label: string; xPct: number }[],
  minGapPct = 6,
): LineChartXTick[] {
  const usable = seasons.filter((s) => s.xPct <= 96);
  if (!usable.length) return [];
  let stride = 1;
  while (stride < usable.length) {
    let fits = true;
    for (let i = stride; i < usable.length; i += stride) {
      if (usable[i].xPct - usable[i - stride].xPct < minGapPct) {
        fits = false;
        break;
      }
    }
    if (fits) break;
    stride++;
  }
  const out: LineChartXTick[] = [];
  for (let i = 0; i < usable.length; i += stride) {
    out.push({
      xPct: usable[i].xPct,
      label: `’${usable[i].label.slice(2, 4)}`,
      anchor: "start",
      tickMark: true,
    });
  }
  return out;
}

/** Formats an SVG leader elbow path from `(0, y)` to `(width, ly)`. */
export function leaderPath(y: number, ly: number, width = LC_LEADER_W, elbowStart = 5, elbowEnd = 13): string {
  const fy = y.toFixed(1);
  const fly = ly.toFixed(1);
  if (Math.abs(y - ly) < 0.8) return `M0,${fy}H${width}`;
  return `M0,${fy}L${elbowStart},${fy}L${elbowEnd},${fly}L${width},${fly}`;
}
