// Single-team rotation impact card template:
// Diverging horizontal bar chart of Win % added per game around a 0% spine,
// pulling directly from the live SwishRank team page roster JSON.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DS_TOKENS } from "../../../src/design-system/tokens.generated.ts";
import type { Abbr, Team } from "../../../src/lib/elo.ts";
import { lineColor } from "../../../src/lib/tint.ts";
import { brandLockup, COLORS, h, REPO_ROOT, type SatoriNode } from "../kit.ts";

export interface RotationPlayerRow {
  name: string;
  mpg: number;
  /** Signed win probability percentage added per game (e.g. 4.3 or -2.3). */
  winPctAdded: number;
  highlighted?: boolean;
}

export interface TeamRotationCardInput {
  title: string;
  subtitle: string;
  teamTint: string;
  players: RotationPlayerRow[];
}

export interface TeamRotationLayout {
  tree: SatoriNode;
  width: number;
  height: number;
}

const ACCENT = DS_TOKENS.color.positive; // #ff631a
const NEG_BAR = "rgba(138,155,181,0.42)";

const W = 960;
const PAD_X = 44;
const PAD_TOP = 44;
const PAD_BOT = 44;
const HEADER_H = 72;
const HEADER_GAP = 24;
const CARD_PAD_X = 26;
const CARD_PAD_TOP = 18;
const CARD_PAD_BOT = 14;
const COL_HDR_H = 26;
const COL_HDR_GAP = 8;
const ROW_H = 44;

const INNER_W = W - PAD_X * 2 - CARD_PAD_X * 2 - 2; // 818px inside 1px bordered card
const NAME_W = 248;
const MPG_W = 66;
const LEFT_COLS = NAME_W + MPG_W; // 314px
const PLOT_W = INNER_W - LEFT_COLS; // 504px

export function formatWinPctAdded(v: number): string {
  if (v > 0) return `+${v.toFixed(1)}%`;
  if (v < 0) return `−${Math.abs(v).toFixed(1)}%`;
  return "0.0%";
}

/** Parse the team page's embedded JSON roster array into typed rotation rows. */
export function parseTeamRosterJson(
  raw: readonly { name: string; note?: string }[],
): { name: string; mpg: number; winPctAdded: number }[] {
  return raw.map((p) => {
    const note = p.note ?? "";
    const minMatch = note.match(/(\d+)\s*min\/g/);
    const wpMatch = note.match(/([+−-])(\d+(?:\.\d+)?)%\s*win % added/);
    const mpg = minMatch ? Number(minMatch[1]) : 0;
    const sign = wpMatch && (wpMatch[1] === "−" || wpMatch[1] === "-") ? -1 : 1;
    const winPctAdded = wpMatch ? sign * Number(wpMatch[2]) : 0;
    return { name: p.name, mpg, winPctAdded };
  });
}

/** Compute diverging axis bounds around 0% with room on both ends for direct tip labels. */
export function divergingBounds(values: readonly number[]): {
  min: number;
  max: number;
} {
  const minVal = Math.min(0, ...values);
  const maxVal = Math.max(0, ...values);
  const span = Math.max(3, maxVal - minVal);
  const pad = Math.max(1.1, span * 0.22);
  return {
    min: Math.min(-1.2, minVal - pad),
    max: Math.max(1.2, maxVal + pad),
  };
}

