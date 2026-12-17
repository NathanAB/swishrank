// A player's rating chart (src/pages/players/[player].astro), rendered onto the unified .ds-lc LineChart
// system: team-colored runs, dashed vertical trade markers with team headers, No. 1 highlight bands,
// canonical HTML axes, and synchronized hover/touch/keyboard crosshair + tooltip readout.
import { renderChartTip } from "../design-system/client.ts";
import {
  LC_VIEWBOX_W,
  multiSeasonTicks,
  seasonDateTicks,
  type LineChartBand,
  type LineChartMarker,
} from "../design-system/line-chart.ts";
import { renderLineChart } from "../design-system/line-chart-client.ts";
import { dayWithYear, figure, placeLabel } from "../lib/format.ts";
import type { Sample } from "../lib/player-page.ts";
import { careerTimeline, fitAxis, GAP_BREAK, nearestIndex, plotLineRuns, teamLabels } from "../lib/player-plot.ts";
import { placeTip } from "./tip.ts";

/** What the page hands the chart: his samples, his teams by day, each season's first day and the teams' looks. */
export type ChartIn = {
  name: string;
  series: Sample[];
  stints: [string, string][];
  /** The first day of the season under way, or null for a player out of the league: his chart is his career. */
  seasonFrom: string | null;
  seasons: { label: string; from: string; to: string }[];
  teams: Record<string, { short: string; tint: string }>;
};

const num = (v: number) => figure(Math.round(v));
const VIEW_H = 300;
const STINT_LABEL_PX = 14;

