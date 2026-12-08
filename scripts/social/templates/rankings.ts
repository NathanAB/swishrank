// Weekly SwishRank 1-30 NBA Power Rankings card template:
// [unnamed rank-move] | # | TEAM | W-L | diverging rating bars (1000 AVG) with direct labels | 7D (or SEASON / PLAYOFFS)
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DS_TOKENS } from "../../../src/design-system/tokens.generated.ts";
import type { Abbr, Team } from "../../../src/lib/elo.ts";
import { shortDay } from "../../../src/lib/format.ts";
import { lineColor } from "../../../src/lib/tint.ts";
import { brandLockup, COLORS, h, REPO_ROOT, type SatoriNode } from "../kit.ts";

export type RankingsRightColumn = "delta" | "spark" | "playoffs";

export interface RankingTeamRow {
  rank: number;
  /** Spots moved vs. 7 days ago (positive = moved up, negative = moved down, 0 = unchanged). */
  rankMove: number;
  abbr: string;
  short: string;
  record: string;
  /** Displayed integer power rating (1000 = league average). */
  rating: number;
  /** 7-day rating point delta. */
  weekChange: number;
  /** Optional playoff probability 0–100 (used when right === "playoffs"). */
  playoffsPct?: number;
  /** Optional season daily rating curve (used when right === "spark"). */
  curve?: number[];
  tint: string;
}

export interface RankingsCardInput {
  title: string;
  teams: RankingTeamRow[];
  right?: RankingsRightColumn;
}

export interface RankingsLayout {
  tree: SatoriNode;
  width: number;
  height: number;
}

const POS = DS_TOKENS.color.positive; // #ff631a
const NEG = DS_TOKENS.color.danger; // #8a9bb5

const W = 960;
const PAD_X = 40;
const PAD_TOP = 42;
const PAD_BOT = 42;
const HEADER_H = 44;
const HEADER_GAP = 24;
const CARD_PAD_X = 22;
const CARD_PAD_TOP = 16;
const CARD_PAD_BOT = 12;
const COL_HDR_H = 26;
const COL_HDR_GAP = 8;
const ROW_H = 35;

const INNER_W = W - PAD_X * 2 - CARD_PAD_X * 2 - 2; // 834px inside 1px bordered card
const MOVE_W = 42;
const RK_W = 34;
const TEAM_W = 148;
const REC_W = 64;
const LEFT_COLS = MOVE_W + RK_W + TEAM_W + REC_W; // 288px

