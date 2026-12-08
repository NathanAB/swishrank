// Single-season NBA player rank curve template (inverted rank axis: moving up = higher rank).
// Caches the computed player timeline in .cache/cards/ keyed by latest scored game so repeated
// lookups for any player render in < 1s.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DS_TOKENS } from "../../../src/design-system/tokens.generated.ts";
import type { Abbr, Team } from "../../../src/lib/elo.ts";
import { siteInputs } from "../../../src/lib/inputs.ts";
import { walkTimeline } from "../../../src/lib/player-timeline.ts";
import { lineColor } from "../../../src/lib/tint.ts";
import { listed, seasons } from "../../seasons-on-file.ts";
import { brandLockup, COLORS, h, REPO_ROOT, type SatoriNode } from "../kit.ts";

export interface PlayerRankPoint {
  day: string;
  rank: number;
  pool: number;
}

export interface PlayerRankCardInput {
  name: string;
  seasonLabel: string;
  series: PlayerRankPoint[];
  lineColor: string;
  title?: string;
}

export interface PlayerRankLayout {
  tree: SatoriNode;
  width: number;
  height: number;
}

const POS = DS_TOKENS.color.positive; // #ff631a
const NEG = DS_TOKENS.color.danger; // #8a9bb5

const W = 1200;
const H = 675;
const PAD_X = 64;
const PAD_TOP = 52;
const PAD_BOT = 48;
const Y_AXIS_W = 62;
const RIGHT_W = 116;
const PLOT_W = W - PAD_X * 2 - Y_AXIS_W - RIGHT_W; // 894
const PLOT_H = 408;
const SVG_PAD_L = 10;

/** Choose clean, readable rank bounds and 3–4 ticks (never < 1) for any player's rank trajectory. */
export function rankScale(ranks: readonly number[]): {
  top: number;
  bot: number;
  ticks: number[];
} {
  const minR = Math.min(...ranks);
  const maxR = Math.max(...ranks);
  const span = Math.max(12, maxR - minR);
  const step =
    span <= 25
      ? 10
      : span <= 65
        ? 20
        : span <= 140
          ? 40
          : span <= 240
            ? 50
            : 100;

  const top = Math.max(1, Math.floor((minR - step * 0.4) / step) * step || 1);
  const bot = Math.ceil((maxR + step * 0.4) / step) * step;

  const ticks: number[] = [];
  if (top === 1 && minR <= step) ticks.push(1);
  const firstTick = Math.ceil((top === 1 ? step : top) / step) * step;
  for (let v = firstTick; v <= bot; v += step) {
    if (
      v >= top &&
      v <= bot &&
      (!ticks.length || v - ticks[ticks.length - 1] >= step * 0.6)
    ) {
      ticks.push(v);
    }
  }
  return { top, bot: Math.max(bot, top + step), ticks };
}

