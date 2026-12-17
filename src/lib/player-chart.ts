// What the players page shows, worked out from the one table (lib/player-timeline.ts) and nothing else: the ranking
// on a day by points a game over replacement, who was No. 1 and for how long, where each sample and figure falls on
// the plot, each line cut where its player changes team, and the markup of every part that changes with the day or
// the range. The page draws its default view with these at build time and its script draws every other day and range
// with the same ones in the browser, so the two never disagree. It imports only types from server modules, so it ships to the browser.
import { seasonDateTicks } from "../design-system/line-chart.ts";
import { DS_TOKENS } from "../design-system/tokens.generated.ts";
import type { Abbr } from "./elo.ts";
import { dayWithYear, monthYear, rating, signed } from "./format.ts";
import type { ChartPlayer, PlayerTimeline as Table } from "./player-timeline.ts";
import { textWidth } from "./text-width.ts";

/** A team as the page draws it: its short name and its line colour (lib/tint.ts lineColor). */
export type TeamLook = { short: string; tint: string };
/** The players page's table: each player's points a game over replacement, without his rating, which the page doesn't draw. */
export type PlayerTimeline = Table<ChartPlayer>;
/** What the page's script fetches: the table, every team it names, and each player's page by his id. */
export type ChartData = PlayerTimeline & { teams: Record<Abbr, TeamLook>; links: Record<string, string> };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isTotal = (v: unknown): v is number | null => v === null || typeof v === "number";
const isStint = (v: unknown): v is [number, Abbr] => Array.isArray(v) && v.length === 2 && typeof v[0] === "number" && typeof v[1] === "string";
const isOutList = (v: unknown, n: number): v is number[] =>
  Array.isArray(v) && v.every((k) => typeof k === "number" && Number.isInteger(k) && k >= 0 && k < n);

/** The page's fetched table, checked whole, or null when it is not one. */
export function parseChartData(raw: unknown): ChartData | null {
  if (!isRecord(raw) || !Array.isArray(raw.days) || !Array.isArray(raw.seasons) || !Array.isArray(raw.players) || !isRecord(raw.teams) || !isRecord(raw.links)) return null;
  const days = raw.days.filter((d): d is string => typeof d === "string");
  const seasons = raw.seasons.flatMap((s) =>
    isRecord(s) && typeof s.id === "string" && typeof s.label === "string" && typeof s.from === "number" && typeof s.to === "number" ? [{ id: s.id, label: s.label, from: s.from, to: s.to }] : [],
  );
  const players = raw.players.flatMap((p) =>
    isRecord(p) && typeof p.id === "number" && typeof p.name === "string" && Array.isArray(p.total) && p.total.length === days.length && p.total.every(isTotal) && Array.isArray(p.stints) && p.stints.every(isStint) && (p.out === undefined || isOutList(p.out, days.length))
      ? [{ id: p.id, name: p.name, total: p.total, stints: p.stints, ...(p.out?.length ? { out: p.out } : {}) }]
      : [],
  );
  const teams = Object.entries(raw.teams).flatMap(([a, t]) => (isRecord(t) && typeof t.short === "string" && typeof t.tint === "string" ? [[a, { short: t.short, tint: t.tint }] as const] : []));
  const links = Object.entries(raw.links).filter((e): e is [string, string] => typeof e[1] === "string");
  const whole = days.length === raw.days.length && seasons.length === raw.seasons.length && players.length === raw.players.length && teams.length === Object.keys(raw.teams).length && links.length === Object.keys(raw.links).length;
  return whole && days.length > 0 && seasons.length > 0 ? { days, seasons, players, teams: Object.fromEntries(teams), links: Object.fromEntries(links) } : null;
}