/** Build the complete Satori tree and exact symmetric dimensions for a Team Rotation card. */
export function buildTeamRotationCard(
  input: TeamRotationCardInput,
): TeamRotationLayout {
  if (input.players.length === 0)
    throw new Error("buildTeamRotationCard requires at least one player");
  const { min, max } = divergingBounds(input.players.map((p) => p.winPctAdded));
  const xOf = (v: number) => ((v - min) / (max - min)) * PLOT_W;
  const zeroX = xOf(0);

  const chartH = input.players.length * (ROW_H + 1);
  const cardH =
    2 + CARD_PAD_TOP + COL_HDR_H + COL_HDR_GAP + chartH + CARD_PAD_BOT;
  const height = PAD_TOP + HEADER_H + HEADER_GAP + cardH + PAD_BOT;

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
      // Header
      h(
        "div",
        {
          style: {
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            height: HEADER_H,
            marginBottom: HEADER_GAP,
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
                fontSize: 38,
                fontWeight: 700,
                letterSpacing: "-0.02em",
                lineHeight: 1.08,
              },
            },
            input.title,
          ),
          h(
            "div",
            {
              style: { display: "flex", fontSize: 19, color: COLORS.textMuted },
            },
            input.subtitle,
          ),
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
          // Column headers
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
            h("div", { style: { display: "flex", width: NAME_W } }, "PLAYER"),
            h("div", { style: { display: "flex", width: MPG_W } }, "MIN"),
            h(
              "div",
              {
                style: {
                  position: "relative",
                  display: "flex",
                  width: PLOT_W,
                  height: COL_HDR_H,
                  alignItems: "center",
                },
              },
              h(
                "div",
                {
                  style: {
                    position: "absolute",
                    left: zeroX - 10,
                    display: "flex",
                    color: COLORS.textSecondary,
                  },
                },
                "0%",
              ),
            ),
          ),

          // Rows + vertical 0% spine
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

            ...input.players.map((p) => {
              const px = xOf(p.winPctAdded);
              const pos = p.winPctAdded >= 0;
              const barLeft = Math.min(zeroX, px);
              const barW = Math.max(4, Math.abs(px - zeroX));
              const hi = Boolean(p.highlighted);
              const barCol = hi ? ACCENT : pos ? input.teamTint : NEG_BAR;
              const labelStyle = pos
                ? { left: px + 10 }
                : { left: px - 72, width: 62, justifyContent: "flex-end" };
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
                h(
                  "div",
                  {
                    style: {
                      display: "flex",
                      width: NAME_W,
                      fontSize: 19,
                      fontWeight: hi ? 700 : 500,
                      color:
                        hi || pos ? COLORS.textPrimary : COLORS.textSecondary,
                    },
                  },
                  p.name,
                ),
                h(
                  "div",
                  {
                    style: {
                      display: "flex",
                      width: MPG_W,
                      fontFamily: "IBM Plex Mono",
                      fontSize: 16,
                      color: COLORS.textMuted,
                    },
                  },
                  String(p.mpg),
                ),
                h(
                  "div",
                  {
                    style: {
                      position: "relative",
                      display: "flex",
                      alignItems: "center",
                      width: PLOT_W,
                      height: ROW_H,
                    },
                  },
                  h("div", {
                    style: {
                      position: "absolute",
                      left: barLeft,
                      width: barW,
                      height: 18,
                      borderRadius: 3,
                      background: barCol,
                    },
                  }),
                  h(
                    "div",
                    {
                      style: {
                        position: "absolute",
                        display: "flex",
                        fontFamily: "IBM Plex Mono",
                        fontSize: 16,
                        fontWeight: hi ? 700 : 600,
                        color: hi
                          ? ACCENT
                          : pos
                            ? COLORS.textPrimary
                            : COLORS.textSecondary,
                        ...labelStyle,
                      },
                    },
                    formatWinPctAdded(p.winPctAdded),
                  ),
                ),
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
// Live team page loader
// ---------------------------------------------------------------------------
export interface LoadTeamRotationOptions {
  team: string;
  season?: string;
  /** Minimum minutes/game to include (default 10). */
  minMpg?: number;
  /** Max players to display (default 12). */
  maxPlayers?: number;
  /** Highlight "top" (default), "none", or a player name substring. */
  highlight?: string;
  title?: string;
  baseUrl?: string;
}

export async function loadTeamRotationCardInput(
  opts: LoadTeamRotationOptions,
): Promise<{ input: TeamRotationCardInput; slug: string }> {
  const season = opts.season ?? "2026-27";
  const minMpg = opts.minMpg ?? 10;
  const maxPlayers = opts.maxPlayers ?? 12;
  const highlight = opts.highlight ?? "top";
  const baseUrl = (opts.baseUrl ?? "https://swishrank.com").replace(/\/$/, "");

  const rawGames = JSON.parse(
    readFileSync(
      join(REPO_ROOT, "src", "data", "games", `${season}.json`),
      "utf8",
    ),
  ) as {
    teams: Record<Abbr, Team>;
  };
  const q = opts.team.trim().toUpperCase();
  const teamEntry =
    Object.entries(rawGames.teams).find(([abbr]) => abbr.toUpperCase() === q) ??
    Object.entries(rawGames.teams).find(
      ([, t]) =>
        t.short.toUpperCase() === q || t.name.toUpperCase().includes(q),
    );
  if (!teamEntry) throw new Error(`Unknown team "${opts.team}" in ${season}`);
  const [abbr, teamInfo] = teamEntry as [Abbr, Team];

  const html = await fetch(`${baseUrl}/teams/${abbr.toLowerCase()}/`).then(
    (r) => {
      if (!r.ok)
        throw new Error(`Team page fetch failed for ${abbr}: ${r.status}`);
      return r.text();
    },
  );
  const m = html.match(
    /<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/,
  );
  if (!m)
    throw new Error(`No roster JSON found on /teams/${abbr.toLowerCase()}/`);

  const rawRoster = JSON.parse(m[1]) as { name: string; note?: string }[];
  const filtered = parseTeamRosterJson(rawRoster)
    .filter((p) => p.mpg >= minMpg)
    .sort((a, b) => b.winPctAdded - a.winPctAdded)
    .slice(0, maxPlayers);

  const hiLower = highlight.trim().toLowerCase();
  const players: RotationPlayerRow[] = filtered.map((p, idx) => ({
    ...p,
    highlighted:
      hiLower === "none"
        ? false
        : hiLower === "top"
          ? idx === 0
          : p.name.toLowerCase().includes(hiLower),
  }));

  const seasonLabel = season.replace("-", "–");
  return {
    slug: abbr.toLowerCase(),
    input: {
      title: opts.title ?? teamInfo.name,
      subtitle: `Win % added per game · ${seasonLabel} rotation (${minMpg}+ min/g)`,
      teamTint: lineColor(teamInfo),
      players,
    },
  };
}