function formatTickDay(day: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day}T12:00:00Z`));
}

/** Build the complete Satori tree for a single-season player rank trajectory card. */
export function buildPlayerRankCard(
  input: PlayerRankCardInput,
): PlayerRankLayout {
  if (input.series.length < 2)
    throw new Error(
      "buildPlayerRankCard requires at least 2 daily rank points",
    );
  const series = input.series;
  const n = series.length;
  const {
    top: rkTop,
    bot: rkBot,
    ticks: yTicks,
  } = rankScale(series.map((p) => p.rank));

  const xPos = (i: number) => (i / (n - 1)) * PLOT_W;
  const yPos = (rk: number) => ((rk - rkTop) / (rkBot - rkTop)) * PLOT_H;

  const pts = series
    .map(
      (p, i) =>
        `${(SVG_PAD_L + xPos(i)).toFixed(1)},${yPos(p.rank).toFixed(1)}`,
    )
    .join(" ");
  const first = series[0];
  const last = series[n - 1];
  const firstX = xPos(0);
  const firstY = yPos(first.rank);
  const lastX = xPos(n - 1);
  const lastY = yPos(last.rank);
  const gained = first.rank - last.rank; // positive = climbed toward #1

  // Place start label opposite the initial slope so it never collides with the line
  const earlyAvg =
    series.slice(1, Math.min(4, n)).reduce((s, p) => s + p.rank, 0) /
    Math.min(3, n - 1);
  const risingEarly = earlyAvg < first.rank; // smaller rank = line goes UP
  const startLabelTop = risingEarly ? firstY + 14 : firstY - 28;

  const xIndices = [
    0,
    Math.round((n - 1) / 3),
    Math.round(((n - 1) * 2) / 3),
    n - 1,
  ];
  const pool = last.pool;
  const deltaColor = gained > 0 ? POS : NEG;
  const triPts = gained > 0 ? "5,1 10,9 0,9" : "0,1 10,1 5,9";

  const tree = h(
    "div",
    {
      style: {
        width: W,
        height: H,
        display: "flex",
        background: COLORS.ground,
        color: COLORS.textPrimary,
        fontFamily: "IBM Plex Sans",
      },
    },
    h(
      "div",
      {
        style: {
          flexGrow: 1,
          display: "flex",
          flexDirection: "column",
          margin: `${PAD_TOP}px ${PAD_X}px ${PAD_BOT}px`,
        },
      },
      // Header
      h(
        "div",
        {
          style: {
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
          },
        },
        h(
          "div",
          { style: { display: "flex", flexDirection: "column", gap: 6 } },
          h(
            "div",
            {
              style: {
                display: "flex",
                fontFamily: "Space Grotesk",
                fontSize: 42,
                fontWeight: 700,
                letterSpacing: "-0.02em",
                lineHeight: 1.08,
              },
            },
            input.title ?? input.name,
          ),
          h(
            "div",
            {
              style: { display: "flex", fontSize: 20, color: COLORS.textMuted },
            },
            `${input.seasonLabel} rank · ${pool} NBA players`,
          ),
        ),
        brandLockup(24, 19),
      ),

      // Bare plot directly on canvas
      h(
        "div",
        {
          style: {
            position: "relative",
            display: "flex",
            width: Y_AXIS_W + PLOT_W + RIGHT_W,
            height: PLOT_H + 38,
            marginTop: "auto",
          },
        },
        ...yTicks.map((t) =>
          h(
            "div",
            {
              style: {
                position: "absolute",
                top: yPos(t) - 10,
                left: 0,
                width: Y_AXIS_W - 14,
                display: "flex",
                justifyContent: "flex-end",
                fontFamily: "IBM Plex Mono",
                fontSize: 15,
                color: COLORS.textMuted,
              },
            },
            `#${t}`,
          ),
        ),

        h(
          "svg",
          {
            width: PLOT_W + SVG_PAD_L + 16,
            height: PLOT_H + 16,
            viewBox: `0 0 ${PLOT_W + SVG_PAD_L + 16} ${PLOT_H + 16}`,
            style: { position: "absolute", top: 0, left: Y_AXIS_W - SVG_PAD_L },
          },
          ...yTicks.map((t) =>
            h("path", {
              d: `M${SVG_PAD_L},${yPos(t).toFixed(1)}H${SVG_PAD_L + PLOT_W}`,
              stroke: COLORS.grid,
              "stroke-width": 1.2,
            }),
          ),
          h("polyline", {
            points: pts,
            fill: "none",
            stroke: input.lineColor,
            "stroke-width": 4.2,
            "stroke-linejoin": "round",
            "stroke-linecap": "round",
          }),
          h("circle", {
            cx: (SVG_PAD_L + firstX).toFixed(1),
            cy: firstY.toFixed(1),
            r: 4.5,
            fill: input.lineColor,
            stroke: COLORS.ground,
            "stroke-width": 2,
          }),
          h("circle", {
            cx: (SVG_PAD_L + lastX).toFixed(1),
            cy: lastY.toFixed(1),
            r: 6,
            fill: input.lineColor,
            stroke: COLORS.ground,
            "stroke-width": 2.5,
          }),
        ),

        // Direct start rank label
        h(
          "div",
          {
            style: {
              position: "absolute",
              top: startLabelTop,
              left: Y_AXIS_W + firstX - 4,
              display: "flex",
              fontFamily: "IBM Plex Mono",
              fontSize: 16,
              fontWeight: 600,
              color: COLORS.textSecondary,
            },
          },
          `#${first.rank}`,
        ),

        // Direct end rank label + movement delta
        h(
          "div",
          {
            style: {
              position: "absolute",
              top: lastY - 22,
              left: Y_AXIS_W + lastX + 14,
              display: "flex",
              flexDirection: "column",
              gap: 4,
            },
          },
          h(
            "div",
            {
              style: {
                display: "flex",
                fontFamily: "IBM Plex Mono",
                fontSize: 24,
                fontWeight: 700,
                color: COLORS.textPrimary,
                lineHeight: 1.05,
              },
            },
            `#${last.rank}`,
          ),
          ...(gained !== 0
            ? [
                h(
                  "div",
                  { style: { display: "flex", alignItems: "center", gap: 5 } },
                  h(
                    "svg",
                    { width: 10, height: 10, viewBox: "0 0 10 10" },
                    h("polygon", { points: triPts, fill: deltaColor }),
                  ),
                  h(
                    "span",
                    {
                      style: {
                        fontFamily: "IBM Plex Mono",
                        fontSize: 16,
                        fontWeight: 600,
                        color: deltaColor,
                        lineHeight: 1,
                      },
                    },
                    String(Math.abs(gained)),
                  ),
                ),
              ]
            : []),
        ),

        // X ticks
        ...xIndices.map((idx, pos) => {
          const style =
            pos === 0
              ? { left: Y_AXIS_W }
              : pos === xIndices.length - 1
                ? {
                    left: Y_AXIS_W + PLOT_W - 60,
                    width: 60,
                    justifyContent: "flex-end",
                  }
                : {
                    left: Y_AXIS_W + xPos(idx) - 36,
                    width: 72,
                    justifyContent: "center",
                  };
          return h(
            "div",
            {
              style: {
                position: "absolute",
                top: PLOT_H + 14,
                display: "flex",
                fontFamily: "IBM Plex Mono",
                fontSize: 15,
                color: COLORS.textMuted,
                ...style,
              },
            },
            formatTickDay(series[idx].day),
          );
        }),
      ),
    ),
  );

  return { tree, width: W, height: H };
}