/** Players in the day's list, and the fewest ranked players a sample needs before the page shows it. */
export const BOARD = 10;
/** Players whose lines are drawn in full and named at the day's line. */
export const FRONT = 5;
/** Days the timeline leaves for each summer between two seasons, so a season starts just right of the last. */
export const SUMMER_GAP = 10;
/** The plot's viewBox; the page stretches it across the card at this height in px. */
export const PLOT = { w: 1000, h: 420 } as const;
/** The axis's floor and its tick step, in rating points a game. A line that falls below the floor runs off the plot. */
export const AXIS = { lo: 20, step: 20 } as const;
/** The widths, in px, at which the strip under the plot is laid out again: a name shows from the first that fits it. */
export const STRIP_STEPS = [240, 360, 480, 600, 720, 840, 960, 1080] as const;

/** How far back the plot reaches: the newest season, or everything since the first full sample. */
export type Range = "season" | "all";
/** The ranges in the order the switch lists them. */
export const RANGES: readonly Range[] = ["season", "all"];
/** The range the page opens on, and the one its league-lines file draws. */
export const DEFAULT_RANGE: Range = "season";

const memo = <K extends object, V>(make: (k: K) => V) => {
  const cache = new WeakMap<K, V>();
  return (k: K) => (cache.has(k) ? cache.get(k)! : (cache.set(k, make(k)), cache.get(k)!));
};
const rankings = memo((t: PlayerTimeline) =>
  t.days.map((_, i) => t.players.filter((p) => p.total[i] !== null).sort((a, b) => b.total[i]! - a.total[i]! || a.name.localeCompare(b.name))),
);

/** The players ranked at sample `i`, most points a game over replacement first; an exact tie goes to the name first in the alphabet. */
export const ranking = (t: PlayerTimeline, i: number): ChartPlayer[] => rankings(t)[i];

/** The first sample with a full list: before it, too few players have their minutes for a ranking to mean much. */
export const firstFull = memo((t: PlayerTimeline) => Math.max(0, t.days.findIndex((_, i) => ranking(t, i).length >= BOARD)));

/** The player ranked first at sample `i`, from the first full sample on. */
export const leaderAt = (t: PlayerTimeline, i: number): ChartPlayer | undefined => (i < firstFull(t) ? undefined : ranking(t, i)[0]);

const outSet = memo((p: ChartPlayer) => new Set(p.out));
/** Whether `p` is ranked while out at sample `i`. */
export const isOut = (p: ChartPlayer, i: number): boolean => outSet(p).has(i);

/** The team a player was on at sample `i`: his stint then, or his first before it. */
export function teamAt(p: ChartPlayer, i: number): Abbr | undefined {
  let team = p.stints[0]?.[1];
  for (const [k, abbr] of p.stints) if (k <= i) team = abbr;
  return team;
}

/** "Jokic" from "Nikola Jokic": everything after the first name. */
export const surname = (name: string) => name.split(" ").slice(1).join(" ") || name;

const epochDay = (day: string) => Date.parse(day) / 86_400_000;

/** Where each sample falls on the timeline, in days: seasons end to end, each as long as its days, SUMMER_GAP apart. */
export const positions = memo((t: PlayerTimeline) => {
  const u: number[] = [];
  let offset = 0;
  for (const s of t.seasons) {
    for (let i = s.from; i <= s.to; i++) u[i] = offset + epochDay(t.days[i]) - epochDay(t.days[s.from]);
    offset = u[s.to] + SUMMER_GAP;
  }
  return u;
});

/** A range's first sample: the newest season's, or the first full sample's. */
export const rangeFrom = (t: PlayerTimeline, range: Range): number =>
  range === "all" ? firstFull(t) : Math.max(firstFull(t), t.seasons[t.seasons.length - 1].from);

/**
 * A range's name on the switch: "Since 2015" for the whole table, and the newest season by its own label, since
 * before a new season's first game the newest one with ratings is still the last.
 */
export function rangeLabel(t: PlayerTimeline, range: Range): string {
  switch (range) {
    case "season":
      return t.seasons[t.seasons.length - 1].label;
    case "all":
      return `Since ${t.days[firstFull(t)].slice(0, 4)}`;
    default: {
      const _exhaustive: never = range;
      return _exhaustive;
    }
  }
}

