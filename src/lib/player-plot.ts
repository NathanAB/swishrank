// The arithmetic of a player's rating chart (src/scripts/player.ts), which the browser draws at the card's size: the
// rating axis fitted to his line, and where each team he played for is named over it. It imports nothing that holds
// state, so it ships to the browser.
import { textWidth } from "./text-width.ts";

/** A rating axis: its floor and ceiling, and a tick every `step` between them. */
export type Axis = { lo: number; hi: number; step: number; ticks: number[] };

/** Days left between consecutive seasons on a player's career chart, matching lib/player-chart.ts. */
export const SUMMER_GAP = 10;
/** Timeline gap, in days, across which a player's rating line breaks rather than bridging an absence. */
export const GAP_BREAK = 28;

const epochDay = (day: string) => Date.parse(day) / 86_400_000;

type SeasonBand = { label: string; from: number; to: number };
type Timeline = { at: number[]; lo: number; span: number; seasons: SeasonBand[] };

const STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200];
/** The most gaps between ticks an axis has. */
const MOST_GAPS = 5;

/** The axis for ratings from `min` to `max`: a little room past each, on round ticks, at most MOST_GAPS of them. */
export function fitAxis(min: number, max: number): Axis {
  const pad = Math.max(1, (max - min) * 0.08);
  const step = STEPS.find((s) => (max - min + 2 * pad) / s <= MOST_GAPS) ?? STEPS.at(-1)!;
  const lo = Math.floor((min - pad) / step) * step,
    hi = Math.ceil((max + pad) / step) * step;
  const ticks: number[] = [];
  for (let v = lo; v <= hi; v += step) ticks.push(v);
  return { lo, hi, step, ticks };
}

/** px a team's name keeps clear of the next. */
const AIR = 8;

/**
 * Where each team's name sits over the chart, from where his stretch with it starts (`x`) and the plot's `left` and
 * `right`: just right of the start, the first at the plot's left, each pulled left to end inside the plot and left
 * out (null) where it would run into the name before it.
 */
export function teamLabels(
  marks: readonly { x: number; text: string }[],
  left: number,
  right: number,
  size: number,
): (number | null)[] {
  let end = -Infinity;
  return marks.map((m, k) => {
    const w = textWidth(m.text) * size;
    const x = Math.min(k === 0 ? left : m.x + 4, right - w);
    if (x < left || x < end + AIR) return null;
    end = x + w;
    return x;
  });
}

/**
 * Places `days` on a calendar-day scale so weekly finished seasons and daily current-season samples share one pace:
 * seasons sit end to end with SUMMER_GAP days between them, keeping missed seasons in place between first and last.
 */
export function careerTimeline(
  days: readonly string[],
  seasons: readonly { label: string; from: string; to: string }[],
  mode: "season" | "career",
): Timeline {
  if (!days.length) return { at: [], lo: 0, span: 1, seasons: [] };
  if (mode === "season") {
    const start = epochDay(days[0]);
    const at = days.map((d) => epochDay(d) - start);
    return { at, lo: 0, span: Math.max(1, at.at(-1)!), seasons: [] };
  }
  const firstIdx = seasons.findIndex((s) => days[0] >= s.from && days[0] <= s.to);
  const lastDay = days.at(-1)!;
  const lastIdx = seasons.findIndex((s) => lastDay >= s.from && lastDay <= s.to);
  if (firstIdx < 0 || lastIdx < firstIdx) {
    const start = epochDay(days[0]);
    const at = days.map((d) => epochDay(d) - start);
    return { at, lo: 0, span: Math.max(1, at.at(-1)!), seasons: [] };
  }
  const active = seasons.slice(firstIdx, lastIdx + 1);
  const layout: { label: string; from: string; to: string; origin: number; start: number; end: number }[] = [];
  let offset = 0;
  for (const s of active) {
    const origin = epochDay(s.from);
    const dur = Math.max(0, epochDay(s.to) - origin);
    layout.push({ label: s.label, from: s.from, to: s.to, origin, start: offset, end: offset + dur });
    offset += dur + SUMMER_GAP;
  }
  const at = days.map((day) => {
    const s = layout.find((b) => day >= b.from && day <= b.to) ?? layout.at(-1)!;
    return s.start + (epochDay(day) - s.origin);
  });
  const lo = at[0];
  const hi = at.at(-1)!;
  const bands: SeasonBand[] = layout.map((s, k) => ({
    label: s.label,
    from: Math.max(lo, s.start),
    to: Math.min(hi, k + 1 < layout.length ? layout[k + 1].start : hi),
  }));
  return { at, lo, span: Math.max(1, hi - lo), seasons: bands };
}

/** Index of the position in `at` nearest `target`. */
export function nearestIndex(at: readonly number[], target: number): number {
  let best = 0;
  let dist = Infinity;
  for (let i = 0; i < at.length; i++) {
    const d = Math.abs(at[i] - target);
    if (d < dist) {
      dist = d;
      best = i;
    }
  }
  return best;
}

/** Places indexed timeline days on a calendar-day scale, seasons end to end SUMMER_GAP apart. */
export function indexPositions(days: readonly string[], seasons: readonly { from: number; to: number }[]): number[] {
  const u: number[] = [];
  let offset = 0;
  for (const s of seasons) {
    const origin = epochDay(days[s.from]);
    for (let i = s.from; i <= s.to; i++) u[i] = offset + epochDay(days[i]) - origin;
    offset = u[s.to] + SUMMER_GAP;
  }
  return u;
}

type PlotPoint = { x: number; y: number; at: number; team?: string; out?: boolean };
type PlotRun = { team: string | undefined; dotted: boolean; pts: [number, number][] };

/**
 * Splits a plotted rating series into solid active runs and dotted absence runs:
 * `out` stretches share boundary points with active stretches, and absences wider than GAP_BREAK
 * emit a two-point dotted bridge across the gap.
 */
export function plotLineRuns(pts: readonly PlotPoint[]): PlotRun[] {
  const runs: PlotRun[] = [];
  for (let i = 0; i < pts.length; i++) {
    const cur = pts[i];
    const dotted = Boolean(cur.out);
    const pt: [number, number] = [cur.x, cur.y];
    const prev = i > 0 ? pts[i - 1] : null;
    const gap = prev !== null && cur.at - prev.at > GAP_BREAK;
    if (gap) {
      const last = runs.at(-1)!;
      runs.push({ team: last.team, dotted: true, pts: [last.pts.at(-1)!, pt] });
      runs.push({ team: cur.team, dotted, pts: [pt] });
      continue;
    }
    const last = runs.at(-1);
    if (!last) {
      runs.push({ team: cur.team, dotted, pts: [pt] });
    } else if (last.team !== cur.team || last.dotted !== dotted) {
      if (!last.dotted && dotted) {
        runs.push({ team: cur.team, dotted: true, pts: [last.pts.at(-1)!, pt] });
      } else {
        last.pts.push(pt);
        runs.push({ team: cur.team, dotted, pts: [pt] });
      }
    } else {
      last.pts.push(pt);
    }
  }
  return runs;
}
