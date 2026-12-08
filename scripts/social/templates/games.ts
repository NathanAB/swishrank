// Mobile-first SwishRank games slate card template (one card per game on bg.ground,
// game-page proportional split hero bar, and per-game INJURY / STATUS / IMPACT rows).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Abbr, Team } from "../../../src/lib/elo.ts";
import { shortDay } from "../../../src/lib/format.ts";
import {
  brandLockup,
  COLORS,
  gameBarPaint,
  h,
  REPO_ROOT,
  type SatoriNode,
  type TeamBarPaint,
} from "../kit.ts";

export interface GameInjuryRow {
  name: string;
  team: string;
  status: string;
  /** Positive win-probability swing percentage (e.g. 7.6), rendered as signed negative impact ("−7.6%"). */
  impactPct: number;
}

export interface GameSide {
  abbr: string;
  /** Win probability 0–100 (e.g. 53.7). */
  winPct: number;
  rank: number;
  record: string;
  paint: TeamBarPaint;
}

export interface GameCardEntry {
  tipLabel: string;
  away: GameSide;
  home: GameSide;
  injuries: GameInjuryRow[];
}

export interface GamesCardInput {
  title: string;
  games: GameCardEntry[];
}

export interface RenderedLayout {
  tree: SatoriNode;
  width: number;
  height: number;
}

const W = 960;
const PAD_X = 48;
const PAD_TOP = 46;
const PAD_BOT = 46;
const HEADER_H = 44;
const HEADER_GAP = 30;
const CARD_GAP = 28;
const CARD_PAD_X = 28;
const CARD_PAD_TOP = 20;
const CARD_PAD_BOT = 16;
const TIP_H = 22;
const TIP_GAP = 14;
const BAR_H = 120;
const BAR_W = W - PAD_X * 2 - CARD_PAD_X * 2 - 2; // 806px inside 1px bordered card
const INJ_HDR_TOP = 22;
const INJ_HDR_H = 20;
const INJ_HDR_BOT = 8;
const INJ_ROW_H = 54;

/** Compact status label for social cards: Out, Q, D, P. */
export function compactStatus(status: string): string {
  if (status === "Questionable") return "Q";
  if (status === "Doubtful") return "D";
  if (status === "Probable") return "P";
  return status;
}

/** Format an ISO tipoff timestamp in Eastern Time (e.g. "7:30 PM ET"). */
export function formatTipET(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const formatted = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(d);
  return `${formatted} ET`;
}

function cardHeight(g: GameCardEntry): number {
  const base = 2 + CARD_PAD_TOP + TIP_H + TIP_GAP + BAR_H + CARD_PAD_BOT;
  if (g.injuries.length === 0) return base + 6;
  return (
    base + INJ_HDR_TOP + INJ_HDR_H + INJ_HDR_BOT + g.injuries.length * INJ_ROW_H
  );
}

function computeHeight(games: readonly GameCardEntry[]): number {
  const cardsTotal = games.reduce((sum, g) => sum + cardHeight(g), 0);
  const gaps = Math.max(0, games.length - 1) * CARD_GAP;
  return PAD_TOP + HEADER_H + HEADER_GAP + cardsTotal + gaps + PAD_BOT;
}

function renderSideHalf(
  side: GameSide,
  width: number,
  isAway: boolean,
): SatoriNode {
  const tight = width < 220;
  const veryTight = width < 155;
  const marginX = veryTight ? 10 : tight ? 14 : 18;
  const abbrSize = veryTight ? 24 : tight ? 30 : 34;
  const pctSize = veryTight ? 30 : tight ? 38 : 44;
  const pctLabel = `${Math.round(side.winPct)}%`;

  const teamBlock = h(
    "div",
    {
      style: {
        display: "flex",
        flexDirection: "column",
        alignItems: isAway ? "flex-start" : "flex-end",
        gap: 6,
      },
    },
    h(
      "span",
      {
        style: {
          fontFamily: "Space Grotesk",
          fontSize: abbrSize,
          fontWeight: 700,
          lineHeight: 1,
          color: COLORS.textPrimary,
        },
      },
      side.abbr,
    ),
    ...(veryTight
      ? []
      : [
          h(
            "span",
            {
              style: {
                fontFamily: "IBM Plex Mono",
                fontSize: tight ? 14 : 16,
                color: COLORS.metaOnFill,
              },
            },
            `#${side.rank} · ${side.record}`,
          ),
        ]),
  );

  const pctEl = h(
    "span",
    {
      style: {
        fontFamily: "Space Grotesk",
        fontSize: pctSize,
        fontWeight: 700,
        lineHeight: 1,
        color: COLORS.textPrimary,
      },
    },
    pctLabel,
  );

  const edgeBar = h("div", {
    style: {
      width: 5,
      height: BAR_H,
      background: side.paint.tint,
      flexShrink: 0,
    },
  });

  const inner = h(
    "div",
    {
      style: {
        display: "flex",
        flexGrow: 1,
        alignItems: "center",
        justifyContent: "space-between",
        marginLeft: marginX,
        marginRight: marginX,
      },
    },
    ...(isAway ? [teamBlock, pctEl] : [pctEl, teamBlock]),
  );

  return h(
    "div",
    {
      style: {
        display: "flex",
        width,
        height: BAR_H,
        background: side.paint.fill,
        flexShrink: 0,
      },
    },
    ...(isAway ? [edgeBar, inner] : [inner, edgeBar]),
  );
}