/**
 * A range drawn on PLOT: its samples, where each falls across (`x`), as any place on the timeline does (`across`, by
 * its position in days), where each rating falls down, and the axis's ticks.
 */
export type Frame = { from: number; to: number; x: (i: number) => number; across: (position: number) => number; y: (v: number) => number; ticks: number[] };

/** The frame of `range`, its rating axis reaching just past the highest rating in it. */
export function frame(t: PlayerTimeline, range: Range): Frame {
  const from = rangeFrom(t, range), to = t.days.length - 1;
  const u = positions(t);
  const span = u[to] - u[from] || 1;
  let max: number = AXIS.lo;
  for (const p of t.players) for (let i = from; i <= to; i++) if (p.total[i] !== null && p.total[i]! > max) max = p.total[i]!;
  const hi = Math.ceil(max / 10) * 10 + 5;
  const ticks: number[] = [];
  for (let v = AXIS.lo + AXIS.step; v <= hi; v += AXIS.step) ticks.push(v);
  const across = (position: number) => ((position - u[from]) / span) * PLOT.w;
  return { from, to, x: (i) => across(u[i]), across, y: (v) => (1 - (v - AXIS.lo) / (hi - AXIS.lo)) * PLOT.h, ticks };
}

/** The sample of `f` nearest a point `share` of the way across the plot. */
export function nearest(f: Frame, share: number): number {
  const at = share * PLOT.w;
  let best = f.from;
  for (let i = f.from; i <= f.to; i++) if (Math.abs(f.x(i) - at) < Math.abs(f.x(best) - at)) best = i;
  return best;
}

/** One stretch of a player's line: the team he played for then, whether he was out, and its points as an SVG points list. */
export type Segment = { team: Abbr | undefined; out: boolean; points: string };

/**
 * A player's line over a frame, cut where he has no rating and where he moves between playing and out; with `byTeam`,
 * also cut where he changes team, neighbouring stretches sharing their transition point so the line stays whole.
 */
export function segments(p: ChartPlayer, f: Frame, byTeam = true): Segment[] {
  const res: { team: Abbr | undefined; out: boolean; pts: string[] }[] = [];
  let run: (typeof res)[number] | null = null;
  let prevPt: string | null = null;
  for (let i = f.from; i <= f.to; i++) {
    const v = p.total[i];
    if (v === null) {
      run = null;
      prevPt = null;
      continue;
    }
    const team = byTeam ? teamAt(p, i) : undefined;
    const absent = isOut(p, i);
    const pt = `${f.x(i).toFixed(1)},${f.y(v).toFixed(1)}`;
    if (!run) {
      res.push((run = { team, out: absent, pts: [pt] }));
    } else if (run.team !== team || run.out !== absent) {
      if (!run.out && absent) {
        res.push((run = { team, out: true, pts: prevPt ? [prevPt, pt] : [pt] }));
      } else {
        run.pts.push(pt);
        res.push((run = { team, out: absent, pts: [pt] }));
      }
    } else {
      run.pts.push(pt);
    }
    prevPt = pt;
  }
  return res.map((s) => ({ team: s.team, out: s.out, points: s.pts.join(" ") }));
}

/** An unbroken stretch of samples, `from` to `to`, with one player first in every one. */
export type Run = { player: ChartPlayer; from: number; to: number };

/** Who was No. 1 from sample `from` to `to`, joined into runs. */
export function runsAtTop(t: PlayerTimeline, from: number, to: number): Run[] {
  const runs: Run[] = [];
  for (let i = from; i <= to; i++) {
    const lead = leaderAt(t, i);
    const last = runs.at(-1);
    if (!lead) continue;
    if (last && last.player === lead && last.to === i - 1) last.to = i;
    else runs.push({ player: lead, from: i, to: i });
  }
  return runs;
}

/** The first sample of the run at No. 1 that sample `i` is in. */
export function reignStart(t: PlayerTimeline, i: number): number {
  const lead = leaderAt(t, i);
  let k = i;
  while (k > firstFull(t) && leaderAt(t, k - 1) === lead) k--;
  return k;
}