// ---------------------------------------------------------------------------
// Cached season daily rank table loader (reads local repo data)
// ---------------------------------------------------------------------------
interface CachedSeasonRanks {
  season: string;
  stamp: string;
  days: string[];
  pools: number[];
  players: Record<
    string,
    { id: number; name: string; team: Abbr | null; ranks: (number | null)[] }
  >;
}

function loadOrBuildSeasonRanks(seasonId: string): {
  cache: CachedSeasonRanks;
  teams: Record<Abbr, Team>;
} {
  const idx = listed.findIndex((l) => l.id === seasonId);
  if (idx < 0) throw new Error(`Unknown season "${seasonId}"`);
  const targetSeason = seasons[idx];
  const finals = targetSeason.data.games.filter((g) => g.final);
  const stamp = `${seasonId}-${finals.length}-${finals.at(-1)?.id ?? "none"}`;

  const cacheDir = join(REPO_ROOT, ".cache", "cards");
  const cachePath = join(cacheDir, `player-ranks-${stamp}.json`);
  if (existsSync(cachePath)) {
    return {
      cache: JSON.parse(readFileSync(cachePath, "utf8")) as CachedSeasonRanks,
      teams: targetSeason.data.teams,
    };
  }

  const names = JSON.parse(
    readFileSync(join(REPO_ROOT, "src", "data", "players.json"), "utf8"),
  ) as Record<string, string>;
  const draft = JSON.parse(
    readFileSync(join(REPO_ROOT, "src", "data", "draft.json"), "utf8"),
  );
  const inputs = siteInputs(seasons, draft);
  const ins = listed.map((l, i) => ({
    id: l.id,
    label: l.id,
    current: !l.end,
    data: seasons[i].data,
    inputs: inputs.get(l.id)!,
  }));
  const tl = walkTimeline(ins, (id) => names[String(id)]);
  const span = tl.seasons.find((s) => s.id === seasonId);
  if (!span)
    throw new Error(`Season "${seasonId}" missing from player timeline`);

  const days: string[] = [];
  const pools: number[] = [];
  const sampleCount = span.to - span.from + 1;
  const perDaySorted: number[][] = [];
  for (let i = span.from; i <= span.to; i++) {
    days.push(tl.days[i]);
    const vals = tl.players
      .map((p) => p.total[i])
      .filter((v): v is number => v !== null)
      .sort((a, b) => b - a);
    pools.push(vals.length);
    perDaySorted.push(vals);
  }

  const playersOut: CachedSeasonRanks["players"] = {};
  for (const p of tl.players) {
    const ranks: (number | null)[] = [];
    let any = false;
    for (let k = 0; k < sampleCount; k++) {
      const v = p.total[span.from + k];
      if (v === null) {
        ranks.push(null);
      } else {
        any = true;
        // First index in descending sorted array where val === v (standard competition rank)
        const arr = perDaySorted[k];
        let lo = 0;
        let hi = arr.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (arr[mid] > v) lo = mid + 1;
          else hi = mid;
        }
        ranks.push(lo + 1);
      }
    }
    if (any) {
      const team = p.stints.at(-1)?.[1] ?? null;
      playersOut[String(p.id)] = { id: p.id, name: p.name, team, ranks };
    }
  }

  const cache: CachedSeasonRanks = {
    season: seasonId,
    stamp,
    days,
    pools,
    players: playersOut,
  };
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(cachePath, JSON.stringify(cache));
  return { cache, teams: targetSeason.data.teams };
}

export interface LoadPlayerRankOptions {
  player: string;
  season?: string;
  title?: string;
}

export function loadPlayerRankCardInput(opts: LoadPlayerRankOptions): {
  input: PlayerRankCardInput;
  slug: string;
} {
  const seasonId = opts.season ?? listed.at(-1)!.id;
  const { cache, teams } = loadOrBuildSeasonRanks(seasonId);
  const query = opts.player.trim().toLowerCase();

  const all = Object.values(cache.players);
  const match =
    all.find((p) => String(p.id) === query || p.name.toLowerCase() === query) ??
    all.find((p) => p.name.toLowerCase().includes(query));

  if (!match) {
    throw new Error(
      `No ranked player matching "${opts.player}" in ${seasonId}`,
    );
  }

  const series: PlayerRankPoint[] = [];
  for (let i = 0; i < cache.days.length; i++) {
    const rk = match.ranks[i];
    if (rk !== null)
      series.push({ day: cache.days[i], rank: rk, pool: cache.pools[i] });
  }
  if (series.length < 2) {
    throw new Error(
      `Player "${match.name}" has fewer than 2 ranked samples in ${seasonId}`,
    );
  }

  const color =
    match.team && teams[match.team]
      ? lineColor(teams[match.team])
      : COLORS.accent;
  const slug = match.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

  return {
    slug,
    input: {
      name: match.name,
      seasonLabel: seasonId.replace("-", "–"),
      series,
      lineColor: color,
      title: opts.title,
    },
  };
}