function start(root: HTMLElement) {
  const d = JSON.parse(root.querySelector("[data-chart-data]")!.textContent!) as ChartIn;
  const area = root.querySelector<HTMLElement>("[data-chart]")!;
  const tip = root.querySelector<HTMLElement>("[data-tip]")!;
  const live = root.querySelector<HTMLElement>("[data-live]")!;
  const legend = root.querySelector<HTMLElement>("[data-legend]")!;
  const look = (a: string | undefined) => (a && d.teams[a]) || { short: a ?? "", tint: "var(--viz-line-muted)" };
  const teamOn = (day: string) => {
    let t = d.stints[0]?.[1];
    for (const [k, a] of d.stints) if (k <= day) t = a;
    return t;
  };
  let range: "season" | "career" = d.seasonFrom ? "season" : "career";
  for (const b of root.querySelectorAll<HTMLButtonElement>("button[data-value]")) {
    b.addEventListener("click", () => {
      range = b.dataset.value === "season" ? "season" : "career";
      for (const o of root.querySelectorAll("button[data-value]")) o.setAttribute("aria-pressed", String(o === b));
      draw();
    });
  }

  function draw() {
    const pts = range === "season" && d.seasonFrom ? d.series.filter(([day]) => day >= d.seasonFrom!) : d.series;
    if (!pts.length) return;
    const plotPxW = Math.max(220, (area.clientWidth || 640) - 44);
    const vs = pts.map((p) => p[1]);
    const tl = careerTimeline(pts.map(([day]) => day), d.seasons, range);
    const axis = fitAxis(Math.min(...vs), Math.max(...vs));
    const xPctAt = (u: number) => ((u - tl.lo) / tl.span) * 100;
    const xPct = (i: number) => xPctAt(tl.at[i]);
    const yPct = (v: number) => (1 - (v - axis.lo) / (axis.hi - axis.lo)) * 100;
    const xSvg = (i: number) => (xPct(i) / 100) * LC_VIEWBOX_W;
    const ySvg = (v: number) => (yPct(v) / 100) * VIEW_H;

    const bands: LineChartBand[] = [];
    if (tl.seasons.length > 1) {
      tl.seasons.forEach((s, k) => {
        if (k % 2 === 1) {
          const x0 = xPctAt(s.from);
          const x1 = xPctAt(s.to);
          if (x1 > x0) bands.push({ x0Pct: x0, x1Pct: x1, tone: "season" });
        }
      });
    }

    let oneFrom: number | null = null;
    const emitOne = (fromIdx: number, endIdx: number) => {
      bands.push({ x0Pct: xPct(fromIdx), x1Pct: Math.max(xPct(fromIdx) + 0.3, xPct(endIdx)), tone: "accent" });
    };
    pts.forEach(([, , rank], i) => {
      const gap = i > 0 && tl.at[i] - tl.at[i - 1] > GAP_BREAK;
      if (gap && oneFrom !== null) {
        emitOne(oneFrom, i - 1);
        oneFrom = null;
      }
      const isOne = rank === 1;
      if (isOne && oneFrom === null) oneFrom = i;
      if ((!isOne || i === pts.length - 1) && oneFrom !== null) {
        emitOne(oneFrom, isOne ? i : i - 1);
        oneFrom = null;
      }
    });

    const yTicks = axis.ticks.map((v) => ({
      y: ySvg(v),
      yPct: yPct(v),
      label: num(v),
      ref: v === 0,
    }));

    const xTicks =
      range === "season"
        ? seasonDateTicks(pts.map(([day]) => day), 44 / plotPxW, tl.at)
        : multiSeasonTicks(
            tl.seasons.map((s) => ({ label: s.label, xPct: xPctAt(s.from) })),
            (32 / plotPxW) * 100,
          );

    const stints: { team: string | undefined; i: number }[] = [];
    pts.forEach(([day], i) => {
      const team = teamOn(day);
      if (!stints.length || stints.at(-1)!.team !== team) stints.push({ team, i });
    });

    const markers: LineChartMarker[] = [];
    if (stints.length > 1) {
      const placed = teamLabels(
        stints.map((s, k) => ({ x: k === 0 ? 0 : (xPct(s.i) / 100) * plotPxW, text: look(s.team).short })),
        0,
        plotPxW,
        STINT_LABEL_PX,
      );
      stints.forEach((s, k) => {
        const pxPos = placed[k];
        markers.push({
          xPct: pxPos !== null ? (pxPos / plotPxW) * 100 : xPct(s.i),
          label: pxPos !== null ? look(s.team).short : undefined,
          labelAlign: "start",
          labelTone: "primary",
          line: false,
        });
        if (k > 0) {
          markers.push({ xPct: xPct(s.i), line: true });
        }
      });
    }

    const runs = plotLineRuns(
      pts.map(([day, v, , out], i) => ({
        x: xSvg(i),
        y: ySvg(v),
        at: tl.at[i],
        team: teamOn(day),
        out: Boolean(out),
      })),
    );

    const lastIdx = pts.length - 1;
    const lastTeam = look(stints.at(-1)?.team);
    const ariaLabel = `${d.name}'s rating${pts.length > 1 ? `, from ${num(pts[0][1])} on ${dayWithYear(pts[0][0])} to ${num(pts[lastIdx][1])} on ${dayWithYear(pts[lastIdx][0])}` : ""}. Use the arrow keys to read each day.`;

    const mounted = renderLineChart(
      area,
      {
        ariaLabel,
        height: VIEW_H,
        fillHeight: true,
        yLane: 44,
        yTicks,
        xTicks,
        bands,
        markers,
        focusable: true,
        series: [
          {
            id: d.name,
            name: d.name,
            tint: lastTeam.tint,
            tier: "primary",
            runs: runs.map((r) => ({
              points: r.pts.map((q) => `${q[0].toFixed(1)},${q[1].toFixed(1)}`).join(" "),
              dashed: r.dotted,
              tint: look(r.team).tint,
            })),
            endDot: {
              xPct: xPct(lastIdx),
              yPct: yPct(pts[lastIdx][1]),
              tint: lastTeam.tint,
              hollow: Boolean(pts[lastIdx][3]),
            },
          },
        ],
      },
      tip,
    );

    let cur = lastIdx;
    const show = (i: number, at?: PointerEvent) => {
      cur = i;
      const [day, v, rank, out] = pts[i];
      const xp = xPct(i);
      const yp = yPct(v);
      const t = look(teamOn(day));
      mounted.setCrosshair(xp);
      mounted.setHoverDots([{ xPct: xp, yPct: yp, tint: t.tint, hollow: Boolean(out) }]);
      const place = rank === null ? "" : placeLabel(rank, false);
      const detail = [place, t.short, out ? "Out" : ""].filter(Boolean).join(" · ");
      renderChartTip(tip, dayWithYear(day), [{ value: num(v), label: detail, fill: t.tint }]);
      tip.hidden = false;
      const box = mounted.plot.getBoundingClientRect();
      placeTip({
        tip,
        area: mounted.root,
        at: at ?? { clientX: box.left + (xp / 100) * box.width, clientY: box.top + (yp / 100) * box.height },
        side: at ? "beside" : "above-or-below",
      });
      if (!at) live.textContent = [dayWithYear(day), num(v), detail].filter(Boolean).join(", ");
    };

    const hide = () => {
      tip.hidden = true;
      mounted.setCrosshair(null);
      mounted.setHoverDots([]);
    };

    const sampleAt = (e: PointerEvent) => {
      const box = mounted.plot.getBoundingClientRect();
      const share = Math.max(0, Math.min(1, (e.clientX - box.left) / Math.max(1, box.width)));
      return nearestIndex(tl.at, tl.lo + share * tl.span);
    };

    mounted.plot.addEventListener("pointerdown", (e) => show(sampleAt(e), e));
    mounted.plot.addEventListener("pointermove", (e) => show(sampleAt(e), e));
    mounted.plot.addEventListener("pointerleave", (e) => {
      if (e.pointerType !== "touch") hide();
    });
    mounted.plot.addEventListener("pointercancel", hide);
    mounted.root.addEventListener("focus", () => show(cur));
    mounted.root.addEventListener("blur", hide);
    mounted.root.addEventListener("keydown", (e) => {
      const step = ({ ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity } as Record<string, number>)[e.key];
      if (step === undefined) return;
      e.preventDefault();
      show(Math.max(0, Math.min(pts.length - 1, cur + step)));
    });

    legend.hidden = !pts.some((p) => p[2] === 1);
  }

  let widthBucket = -1;
  let frame = 0;
  new ResizeObserver(() => {
    if (frame) cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      frame = 0;
      const next = Math.round(area.clientWidth / 40);
      if (next !== widthBucket) {
        widthBucket = next;
        draw();
      }
    });
  }).observe(area);
}

for (const root of document.querySelectorAll<HTMLElement>("[data-player-chart]")) start(root);