/** Weeks a player had been No. 1 by sample `i`: each stretch from a sample he led to the next one, summers left out. */
export function weeksAtTop(t: PlayerTimeline, p: ChartPlayer, i: number): number {
  let days = 0;
  for (const s of t.seasons) {
    for (let k = Math.max(s.from, firstFull(t)); k < Math.min(s.to, i); k++) {
      if (leaderAt(t, k) === p) days += epochDay(t.days[k + 1]) - epochDay(t.days[k]);
    }
  }
  return days / 7;
}

/** Labels' tops, in plot px, from their points' `ys`: each at least `pitch` below the one above, all inside `h`. */
export function spread(ys: readonly number[], pitch: number, h: number): number[] {
  const order = ys.map((y, k) => ({ y, k })).sort((a, b) => a.y - b.y);
  const at = order.map((o) => o.y);
  for (let j = 0; j < at.length; j++) at[j] = Math.max(at[j], j ? at[j - 1] + pitch : pitch / 2);
  for (let j = at.length - 1; j >= 0; j--) at[j] = Math.min(at[j], j < at.length - 1 ? at[j + 1] - pitch : h - pitch / 2);
  const out: number[] = [];
  order.forEach((o, j) => (out[o.k] = at[j]));
  return out;
}

/** px a label keeps clear of the end of its block. */
const LABEL_AIR = 6;
/** px between two blocks of the strip. */
const STRIP_GAP = 2;

/** A label's width in px set at `size` px, with its air. Measured bold, wider than it sets, so one shown is never cut. */
const labelWidth = (text: string, size: number) => textWidth(text) * size + LABEL_AIR;

/** The strip widths, of STRIP_STEPS, at which a label `text` set at `size` px fits in a block `share` of the strip wide. */
export const fitSteps = (text: string, size: number, share: number): number[] =>
  STRIP_STEPS.filter((w) => share * w >= labelWidth(text, size) + STRIP_GAP);

/**
 * The strip widths at which each of a row of labels shows, `share` of the way across, set at `size` px: at each width
 * the labels are taken left to right, each kept where it starts clear of the last one kept and ends inside the row.
 */
export function rowSteps(marks: readonly { text: string; share: number }[], size: number): number[][] {
  const out = marks.map((): number[] => []);
  for (const w of STRIP_STEPS) {
    let end = -Infinity;
    marks.forEach((m, k) => {
      const x = m.share * w, right = x + labelWidth(m.text, size);
      if (x < end || right > w) return;
      out[k].push(w);
      end = right;
    });
  }
  return out;
}

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ESCAPES[c]);
const pct = (px: number) => `${((px / PLOT.w) * 100).toFixed(3)}%`;
const look = (d: ChartData, abbr: Abbr | undefined): TeamLook => (abbr && d.teams[abbr]) || { short: abbr ?? "", tint: "var(--viz-line-muted)" };
/** A strip name's and a season label's size in px, as tokens.css sets --type-micro and --type-caption: a label is measured at the size it is set. */
export const LABEL_PX = { tiny: 14, small: 16 } as const;
const fit = (steps: readonly number[]) => (steps.length ? ` data-fit="${steps.join(" ")}"` : "");

/** Every kept player's line in grey, one polyline per stretch: the league-lines file's and the plot's background. */
export const greyLines = (t: PlayerTimeline, f: Frame) =>
  t.players
    .flatMap((p) => segments(p, f, false))
    .map((s) => `<polyline${s.out ? ' class="ds-lc-gap"' : ""} vector-effect="non-scaling-stroke" points="${s.points}"/>`)
    .join("");

/** The league-lines file (src/pages/players/lines.svg.ts): the default range's grey lines, which the page draws through <use>. */
export const linesFile = (t: PlayerTimeline) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PLOT.w} ${PLOT.h}"><g id="lines" fill="none" stroke="currentColor" stroke-width="${DS_TOKENS.chart.strokeBg}" stroke-linejoin="round">${greyLines(t, frame(t, DEFAULT_RANGE))}</g></svg>`;