function renderGameBlock(g: GameCardEntry): SatoriNode {
  const SEAM = 2;
  const USABLE = BAR_W - SEAM;
  const awayW = Math.round((USABLE * g.away.winPct) / 100);
  const homeW = USABLE - awayW;

  return h(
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
          margin: `${CARD_PAD_TOP}px ${CARD_PAD_X}px ${g.injuries.length ? CARD_PAD_BOT : CARD_PAD_BOT + 6}px`,
        },
      },
      // Centered tipoff time above split bar
      h(
        "div",
        {
          style: {
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            height: TIP_H,
            fontFamily: "IBM Plex Mono",
            fontSize: 16,
            color: COLORS.textMuted,
            marginBottom: TIP_GAP,
          },
        },
        g.tipLabel,
      ),

      // Game-page proportional split hero bar
      h(
        "div",
        {
          style: {
            display: "flex",
            width: BAR_W,
            height: BAR_H,
            borderRadius: 10,
            overflow: "hidden",
            background: COLORS.surface,
            gap: SEAM,
          },
        },
        renderSideHalf(g.away, awayW, true),
        renderSideHalf(g.home, homeW, false),
      ),

      // Per-game injury table (omitted cleanly when no injuries meet the impact floor)
      ...(g.injuries.length > 0
        ? [
            h(
              "div",
              {
                style: {
                  display: "flex",
                  alignItems: "center",
                  height: INJ_HDR_H,
                  marginTop: INJ_HDR_TOP,
                  marginBottom: INJ_HDR_BOT,
                  fontFamily: "IBM Plex Mono",
                  fontSize: 15,
                  color: COLORS.textMuted,
                  letterSpacing: "0.04em",
                },
              },
              h("div", { style: { display: "flex", flexGrow: 1 } }, "INJURY"),
              h("div", { style: { display: "flex", width: 170 } }, "STATUS"),
              h(
                "div",
                {
                  style: {
                    display: "flex",
                    width: 120,
                    justifyContent: "flex-end",
                  },
                },
                "IMPACT",
              ),
            ),
            ...g.injuries.map((inj) =>
              h(
                "div",
                {
                  style: {
                    display: "flex",
                    alignItems: "center",
                    height: INJ_ROW_H,
                    borderTop: `1px solid ${COLORS.borderSubtle}`,
                  },
                },
                h(
                  "div",
                  {
                    style: {
                      display: "flex",
                      flexGrow: 1,
                      fontSize: 23,
                      fontWeight: 500,
                      color: COLORS.textPrimary,
                    },
                  },
                  inj.name,
                ),
                h(
                  "div",
                  {
                    style: {
                      display: "flex",
                      width: 170,
                      fontFamily: "IBM Plex Mono",
                      fontSize: 20,
                      color: COLORS.textMuted,
                    },
                  },
                  `${inj.team} · ${compactStatus(inj.status)}`,
                ),
                h(
                  "div",
                  {
                    style: {
                      display: "flex",
                      width: 120,
                      justifyContent: "flex-end",
                      fontFamily: "IBM Plex Mono",
                      fontSize: 23,
                      fontWeight: 600,
                      color: COLORS.textPrimary,
                    },
                  },
                  `−${inj.impactPct.toFixed(1)}%`,
                ),
              ),
            ),
          ]
        : []),
    ),
  );
}

/** Build the complete Satori tree and exact symmetric dimensions for a Games Slate card. */
export function buildGamesCard(input: GamesCardInput): RenderedLayout {
  if (input.games.length === 0)
    throw new Error("buildGamesCard requires at least one game");
  const height = computeHeight(input.games);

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
              fontSize: 39,
              fontWeight: 700,
              letterSpacing: "-0.02em",
              lineHeight: 1.08,
              color: COLORS.textPrimary,
            },
          },
          input.title,
        ),
        brandLockup(25, 20),
      ),
      h(
        "div",
        { style: { display: "flex", flexDirection: "column", gap: CARD_GAP } },
        ...input.games.map(renderGameBlock),
      ),
    ),
  );

  return { tree, width: W, height };
}