function hexAlpha(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

export function formatDelta(n: number): string {
  return n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "0";
}

export function formatPlayoffsPct(p: number): string {
  if (p >= 99.5) return ">99%";
  if (p <= 0.4) return "<1%";
  return `${Math.round(p)}%`;
}

/** Compute exact 7-day rank spots moved (prevRank - currentRank) from current ratings and 7-day rating changes. */
export function computeRankMoves(
  teams: readonly {
    abbr: string;
    rank: number;
    rating: number;
    weekChange: number;
  }[],
): Record<string, number> {
  const prevSorted = [...teams]
    .map((t) => ({ abbr: t.abbr, prev: t.rating - t.weekChange }))
    .sort((a, b) => b.prev - a.prev);
  const prevRank = new Map(prevSorted.map((t, i) => [t.abbr, i + 1]));
  return Object.fromEntries(
    teams.map((t) => [t.abbr, (prevRank.get(t.abbr) ?? t.rank) - t.rank]),
  );
}

function deltaColor(n: number): string {
  return n > 0 ? POS : n < 0 ? NEG : COLORS.textMuted;
}

function renderMoveCell(move: number): SatoriNode {
  if (move === 0) {
    return h("div", { style: { display: "flex", width: MOVE_W } });
  }
  const color = move > 0 ? POS : NEG;
  const pts = move > 0 ? "4,1 8,7 0,7" : "0,1 8,1 4,7";
  return h(
    "div",
    {
      style: {
        display: "flex",
        alignItems: "center",
        justifyContent: "flex-end",
        width: MOVE_W,
      },
    },
    h(
      "div",
      {
        style: {
          display: "flex",
          alignItems: "center",
          gap: 4,
          marginRight: 12,
        },
      },
      h(
        "svg",
        { width: 8, height: 8, viewBox: "0 0 8 8" },
        h("polygon", { points: pts, fill: color }),
      ),
      h(
        "span",
        {
          style: {
            fontFamily: "IBM Plex Mono",
            fontSize: 13,
            fontWeight: 600,
            color,
            lineHeight: 1,
          },
        },
        String(Math.abs(move)),
      ),
    ),
  );
}

function sparklinePoints(curve: readonly number[], width: number): string {
  if (curve.length < 2) return `0,13 ${width},13`;
  const min = Math.min(...curve);
  const max = Math.max(...curve);
  const span = Math.max(30, max - min);
  const n = curve.length;
  return curve
    .map((v, i) => {
      const x = (i / (n - 1)) * (width - 6) + 3;
      const y = 22 - ((v - min) / span) * 16;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

/** Build the complete Satori tree and exact symmetric dimensions for a 1–30 Rankings card. */
export function buildRankingsCard(input: RankingsCardInput): RankingsLayout {
  if (input.teams.length === 0)
    throw new Error("buildRankingsCard requires at least one team");
  const right: RankingsRightColumn = input.right ?? "delta";
  const rightColW = right === "spark" ? 96 : right === "playoffs" ? 76 : 56;
  const rightLabel =
    right === "spark" ? "SEASON" : right === "playoffs" ? "PLAYOFFS" : "7D";
  const plotW = INNER_W - LEFT_COLS - rightColW;

  // Dynamic symmetric bounds with room for direct tip labels on both sides
  const minRating = Math.min(720, ...input.teams.map((t) => t.rating));
  const maxRating = Math.max(1170, ...input.teams.map((t) => t.rating));
  const scaleMin = minRating - 70;
  const scaleMax = maxRating + 70;
  const xOf = (r: number) =>
    ((Math.max(scaleMin, Math.min(scaleMax, r)) - scaleMin) /
      (scaleMax - scaleMin)) *
    plotW;
  const zeroX = xOf(1000);

  const chartH = input.teams.length * (ROW_H + 1);
  const cardH =
    2 + CARD_PAD_TOP + COL_HDR_H + COL_HDR_GAP + chartH + CARD_PAD_BOT;
  const height = PAD_TOP + HEADER_H + HEADER_GAP + cardH + PAD_BOT;

  const renderRightCell = (t: RankingTeamRow): SatoriNode => {
    if (right === "spark") {
      const curve = t.curve ?? [t.rating, t.rating];
      const rising = curve[curve.length - 1] >= curve[0];
      const sparkW = 84;
      return h(
        "div",
        {
          style: {
            display: "flex",
            width: rightColW,
            justifyContent: "flex-end",
            alignItems: "center",
          },
        },
        h(
          "svg",
          { width: sparkW, height: 26, viewBox: `0 0 ${sparkW} 26` },
          h("polyline", {
            points: sparklinePoints(curve, sparkW),
            fill: "none",
            stroke: rising ? POS : NEG,
            "stroke-width": 1.8,
            "stroke-linejoin": "round",
            "stroke-linecap": "round",
          }),
        ),
      );
    }
    if (right === "playoffs") {
      const p = t.playoffsPct ?? 0;
      const color =
        p >= 75
          ? COLORS.textPrimary
          : p >= 20
            ? COLORS.textSecondary
            : COLORS.textMuted;
      return h(
        "div",
        {
          style: {
            display: "flex",
            width: rightColW,
            justifyContent: "flex-end",
            fontFamily: "IBM Plex Mono",
            fontSize: 14,
            fontWeight: p >= 75 ? 600 : 500,
            color,
          },
        },
        formatPlayoffsPct(p),
      );
    }
    return h(
      "div",
      {
        style: {
          display: "flex",
          width: rightColW,
          justifyContent: "flex-end",
          fontFamily: "IBM Plex Mono",
          fontSize: 14,
          fontWeight: 600,
          color: deltaColor(t.weekChange),
        },
      },
      formatDelta(t.weekChange),
    );
  };

  const tree = h(
    "div",
    {
      style: {
        width: W,
        height,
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
      // Header row
      h(
        "div",
        {
          style: {
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            height: HEADER_H,
            marginBottom: HEADER_GAP,
          },
        },
        h(
          "div",
          {
            style: {
              display: "flex",
              fontFamily: "Space Grotesk",
              fontSize: 38,
              fontWeight: 700,
              letterSpacing: "-0.02em",
              lineHeight: 1.08,
            },
          },
          input.title,
        ),
        brandLockup(25, 20),
      ),

      // Single crisp surface card
      h(
        "div",
        {
          style: {
            display: "flex",
            flexDirection: "column",
            background: COLORS.surface,
            border: `1px solid ${COLORS.borderDefault}`,
            borderRadius: 14,
          },
        },
        h(
          "div",
          {
            style: {
              display: "flex",
              flexDirection: "column",
              margin: `${CARD_PAD_TOP}px ${CARD_PAD_X}px ${CARD_PAD_BOT}px`,
            },
          },
          // Column header row (rank-move column intentionally unnamed on the far left)
          h(
            "div",
            {
              style: {
                display: "flex",
                alignItems: "center",
                height: COL_HDR_H,
                marginBottom: COL_HDR_GAP,
                fontFamily: "IBM Plex Mono",
                fontSize: 13,
                color: COLORS.textMuted,
                letterSpacing: "0.04em",
              },
            },
            h("div", { style: { display: "flex", width: MOVE_W } }, ""),
            h("div", { style: { display: "flex", width: RK_W } }, "#"),
            h("div", { style: { display: "flex", width: TEAM_W } }, "TEAM"),
            h("div", { style: { display: "flex", width: REC_W } }, "W–L"),
            h(
              "div",
              {
                style: {
                  position: "relative",
                  display: "flex",
                  width: plotW,
                  height: COL_HDR_H,
                  alignItems: "center",
                },
              },
              h(
                "div",
                {
                  style: {
                    position: "absolute",
                    left: zeroX - 34,
                    display: "flex",
                    color: COLORS.textSecondary,
                  },
                },
                "1000 AVG",
              ),
            ),
            h(
              "div",
              {
                style: {
                  display: "flex",
                  width: rightColW,
                  justifyContent: "flex-end",
                },
              },
              rightLabel,
            ),
          ),

          // Rows + full-height 1000 AVG spine
          h(
            "div",
            {
              style: {
                position: "relative",
                display: "flex",
                flexDirection: "column",
              },
            },
            h("div", {
              style: {
                position: "absolute",
                left: LEFT_COLS + zeroX,
                top: 0,
                width: 1.5,
                height: chartH,
                background: COLORS.borderStrong,
              },
            }),

            ...input.teams.map((t) => {
              const px = xOf(t.rating);
              const above = t.rating >= 1000;
              const barLeft = Math.min(zeroX, px);
              const barW = Math.max(4, Math.abs(px - zeroX));
              const labelStyle = above
                ? { left: px + 9 }
                : { left: px - 50, width: 41, justifyContent: "flex-end" };
              return h(
                "div",
                {
                  style: {
                    display: "flex",
                    alignItems: "center",
                    height: ROW_H,
                    borderTop: `1px solid ${COLORS.borderSubtle}`,
                  },
                },
                renderMoveCell(t.rankMove),
                h(
                  "div",
                  {
                    style: {
                      display: "flex",
                      width: RK_W,
                      fontFamily: "IBM Plex Mono",
                      fontSize: 15,
                      color: COLORS.textMuted,
                    },
                  },
                  String(t.rank),
                ),
                h(
                  "div",
                  {
                    style: {
                      display: "flex",
                      width: TEAM_W,
                      fontSize: 17,
                      fontWeight: 600,
                      color: above ? COLORS.textPrimary : COLORS.textSecondary,
                    },
                  },
                  t.short,
                ),
                h(
                  "div",
                  {
                    style: {
                      display: "flex",
                      width: REC_W,
                      fontFamily: "IBM Plex Mono",
                      fontSize: 14,
                      color: COLORS.textMuted,
                    },
                  },
                  t.record,
                ),
                h(
                  "div",
                  {
                    style: {
                      position: "relative",
                      display: "flex",
                      alignItems: "center",
                      width: plotW,
                      height: ROW_H,
                    },
                  },
                  h("div", {
                    style: {
                      position: "absolute",
                      left: barLeft,
                      width: barW,
                      height: 16,
                      borderRadius: 3,
                      background: above ? t.tint : hexAlpha(t.tint, 0.48),
                    },
                  }),
                  h(
                    "div",
                    {
                      style: {
                        position: "absolute",
                        display: "flex",
                        fontFamily: "IBM Plex Mono",
                        fontSize: 14,
                        fontWeight: 600,
                        color: above
                          ? COLORS.textPrimary
                          : COLORS.textSecondary,
                        ...labelStyle,
                      },
                    },
                    String(t.rating),
                  ),
                ),
                renderRightCell(t),
              );
            }),
          ),
        ),
      ),
    ),
  );

  return { tree, width: W, height };
}

// ---------------------------------------------------------------------------
// Live API data loader
// ---------------------------------------------------------------------------
export interface LoadRankingsOptions {
  title?: string;
  right?: RankingsRightColumn;
  /** API origin (default "https://swishrank.com"). */
  baseUrl?: string;
}

interface ApiRatingsTeam {
  abbr: Abbr;
  short: string;
  rank: number;
  rating: number;
  weekChange: number;
  wins: number;
  losses: number;
}
interface ApiRatingsResponse {
  season: string;
  updatedAt: string;
  teams: ApiRatingsTeam[];
}
interface ApiOddsResponse {
  teams: { abbr: Abbr; playoffs: number }[];
}

function loadTeamColors(
  season: string,
): Record<Abbr, Pick<Team, "color" | "alternateColor">> {
  const raw = JSON.parse(
    readFileSync(
      join(REPO_ROOT, "src", "data", "games", `${season}.json`),
      "utf8",
    ),
  ) as {
    teams: Record<Abbr, Team>;
  };
  return raw.teams;
}

function decodeSparklines(
  linesSvg: string,
  teams: readonly ApiRatingsTeam[],
): Record<string, number[]> {
  // Coordinates in /lines/<season>.svg span yTop=8 .. yBot=292; relative shape is preserved regardless of scale.
  const rawPolys = [...linesSvg.matchAll(/points="([^"]+)"/g)].map((m) =>
    m[1]
      .trim()
      .split(/\s+/)
      .map((p) => -Number(p.split(",")[1])),
  );
  // Match curves to teams by sorted final position (exact 1-to-1 rank ordering).
  const byEndDesc = rawPolys
    .map((curve, idx) => ({ idx, end: curve[curve.length - 1], curve }))
    .sort((a, b) => b.end - a.end);
  const byRatingDesc = [...teams].sort((a, b) => b.rating - a.rating);
  const out: Record<string, number[]> = {};
  for (let i = 0; i < byRatingDesc.length && i < byEndDesc.length; i++) {
    out[byRatingDesc[i].abbr] = byEndDesc[i].curve;
  }
  return out;
}

export async function loadRankingsCardInput(
  opts: LoadRankingsOptions = {},
): Promise<{ input: RankingsCardInput; day: string }> {
  const right: RankingsRightColumn = opts.right ?? "delta";
  const baseUrl = (opts.baseUrl ?? "https://swishrank.com").replace(/\/$/, "");

  const ratings = (await fetch(`${baseUrl}/api/ratings.json`).then((r) => {
    if (!r.ok) throw new Error(`ratings.json fetch failed: ${r.status}`);
    return r.json();
  })) as ApiRatingsResponse;

  const [odds, linesSvg] = await Promise.all([
    right === "playoffs"
      ? (fetch(`${baseUrl}/api/odds.json`).then((r) => {
          if (!r.ok) throw new Error(`odds.json fetch failed: ${r.status}`);
          return r.json();
        }) as Promise<ApiOddsResponse>)
      : Promise.resolve(null),
    right === "spark"
      ? fetch(`${baseUrl}/lines/${ratings.season}.svg`).then((r) => {
          if (!r.ok)
            throw new Error(
              `lines/${ratings.season}.svg fetch failed: ${r.status}`,
            );
          return r.text();
        })
      : Promise.resolve(null),
  ]);

  const teamColors = loadTeamColors(ratings.season);
  const rankMoves = computeRankMoves(ratings.teams);
  const playoffsByAbbr = new Map(
    odds?.teams.map((t) => [t.abbr, t.playoffs]) ?? [],
  );
  const curves = linesSvg ? decodeSparklines(linesSvg, ratings.teams) : {};

  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
  }).format(new Date(ratings.updatedAt));
  const teams: RankingTeamRow[] = ratings.teams.map((t) => ({
    rank: t.rank,
    rankMove: rankMoves[t.abbr] ?? 0,
    abbr: t.abbr,
    short: t.short,
    record: `${t.wins}–${t.losses}`,
    rating: Math.round(t.rating),
    weekChange: t.weekChange,
    playoffsPct: playoffsByAbbr.get(t.abbr),
    curve: curves[t.abbr],
    tint: lineColor(teamColors[t.abbr]),
  }));

  return {
    day,
    input: {
      title: opts.title ?? `NBA Power Rankings · ${shortDay(day)}`,
      teams,
      right,
    },
  };
}