/** The rating axis's labels, each at its tick's height. */
export const tickLabels = (f: Frame) =>
  f.ticks.map((v) => `<span class="ds-lc-ytick" style="top:${((f.y(v) / PLOT.h) * 100).toFixed(3)}%">${v}</span>`).join("");

/** The plot's background season bands (multi-season) and horizontal tick gridlines. */
export function gridLines(t: PlayerTimeline, f: Frame): string {
  const visSeasons = t.seasons.filter((s) => s.to > f.from);
  const bands = visSeasons.length > 1
    ? visSeasons.flatMap((s, idx) => {
        if (idx % 2 !== 1) return [];
        const x0 = f.x(Math.max(f.from, s.from));
        const x1 = idx + 1 < visSeasons.length ? f.x(visSeasons[idx + 1].from) : PLOT.w;
        const w = x1 - x0;
        return w > 0 ? [`<rect class="ds-lc-band" x="${x0.toFixed(1)}" y="0" width="${w.toFixed(1)}" height="${PLOT.h}"/>`] : [];
      })
    : [];
  const rules = f.ticks.map((v) => `<path class="ds-lc-grid" d="M0,${f.y(v).toFixed(1)}H${PLOT.w}"/>`);
  return [...bands, ...rules].join("");
}

/** Whether a hex fill is light enough to take dark ink for readable contrast inside a solid bar. */
const needsDarkInk = (tint: string): boolean => {
  if (!/^#[0-9a-f]{6}$/i.test(tint)) return false;
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(tint.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.32;
};

/** The strip of who was No. 1: a block per run in his team's colour then, named inside where the name fits. */
export function strip(d: ChartData, f: Frame, runs: readonly Run[]): string {
  return runs.map((r, k) => {
    const left = f.x(r.from), right = k + 1 < runs.length ? f.x(runs[k + 1].from) : f.x(r.to);
    const name = surname(r.player.name);
    const tint = look(d, teamAt(r.player, r.from)).tint;
    const ink = needsDarkInk(tint) ? ' data-ink="dark"' : "";
    return `<button type="button" tabindex="-1" data-run="${k}"${ink}${fit(fitSteps(name, LABEL_PX.tiny, (right - left) / PLOT.w))} title="${esc(`${r.player.name}, ${dayWithYear(d.days[r.from])}`)}" style="left:${pct(left)};width:calc(${pct(right - left)} - ${STRIP_GAP}px);--tint:${tint}"><span>${esc(name)}</span></button>`;
  }).join("");
}

/** The labels under the strip: apostrophe season years with tick marks for multi-season, or canonical single-season dates. */
export function axisLabels(t: PlayerTimeline, f: Frame): string {
  const u = positions(t);
  const seasons = t.seasons.filter((s) => s.to > f.from);
  if (seasons.length > 1) {
    const marks = seasons.map((s) => ({
      text: `’${s.label.slice(2, 4)}`,
      x: f.x(Math.max(s.from, f.from)),
    }));
    const steps = rowSteps(marks.map((m) => ({ text: m.text, share: m.x / PLOT.w })), LABEL_PX.tiny);
    return marks
      .map((m, k) => `<span class="ds-lc-xtick" data-mark="true"${fit(steps[k])} style="left:${pct(m.x)}">${esc(m.text)}</span>`)
      .join("");
  }
  const days = t.days.slice(f.from, f.to + 1);
  const pos = u.slice(f.from, f.to + 1);
  const ticks = seasonDateTicks(days, 44 / 520, pos);
  return ticks
    .map((tk) => `<span class="ds-lc-xtick" data-anchor="${tk.anchor ?? "mid"}" style="left:${tk.xPct.toFixed(3)}%">${esc(tk.label)}</span>`)
    .join("");
}

/** One ranked player row in the Top 10 FLIP leaderboard. */
export type BoardRow = {
  id: number;
  rank: number;
  name: string;
  link: string | undefined;
  team: string | undefined;
  tint: string;
  out: boolean;
  barPct: number;
  rating: string;
};

/** One day as the page shows it: the header's No. 1, the top five on the plot and the Top 10. */
export type DayView = {
  i: number;
  date: string;
  /** The No. 1: his name, his team's short name and line colour, his points a game over replacement, when his run at No. 1 began, and whether he is out. */
  lead: { name: string; link: string | undefined; team: string; tint: string; total: string; since: string; out: boolean };
  figures: { label: string; value: string }[];
  /** The top five's full lines, worst first so the best draws on top. */
  lines: string;
  /** Their dots and labels at the day's line. */
  marks: string;
  /** The day's line, across the plot as a share in percent. */
  at: string;
  board: BoardRow[];
  /** The strip's run that holds the day, or -1. */
  run: number;
};

/** Labels flip to the left of the day's line past this share of the plot, so they stay inside it. */
const FLIP = 0.78;
/** px between two labels' tops (24px caption line-height + 2px breathing room). */
const PITCH = 26;

/** Sample `i` as the page shows it on frame `f`, whose runs at No. 1 are `runs`. */
export function dayView(d: ChartData, f: Frame, runs: readonly Run[], i: number): DayView {
  const order = ranking(d, i);
  const top = order.slice(0, BOARD), five = top.slice(0, FRONT);
  const [lead, second] = top;
  const lt = look(d, teamAt(lead, i));
  const x = f.x(i);
  const ys = five.map((p) => f.y(p.total[i]!));
  const ly = spread(ys, PITCH, PLOT.h);
  const flip = x / PLOT.w > FLIP;
  const best = lead.total[i]!;
  const since = monthYear(d.days[reignStart(d, i)].slice(0, 7));
  return {
    i,
    date: dayWithYear(d.days[i]),
    lead: { name: lead.name, link: d.links[lead.id], team: lt.short, tint: lt.tint, total: rating(best), since, out: isOut(lead, i) },
    figures: [
      { label: "Rating", value: rating(best) },
      { label: "Lead over No. 2", value: second ? signed(Math.round(best) - Math.round(second.total[i]!)) : "–" },
      { label: "No. 1 since", value: since },
      { label: "Total weeks at No. 1", value: String(Math.round(weeksAtTop(d, lead, i))) },
    ],
    lines: [...five]
      .reverse()
      .flatMap((p) => segments(p, f).map((s) => `<polyline class="ds-lc-line"${s.out ? ' data-dashed="true"' : ""} style="--tint:${look(d, s.team).tint}" points="${s.points}"/>`))
      .join(""),
    marks: five.map((p, k) => {
      const tint = look(d, teamAt(p, i)).tint;
      const absent = isOut(p, i);
      const yPct = `${((ys[k] / PLOT.h) * 100).toFixed(3)}%`;
      const lyPct = `${((ly[k] / PLOT.h) * 100).toFixed(3)}%`;
      return `<i class="ds-lc-dot"${absent ? ' data-hollow="true"' : ""} style="left:${pct(x)};top:${yPct};--tint:${tint}"></i><span class="ds-lc-float"${flip ? ' data-flip="true"' : ""}${absent ? ' data-out="true"' : ""} style="left:${pct(x)};top:${lyPct}"><b>${k + 1}</b> ${esc(surname(p.name))}</span>`;
    }).join(""),
    at: pct(x),
    board: top.map((p, k) => {
      const abbr = teamAt(p, i);
      const t = look(d, abbr);
      const absent = isOut(p, i);
      const barPct = Math.max(0, (p.total[i]! / best) * 100);
      return {
        id: p.id,
        rank: k + 1,
        name: p.name,
        link: d.links[p.id],
        team: abbr,
        tint: t.tint,
        out: absent,
        barPct,
        rating: rating(p.total[i]!),
      };
    }),
    run: runs.findIndex((r) => r.from <= i && i <= r.to),
  };
}