// ---------------------------------------------------------------------------
// Data loaders (live swishrank.com/api/* by default, or --local repo data)
// ---------------------------------------------------------------------------
export interface LoadGamesOptions {
  title?: string;
  /** Optional list of matchup filters such as ["BOS-DET", "MEM-POR"]. */
  games?: string[];
  /** Minimum injury win-probability impact percentage to include (default 1.5). */
  minImpact?: number;
  /** Max injury rows per game (default 4). */
  maxInjuries?: number;
  /** Max games to render when --games is not specified (default 3). */
  limit?: number;
  /** API origin (default "https://swishrank.com"; pass "http://localhost:4321" for local astro dev). */
  baseUrl?: string;
}

interface ApiTodayGame {
  tipOff: string;
  away: { abbr: Abbr; rank: number; winProb: number };
  home: { abbr: Abbr; rank: number; winProb: number };
  maxStakeSwingPct: number;
}
interface ApiTodayInjury {
  name: string;
  team: Abbr;
  opponent: Abbr;
  status: string;
  winSwingPct: number;
}
interface ApiTodayResponse {
  day: string | null;
  games: ApiTodayGame[];
  injuries: ApiTodayInjury[];
}
interface ApiRatingsResponse {
  teams: { abbr: Abbr; wins: number; losses: number; rank: number }[];
}

function loadTeamColors(
  season = "2026-27",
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

function matchesGameFilter(
  away: string,
  home: string,
  filters: readonly string[],
): number {
  const key = `${away}-${home}`.toUpperCase();
  const rev = `${home}-${away}`.toUpperCase();
  return filters.findIndex((f) => {
    const norm = f.trim().toUpperCase().replace("@", "-");
    return norm === key || norm === rev;
  });
}

export async function loadGamesCardInput(
  opts: LoadGamesOptions = {},
): Promise<{ input: GamesCardInput; day: string }> {
  const minImpact = opts.minImpact ?? 1.5;
  const maxInjuries = opts.maxInjuries ?? 4;
  const limit = opts.limit ?? 3;
  const baseUrl = (opts.baseUrl ?? "https://swishrank.com").replace(/\/$/, "");
  const teamColors = loadTeamColors();

  const [today, ratings] = (await Promise.all([
    fetch(`${baseUrl}/api/today.json`).then((r) => {
      if (!r.ok) throw new Error(`today.json fetch failed: ${r.status}`);
      return r.json();
    }),
    fetch(`${baseUrl}/api/ratings.json`).then((r) => {
      if (!r.ok) throw new Error(`ratings.json fetch failed: ${r.status}`);
      return r.json();
    }),
  ])) as [ApiTodayResponse, ApiRatingsResponse];

  const day = today.day ?? new Date().toISOString().slice(0, 10);
  const byTeam = new Map(ratings.teams.map((t) => [t.abbr, t]));

  let selected = [...today.games];
  if (opts.games?.length) {
    selected = selected
      .map((g) => ({
        g,
        idx: matchesGameFilter(g.away.abbr, g.home.abbr, opts.games!),
      }))
      .filter((x) => x.idx >= 0)
      .sort((a, b) => a.idx - b.idx)
      .map((x) => x.g);
  } else {
    selected = selected.slice(0, limit);
  }

  const entries: GameCardEntry[] = selected.map((g) => {
    const awayInfo = byTeam.get(g.away.abbr);
    const homeInfo = byTeam.get(g.home.abbr);
    const [awayPaint, homePaint] = gameBarPaint(
      teamColors[g.away.abbr],
      teamColors[g.home.abbr],
    );
    const gameInjuries = today.injuries
      .filter(
        (i) =>
          i.winSwingPct >= minImpact &&
          ((i.team === g.away.abbr && i.opponent === g.home.abbr) ||
            (i.team === g.home.abbr && i.opponent === g.away.abbr)),
      )
      .sort((a, b) => b.winSwingPct - a.winSwingPct)
      .slice(0, maxInjuries)
      .map((i) => ({
        name: i.name,
        team: i.team,
        status: i.status,
        impactPct: i.winSwingPct,
      }));

    return {
      tipLabel: formatTipET(g.tipOff),
      away: {
        abbr: g.away.abbr,
        winPct: g.away.winProb * 100,
        rank: g.away.rank,
        record: awayInfo ? `${awayInfo.wins}–${awayInfo.losses}` : "",
        paint: awayPaint,
      },
      home: {
        abbr: g.home.abbr,
        winPct: g.home.winProb * 100,
        rank: g.home.rank,
        record: homeInfo ? `${homeInfo.wins}–${homeInfo.losses}` : "",
        paint: homePaint,
      },
      injuries: gameInjuries,
    };
  });

  return {
    day,
    input: {
      title: opts.title ?? `NBA Games · ${shortDay(day)}`,
      games: entries,
    },
  };
}
