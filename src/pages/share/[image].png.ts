// The picture a link preview shows, made at build time with Satori + sharp:
// - Season & team charts (every season)
// - Bespoke dark-mode cards for flagship pages (today, odds, players, compare, injury-report, record, lottery, schedule)
// - Bespoke matchup cards for active current-season games (last 2 days + next 4 days)
// - Bespoke career-curve cards for the top 50 currently ranked NBA players
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { APIRoute } from "astro";
import { experimental_getFontFileURL, fontData } from "astro:assets";
import satori, { type Font, type FontWeight } from "satori";
import sharp from "sharp";
import mark from "../../../public/favicon.svg?raw";
import { DS_TOKENS } from "../../design-system/tokens.generated.ts";
import {
  dateTicks,
  runAndTrail,
  seasonEndMark,
  seasonPlot,
} from "../../lib/chart.ts";
import { cacheDir, isCacheReadOnly } from "../../lib/dev-cache.ts";
import type { Abbr, Game } from "../../lib/elo.ts";
import {
  dayWithYear,
  figure,
  int,
  pct,
  pctTenth,
  rating,
  record,
  shortDay,
  signed,
} from "../../lib/format.ts";
import { gameView } from "../../lib/game.ts";
import { share } from "../../lib/injury-record.ts";
import { reportClock } from "../../lib/matchup.ts";
import { homeHeading, leaders, SHARE_SIZE } from "../../lib/meta.ts";
import { recordUsedShareHash } from "../../lib/page-cache.ts";
import { oddsPct } from "../../lib/race.ts";
import {
  shareImage,
  shareName,
  type Route,
  type ShareImage,
} from "../../lib/routes.ts";
import {
  activeShareGames,
  allSeasons,
  allTrackRecord,
  currentSeason,
  injuryRecord,
  playerDirectory,
  playerViewById,
  scheduleStrength,
  shareScope,
  topSharePlayers,
  type SeasonView,
} from "../../lib/season.ts";
import {
  currentOdds,
  lotteryBoard,
  todaySlate,
} from "../../lib/season-odds.ts";
import { place, standingsRecord } from "../../lib/teams.ts";
import { gamePaint, lineColor } from "../../lib/tint.ts";

export function getStaticPaths() {
  const current = currentSeason();
  const scope = shareScope();
  const out: { params: { image: string }; props: Props }[] = [];

  for (const season of allSeasons()) {
    const pages: Route[] = [
      { kind: "home", season },
      ...season.model.abbrs.map((abbr): Route => ({
        kind: "team",
        season,
        abbr,
      })),
    ];
    for (const route of pages) {
      const image = shareImage(route, current, scope);
      out.push({
        params: { image: shareName(image) },
        props: { season, image },
      });
    }
  }

  const singletons: ShareImage[] = [
    { kind: "today" },
    { kind: "odds" },
    { kind: "players" },
    { kind: "compare" },
    { kind: "injury-report" },
    { kind: "record" },
    { kind: "lottery" },
    { kind: "schedule" },
  ];
  for (const image of singletons) {
    out.push({
      params: { image: shareName(image) },
      props: { season: current, image },
    });
  }

  for (const game of activeShareGames()) {
    const image: ShareImage = { kind: "game", season: current, game };
    out.push({
      params: { image: shareName(image) },
      props: { season: current, image, game },
    });
  }

  for (const row of topSharePlayers()) {
    const image: ShareImage = { kind: "player", id: row.id, name: row.name };
    out.push({
      params: { image: shareName(image) },
      props: { season: current, image, playerId: row.id },
    });
  }

  return out;
}

type Props = {
  season: SeasonView;
  image: ShareImage;
  game?: Game;
  playerId?: number;
};

// Design system tokens resolved directly from src/design-system/tokens.generated.ts (W3C DTCG single source of truth).
const TOKENS: Record<string, string> = {
  "--ground": DS_TOKENS.color.bgGround,
  "--surface": DS_TOKENS.color.bgSurface,
  "--raised": DS_TOKENS.color.bgInset,
  "--border": DS_TOKENS.color.borderDefault,
  "--text": DS_TOKENS.color.textPrimary,
  "--muted": DS_TOKENS.color.textMuted,
  "--accent": DS_TOKENS.color.accent,
  "--grid": DS_TOKENS.color.vizGrid,
  "--line-other": DS_TOKENS.color.vizLineMuted,
  "--line-faded": String(DS_TOKENS.chart.lineFaded),
  "--result-playin": DS_TOKENS.color.vizPlayin,
  "--rise": DS_TOKENS.color.positive,
  "--tint-rest": `color-mix(in oklab, var(--tint) ${Math.round(DS_TOKENS.chart.tintMix * 100)}%, ${DS_TOKENS.color.vizLineMuted})`,
};

/** A token with its var()s filled in; `own` adds properties, such as a team's --tint. */
function token(name: string, own: Record<string, string> = {}): string {
  const value = own[name] ?? TOKENS[name];
  if (value === undefined)
    throw new Error(`share/[image].png.ts: unknown design token ${name}`);
  return value.replace(/var\((--[\w-]+)\)/g, (_, inner: string) =>
    token(inner, own),
  );
}

const WEIGHTS: readonly FontWeight[] = [
  100, 200, 300, 400, 500, 600, 700, 800, 900,
];
const isWeight = (n: number): n is FontWeight => WEIGHTS.some((w) => w === n);

async function loadFontBuffer(
  srcUrl: string,
  requestUrl: URL,
): Promise<ArrayBuffer> {
  const local = join(process.cwd(), "dist", srcUrl.replace(/^\/+/, ""));
  if (existsSync(local)) {
    const buf = readFileSync(local);
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  }
  return fetch(experimental_getFontFileURL(srcUrl, requestUrl)).then((res) =>
    res.arrayBuffer(),
  );
}

let faces: Promise<Font[]> | undefined;
/** The share entries' woff faces in astro.config.mjs, loaded once per build. */
const loadFaces = (requestUrl: URL) =>
  (faces ??= Promise.all([
    ...fontData["--font-ibm-plex-sans-share"].map(async (face) => {
      const src = face.src.find((s) => s.format === "woff");
      const weight = Number(face.weight);
      if (!src || !isWeight(weight))
        throw new Error(
          `IBM Plex Sans ${face.weight} has no woff file for Satori`,
        );
      const data = await loadFontBuffer(src.url, requestUrl);
      return { name: "IBM Plex Sans", data, weight, style: "normal" as const };
    }),
    ...fontData["--font-space-grotesk-share"].map(async (face) => {
      const src = face.src.find((s) => s.format === "woff");
      const weight = Number(face.weight);
      if (!src || !isWeight(weight))
        throw new Error(
          `Space Grotesk ${face.weight} has no woff file for Satori`,
        );
      const data = await loadFontBuffer(src.url, requestUrl);
      return { name: "Space Grotesk", data, weight, style: "normal" as const };
    }),
  ]));

type El = { type: string; props: Record<string, unknown> };
const h = (
  type: string,
  props: Record<string, unknown>,
  ...children: (El | string)[]
): El => ({ type, props: { ...props, children } });

const { width: W, height: H } = SHARE_SIZE;
const PAD = 64;
const TICKS = 64;
const PLOT_W = W - 2 * PAD - TICKS;
const PLOT_H = 280;
const MARK = 28;
const LABEL = 88;

const extractTint = (style: string) =>
  /--tint:\s*([^;]+)/.exec(style)?.[1]?.trim() ?? token("--accent");

/** Shared Elo Sphere + heavy editorial caps SWISHRANK lockup. */
function brandLockup(iconSize: number, fontSize: number): El {
  return h(
    "div",
    {
      style: {
        display: "flex",
        alignItems: "center",
        gap: 14,
        fontSize,
        fontWeight: 800,
        letterSpacing: "0.06em",
      },
    },
    h("img", {
      src: `data:image/svg+xml,${encodeURIComponent(mark)}`,
      width: iconSize,
      height: iconSize,
    }),
    h(
      "div",
      { style: { display: "flex", alignItems: "baseline" } },
      h(
        "span",
        { style: { color: token("--text"), fontWeight: 800 } },
        "SWISH",
      ),
      h(
        "span",
        { style: { color: token("--accent"), fontWeight: 800 } },
        "RANK",
      ),
    ),
  );
}

/** Shared outer frame with SwishRank wordmark, heading, and subtitle. */
function frame(
  heading: string,
  sub: string,
  rightTag: string | null,
  ...body: El[]
): El {
  return h(
    "div",
    {
      style: {
        width: W,
        height: H,
        display: "flex",
        background: token("--surface"),
        color: token("--text"),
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
          margin: `48px ${PAD}px 40px`,
        },
      },
      h(
        "div",
        {
          style: {
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          },
        },
        brandLockup(34, 26),
        ...(rightTag
          ? [
              h(
                "div",
                {
                  style: {
                    display: "flex",
                    fontSize: 22,
                    fontWeight: 500,
                    color: token("--muted"),
                  },
                },
                rightTag,
              ),
            ]
          : []),
      ),
      h(
        "div",
        {
          style: {
            display: "flex",
            marginTop: 26,
            fontSize: 54,
            lineHeight: "62px",
            fontWeight: 700,
            letterSpacing: "-0.015em",
          },
        },
        heading,
      ),
      h(
        "div",
        {
          style: {
            display: "flex",
            marginTop: 6,
            fontSize: 26,
            lineHeight: "34px",
            fontWeight: 500,
            color: token("--muted"),
          },
        },
        sub,
      ),
      ...body,
    ),
  );
}

/** The season's rating chart: every line in its resting tint, or with `own`, that team's in its colour over grey. */
function chart(season: SeasonView, own: Abbr | null): El {
  const m = season.model;
  const ser = m.series;
  const plot = seasonPlot(m, { w: PLOT_W, h: PLOT_H });
  const { n, ticks, x, y } = plot;
  const split = runAndTrail(m);
  const tint = (a: Abbr) => ({ "--tint": lineColor(m.data.teams[a]) });
  const stroke = (a: Abbr) =>
    own === null
      ? { stroke: token("--tint-rest", tint(a)), "stroke-width": 2.5 }
      : a === own
        ? { stroke: token("--tint", tint(a)), "stroke-width": 5 }
        : {
            stroke: token("--line-other"),
            "stroke-opacity": token("--line-faded"),
            "stroke-width": 1.5,
          };
  const drawOrder = [...m.order]
    .reverse()
    .sort((p, q) => Number(p === own) - Number(q === own));
  const marker = seasonEndMark(m);
  const muted = token("--muted");

  const text = (style: Record<string, unknown>, value: string) =>
    h(
      "div",
      {
        style: {
          position: "absolute",
          display: "flex",
          fontSize: 20,
          lineHeight: "24px",
          color: muted,
          ...style,
        },
      },
      value,
    );
  const atDay = (i: number) =>
    i === 0
      ? { left: TICKS }
      : i === n - 1
        ? { right: 0 }
        : {
            left: TICKS + x(i) - LABEL / 2,
            width: LABEL,
            justifyContent: "center",
          };

  return h(
    "div",
    {
      style: {
        position: "relative",
        display: "flex",
        width: TICKS + PLOT_W,
        height: MARK + PLOT_H + 32,
        marginTop: "auto",
      },
    },
    ...ticks.map((t) =>
      text(
        {
          top: MARK + y(t) - 12,
          left: 0,
          width: TICKS - 16,
          justifyContent: "flex-end",
        },
        String(t),
      ),
    ),
    ...(marker
      ? [text({ top: 0, right: PLOT_W - x(marker.i) + 4 }, marker.label)]
      : []),
    h(
      "svg",
      {
        width: PLOT_W + 10,
        height: PLOT_H,
        viewBox: `0 0 ${PLOT_W + 10} ${PLOT_H}`,
        style: { position: "absolute", top: MARK, left: TICKS },
      },
      ...ticks.map((t) =>
        h("path", {
          d: `M0,${y(t)}H${PLOT_W}`,
          stroke: token("--grid"),
          "stroke-width": 1.5,
        }),
      ),
      ...(marker
        ? [
            h("path", {
              d: `M${x(marker.i).toFixed(1)},0V${PLOT_H}`,
              stroke: muted,
              "stroke-width": 1.5,
            }),
          ]
        : []),
      ...drawOrder.flatMap((a) => {
        const line = { fill: "none", "stroke-linejoin": "round", ...stroke(a) };
        const { run, trail } = split(a, plot.pts(a));
        const dots = {
          "stroke-dasharray": `1 ${Number(line["stroke-width"]) * 2.5}`,
          "stroke-linecap": "round",
        };
        return [
          ...(trail
            ? [h("polyline", { points: trail, ...line, ...dots })]
            : []),
          h("polyline", { points: run, ...line }),
        ];
      }),
      ...(own
        ? [
            h("circle", {
              cx: PLOT_W,
              cy: y(ser[n - 1].r[own]),
              r: 7,
              fill: token("--tint", tint(own)),
              stroke: token("--surface"),
              "stroke-width": 3,
            }),
          ]
        : []),
    ),
    ...dateTicks(
      ser.map((d) => d.day),
      LABEL / PLOT_W,
    ).map((d) => text({ top: MARK + PLOT_H + 8, ...atDay(d.i) }, d.text)),
  );
}

function seasonOrTeamCard(season: SeasonView, own: Abbr | null): El {
  const m = season.model;
  const heading = own ? m.data.teams[own].name : homeHeading(season);
  const standing =
    own &&
    `${season.current ? "" : "finished "}${place(m, own)} of ${m.abbrs.length} at ${rating(m.r[own])} · ${season.label}`;
  const fact = standing
    ? `${standing[0].toUpperCase()}${standing.slice(1)}`
    : leaders(season);
  return h(
    "div",
    {
      style: {
        width: W,
        height: H,
        display: "flex",
        background: token("--surface"),
        color: token("--text"),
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
          margin: `52px ${PAD}px 36px`,
        },
      },
      brandLockup(36, 28),
      h(
        "div",
        {
          style: {
            display: "flex",
            marginTop: 30,
            fontSize: 60,
            lineHeight: "68px",
            fontWeight: 700,
            letterSpacing: "-0.015em",
          },
        },
        heading,
      ),
      h(
        "div",
        {
          style: {
            display: "flex",
            marginTop: 6,
            fontSize: 32,
            lineHeight: "40px",
            fontWeight: 500,
            color: token("--muted"),
          },
        },
        fact,
      ),
      ...(m.series.length > 1 ? [chart(season, own)] : []),
    ),
  );
}

function statBox(
  label: string,
  value: string,
  sub: string,
  accent = false,
  valueSize = 56,
): El {
  return h(
    "div",
    {
      style: {
        flexGrow: 1,
        flexBasis: 0,
        display: "flex",
        flexDirection: "column",
        padding: "24px 26px",
        borderRadius: 10,
        background: token("--raised"),
        border: `1.5px solid ${accent ? token("--accent") : token("--border")}`,
      },
    },
    h(
      "div",
      {
        style: {
          display: "flex",
          fontSize: 22,
          color: token("--muted"),
          fontWeight: 500,
        },
      },
      label,
    ),
    h(
      "div",
      {
        style: {
          display: "flex",
          marginTop: 12,
          fontSize: valueSize,
          lineHeight: `${valueSize + 6}px`,
          fontWeight: 700,
          color: accent ? token("--accent") : token("--text"),
        },
      },
      value,
    ),
    h(
      "div",
      {
        style: {
          display: "flex",
          marginTop: 8,
          fontSize: 20,
          color: token("--muted"),
        },
      },
      sub,
    ),
  );
}

function todayCard(): El {
  const slate = todaySlate();
  const title = slate.day
    ? `NBA Games · ${shortDay(slate.day)}`
    : "Today's NBA Games";
  const sub = slate.games.length
    ? `${slate.games.length} games · Lineup-adjusted win chances${slate.latestReport ? ` · Injury report ${reportClock(slate.latestReport)}` : ""}`
    : "Daily NBA win chances and injury-report updates";
  const shown = slate.games.slice(0, 4);
  return frame(
    title,
    sub,
    "swishrank.com/today",
    h(
      "div",
      {
        style: {
          display: "flex",
          flexDirection: "column",
          gap: 16,
          marginTop: 32,
        },
      },
      ...shown.map((g) => {
        const [away, home] = g.fixture.lines;
        const shift = Math.round(g.lineupsEdge);
        const shiftTxt =
          Math.abs(shift) >= 8
            ? `+${Math.abs(shift)} ${shift > 0 ? g.homeShort : g.awayShort}`
            : "";
        return h(
          "div",
          {
            style: {
              display: "flex",
              alignItems: "center",
              padding: "16px 22px",
              borderRadius: 8,
              background: token("--raised"),
              border: `1px solid ${token("--border")}`,
              gap: 16,
            },
          },
          h(
            "div",
            {
              style: {
                display: "flex",
                alignItems: "center",
                gap: 12,
                width: 250,
              },
            },
            h("div", {
              style: {
                width: 14,
                height: 14,
                borderRadius: 99,
                background: g.awayTint,
                flexShrink: 0,
              },
            }),
            h(
              "div",
              {
                style: {
                  display: "flex",
                  fontSize: 25,
                  fontWeight: g.fixture.fav === "a" ? 700 : 500,
                  color:
                    g.fixture.fav === "a" ? token("--text") : token("--muted"),
                },
              },
              `${g.awayShort} ${pct(away.chance)}`,
            ),
          ),
          h(
            "div",
            {
              style: {
                display: "flex",
                flexGrow: 1,
                height: 10,
                borderRadius: 6,
                overflow: "hidden",
                gap: 4,
              },
            },
            h("div", {
              style: {
                width: `${Math.max(4, Math.min(96, Math.round(away.chance * 100)))}%`,
                height: 10,
                background: g.awayTint,
                borderRadius: 4,
              },
            }),
            h("div", {
              style: {
                flexGrow: 1,
                height: 10,
                background: g.homeTint,
                borderRadius: 4,
              },
            }),
          ),
          h(
            "div",
            {
              style: {
                display: "flex",
                alignItems: "center",
                justifyContent: "flex-end",
                gap: 12,
                width: 250,
              },
            },
            h(
              "div",
              {
                style: {
                  display: "flex",
                  fontSize: 25,
                  fontWeight: g.fixture.fav === "h" ? 700 : 500,
                  color:
                    g.fixture.fav === "h" ? token("--text") : token("--muted"),
                },
              },
              `${pct(home.chance)} ${g.homeShort}`,
            ),
            h("div", {
              style: {
                width: 14,
                height: 14,
                borderRadius: 99,
                background: g.homeTint,
                flexShrink: 0,
              },
            }),
          ),
          h(
            "div",
            {
              style: {
                display: "flex",
                justifyContent: "flex-end",
                width: 165,
                fontSize: 18,
                fontWeight: 600,
                color: shiftTxt ? token("--accent") : token("--muted"),
              },
            },
            shiftTxt || "—",
          ),
        );
      }),
    ),
  );
}

function oddsCard(season: SeasonView): El {
  const odds = currentOdds();
  const m = season.model;
  const rows = odds
    ? [...m.abbrs]
        .sort((a, b) => odds.teams[b].title - odds.teams[a].title)
        .slice(0, 6)
        .map((a) => ({
          abbr: a,
          name: m.data.teams[a].name,
          tint: lineColor(m.data.teams[a]),
          title: odds.teams[a].title,
          wins: odds.teams[a].wins,
        }))
    : [];
  const top = rows[0];
  const maxVal = Math.max(1, ...rows.map((r) => r.title));
  return frame(
    `${season.label} NBA Playoff and Championship Odds`,
    top
      ? `The ${m.data.teams[top.abbr].short} lead the championship race at ${oddsPct(top.title)} across 20,000 simulated seasons.`
      : "20,000 simulated seasons",
    "swishrank.com/odds",
    h(
      "div",
      {
        style: {
          display: "flex",
          flexDirection: "column",
          gap: 14,
          marginTop: 28,
        },
      },
      ...rows.map((r) =>
        h(
          "div",
          { style: { display: "flex", alignItems: "center", gap: 18 } },
          h("div", {
            style: {
              width: 14,
              height: 14,
              borderRadius: 99,
              background: r.tint,
              flexShrink: 0,
            },
          }),
          h(
            "div",
            {
              style: {
                display: "flex",
                width: 340,
                fontSize: 25,
                fontWeight: 600,
              },
            },
            r.name,
          ),
          h(
            "div",
            {
              style: {
                display: "flex",
                flexGrow: 1,
                height: 16,
                borderRadius: 6,
                background: token("--grid"),
                overflow: "hidden",
              },
            },
            h("div", {
              style: {
                width: `${Math.max(4, Math.round((r.title / maxVal) * 100))}%`,
                height: 16,
                background: r.tint,
                borderRadius: 6,
              },
            }),
          ),
          h(
            "div",
            {
              style: {
                display: "flex",
                width: 96,
                justifyContent: "flex-end",
                fontSize: 25,
                fontWeight: 700,
              },
            },
            oddsPct(r.title),
          ),
          h(
            "div",
            {
              style: {
                display: "flex",
                width: 112,
                justifyContent: "flex-end",
                fontSize: 22,
                color: token("--muted"),
              },
            },
            `${r.wins.toFixed(1)} W`,
          ),
        ),
      ),
    ),
  );
}

function playersCard(): El {
  const dir = playerDirectory().slice(0, 6);
  const top = dir[0];
  const maxT = Math.max(1, ...dir.map((p) => p.total));
  return frame(
    "Best NBA Players Right Now",
    top
      ? `${top.name} (${top.teamShort}) leads the league with a ${Math.round(top.total)} rating.`
      : "Ranked by player rating since 2015–16",
    "swishrank.com/players",
    h(
      "div",
      {
        style: {
          display: "flex",
          flexDirection: "column",
          gap: 14,
          marginTop: 28,
        },
      },
      ...dir.map((p) =>
        h(
          "div",
          { style: { display: "flex", alignItems: "center", gap: 16 } },
          h(
            "div",
            {
              style: {
                display: "flex",
                width: 42,
                fontSize: 24,
                fontWeight: 700,
                color: p.rank === 1 ? token("--accent") : token("--muted"),
              },
            },
            `#${p.rank}`,
          ),
          h("div", {
            style: {
              width: 14,
              height: 14,
              borderRadius: 99,
              background: p.tint,
              flexShrink: 0,
            },
          }),
          h(
            "div",
            {
              style: {
                display: "flex",
                width: 340,
                fontSize: 26,
                fontWeight: 600,
              },
            },
            p.name,
          ),
          h(
            "div",
            {
              style: {
                display: "flex",
                width: 140,
                fontSize: 22,
                color: token("--muted"),
              },
            },
            p.teamShort,
          ),
          h(
            "div",
            {
              style: {
                display: "flex",
                flexGrow: 1,
                height: 14,
                borderRadius: 6,
                background: token("--grid"),
                overflow: "hidden",
              },
            },
            h("div", {
              style: {
                width: `${Math.max(8, Math.round((p.total / maxT) * 100))}%`,
                height: 14,
                background: p.tint,
                borderRadius: 6,
              },
            }),
          ),
          h(
            "div",
            {
              style: {
                display: "flex",
                width: 70,
                justifyContent: "flex-end",
                fontSize: 26,
                fontWeight: 700,
              },
            },
            String(Math.round(p.total)),
          ),
        ),
      ),
    ),
  );
}

function compareCard(): El {
  const dir = playerDirectory().slice(0, 2);
  return frame(
    "Compare NBA Players",
    "Put career player ratings side by side since 2015–16.",
    "swishrank.com/players/compare",
    h(
      "div",
      { style: { display: "flex", gap: 24, marginTop: 40 } },
      ...dir.map((p, idx) =>
        statBox(
          `#${p.rank} · ${p.teamShort}`,
          p.name,
          `Rating: ${Math.round(p.total)}`,
          idx === 0,
          36,
        ),
      ),
    ),
  );
}

function injuryCard(): El {
  const r = injuryRecord();
  const played = (t: { listed: number; played: number }) => pctTenth(share(t));
  return frame(
    "The NBA Injury Report",
    `How often each status plays across ${int(r.games)} games since ${r.since.replace("-", "–")}.`,
    "swishrank.com/injury-report",
    h(
      "div",
      { style: { display: "flex", gap: 20, marginTop: 48 } },
      statBox(
        "Probable",
        played(r.statuses.Probable),
        `${int(r.statuses.Probable.played)} of ${int(r.statuses.Probable.listed)}`,
      ),
      statBox(
        "Questionable",
        played(r.statuses.Questionable),
        `${int(r.statuses.Questionable.played)} of ${int(r.statuses.Questionable.listed)}`,
        true,
      ),
      statBox(
        "Doubtful",
        played(r.statuses.Doubtful),
        `${int(r.statuses.Doubtful.played)} of ${int(r.statuses.Doubtful.listed)}`,
      ),
      statBox(
        "Out",
        played(r.statuses.Out),
        `${int(r.statuses.Out.played)} of ${int(r.statuses.Out.listed)}`,
      ),
    ),
  );
}

function recordCard(): El {
  const rec = allTrackRecord();
  return frame(
    "SwishRank Track Record",
    `Every pre-game win chance scored across ${int(rec.all.games)} games since 2015–16.`,
    "swishrank.com/record",
    h(
      "div",
      { style: { display: "flex", gap: 22, marginTop: 42 } },
      statBox(
        "Favorites won",
        pctTenth(rec.all.favouriteWon),
        `${int(rec.all.games)} games`,
      ),
      statBox(
        "SwishRank log loss",
        rec.same.model.logLoss.toFixed(4),
        "Lower is better",
        true,
      ),
      statBox(
        "Vegas log loss",
        rec.same.vegas.logLoss.toFixed(4),
        `${int(rec.same.model.games)} priced games`,
      ),
    ),
  );
}

function lotteryCard(season: SeasonView): El {
  const board = lotteryBoard();
  const year = 2000 + Number(season.id.slice(5));
  const rows = board.projected.slice(0, 6);
  return frame(
    `${year} NBA Draft Lottery`,
    "Official NBA lottery odds on 20,000-season projected standings.",
    "swishrank.com/lottery",
    h(
      "div",
      {
        style: {
          display: "flex",
          flexDirection: "column",
          gap: 14,
          marginTop: 28,
        },
      },
      ...rows.map((t) =>
        h(
          "div",
          { style: { display: "flex", alignItems: "center", gap: 16 } },
          h(
            "div",
            {
              style: {
                display: "flex",
                width: 42,
                fontSize: 24,
                fontWeight: 700,
                color: token("--muted"),
              },
            },
            `#${t.seed}`,
          ),
          h("div", {
            style: {
              width: 14,
              height: 14,
              borderRadius: 99,
              background: t.tint,
            },
          }),
          h(
            "div",
            {
              style: {
                display: "flex",
                width: 320,
                fontSize: 26,
                fontWeight: 600,
              },
            },
            t.name,
          ),
          h(
            "div",
            {
              style: {
                display: "flex",
                width: 120,
                fontSize: 22,
                color: token("--muted"),
              },
            },
            record(t.wins, t.losses),
          ),
          h(
            "div",
            {
              style: {
                display: "flex",
                flexGrow: 1,
                height: 14,
                borderRadius: 6,
                background: token("--grid"),
                overflow: "hidden",
              },
            },
            h("div", {
              style: {
                width: `${Math.round((t.slotTop4Pick / 53) * 100)}%`,
                height: 14,
                background: token("--result-playin"),
                borderRadius: 6,
              },
            }),
          ),
          h(
            "div",
            {
              style: {
                display: "flex",
                width: 130,
                justifyContent: "flex-end",
                fontSize: 24,
                fontWeight: 700,
                color: token("--accent"),
              },
            },
            `${t.slotFirstPick.toFixed(1)}% #1`,
          ),
        ),
      ),
    ),
  );
}

function scheduleCard(season: SeasonView): El {
  const sos = scheduleStrength();
  const m = season.model;
  const hard = sos.rows.slice(0, 4);
  const easy = sos.rows.slice(-4).reverse();
  const col = (heading: string, list: typeof hard, accent: boolean) =>
    h(
      "div",
      {
        style: {
          flexGrow: 1,
          flexBasis: 0,
          display: "flex",
          flexDirection: "column",
          gap: 12,
          padding: "20px 24px",
          borderRadius: 10,
          background: token("--raised"),
          border: `1px solid ${token("--border")}`,
        },
      },
      h(
        "div",
        {
          style: {
            display: "flex",
            fontSize: 22,
            fontWeight: 700,
            color: accent ? token("--accent") : token("--rise"),
          },
        },
        heading,
      ),
      ...list.map((r) =>
        h(
          "div",
          {
            style: {
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              fontSize: 24,
            },
          },
          h(
            "div",
            { style: { display: "flex", alignItems: "center", gap: 12 } },
            h("div", {
              style: {
                width: 12,
                height: 12,
                borderRadius: 99,
                background: lineColor(m.data.teams[r.abbr]),
              },
            }),
            h(
              "div",
              { style: { display: "flex", fontWeight: 600 } },
              `#${r.rank} ${m.data.teams[r.abbr].short}`,
            ),
          ),
          h(
            "div",
            {
              style: { display: "flex", color: token("--muted"), fontSize: 22 },
            },
            `${r.remainingDifficulty ? rating(r.remainingDifficulty) : "—"}`,
          ),
        ),
      ),
    );

  return frame(
    `${season.label} NBA Strength of Schedule`,
    "Remaining games adjusted for opponent rating, home court and rest.",
    "swishrank.com/schedule",
    h(
      "div",
      { style: { display: "flex", gap: 24, marginTop: 32 } },
      col("Hardest left", hard, true),
      col("Easiest left", easy, false),
    ),
  );
}

function gameCard(season: SeasonView, game: Game): El {
  const m = season.model;
  const view = gameView(m, game);
  const awayTeam = m.data.teams[game.away];
  const homeTeam = m.data.teams[game.home];
  const [awayStyle, homeStyle] = gamePaint(awayTeam, homeTeam);
  const awayColor = extractTint(awayStyle);
  const homeColor = extractTint(homeStyle);
  const awayRec = record(...standingsRecord(m, game.away));
  const homeRec = record(...standingsRecord(m, game.home));
  const when = dayWithYear(view.day);
  const title = `${awayTeam.short} ${game.neutral ? "vs" : "at"} ${homeTeam.short}`;
  const sub = view.played
    ? `Final score · ${when} · Pre-game odds ${pct(view.away.chance)} / ${pct(view.home.chance)}`
    : `${when} · Lineup-adjusted prediction`;

  const sideBox = (
    name: string,
    meta: string,
    big: string,
    color: string,
    alignRight = false,
  ): El =>
    h(
      "div",
      {
        style: {
          flexGrow: 1,
          flexBasis: 0,
          display: "flex",
          flexDirection: "column",
          alignItems: alignRight ? "flex-end" : "flex-start",
          padding: "26px 28px",
          borderRadius: 10,
          background: token("--raised"),
          border: `1.5px solid ${token("--border")}`,
          borderTop: `6px solid ${color}`,
        },
      },
      h(
        "div",
        { style: { display: "flex", fontSize: 32, fontWeight: 700 } },
        name,
      ),
      h(
        "div",
        {
          style: {
            display: "flex",
            marginTop: 6,
            fontSize: 22,
            color: token("--muted"),
          },
        },
        meta,
      ),
      h(
        "div",
        {
          style: {
            display: "flex",
            marginTop: 20,
            fontSize: 72,
            lineHeight: "76px",
            fontWeight: 700,
          },
        },
        big,
      ),
    );

  return frame(
    title,
    sub,
    `swishrank.com`,
    h(
      "div",
      {
        style: {
          display: "flex",
          flexDirection: "column",
          gap: 22,
          marginTop: 28,
        },
      },
      h(
        "div",
        { style: { display: "flex", gap: 24 } },
        sideBox(
          awayTeam.name,
          `#${m.rank[game.away]} · ${awayRec} · ${rating(m.r[game.away])}`,
          view.away.line ? String(view.away.line.score) : pct(view.away.chance),
          awayColor,
          false,
        ),
        sideBox(
          homeTeam.name,
          `#${m.rank[game.home]} · ${homeRec} · ${rating(m.r[game.home])}`,
          view.home.line ? String(view.home.line.score) : pct(view.home.chance),
          homeColor,
          true,
        ),
      ),
      h(
        "div",
        {
          style: {
            display: "flex",
            width: "100%",
            height: 18,
            borderRadius: 9,
            overflow: "hidden",
            gap: 4,
          },
        },
        h("div", {
          style: {
            width: `${Math.round(view.away.chance * 100)}%`,
            height: 18,
            background: awayColor,
            borderRadius: 6,
          },
        }),
        h("div", {
          style: {
            flexGrow: 1,
            height: 18,
            background: homeColor,
            borderRadius: 6,
          },
        }),
      ),
    ),
  );
}

function playerCard(season: SeasonView, id: number): El {
  const view = playerViewById(id);
  const m = season.model;
  const team = view.worth ? m.data.teams[view.worth.team] : null;
  const color = team ? lineColor(team) : token("--accent");
  const rankStr =
    view.rank.kind === "ranked"
      ? `#${view.rank.rank} of ${view.rank.of}`
      : "Career";
  const valStr =
    view.rank.kind === "ranked"
      ? figure(Math.round(view.rank.total))
      : view.last
        ? figure(Math.round(view.last.value))
        : "—";
  const changeStr =
    view.now?.change !== null && view.now !== null
      ? signed(view.now.change)
      : null;
  const peakStr = view.peak ? figure(Math.round(view.peak.value)) : "—";

  // Compact career SVG sparkline
  const pts = view.series;
  const sw = W - 2 * PAD;
  const sh = 170;
  let polyline = "";
  if (pts.length >= 2) {
    const vals = pts.map((p) => p[1]);
    const lo = Math.min(...vals) - 10;
    const hi = Math.max(...vals) + 10;
    const span = Math.max(1, hi - lo);
    polyline = pts
      .map(
        (p, i) =>
          `${((i / (pts.length - 1)) * sw).toFixed(1)},${(sh - ((p[1] - lo) / span) * sh).toFixed(1)}`,
      )
      .join(" ");
  }

  return frame(
    view.name,
    `${team ? `${team.name} · ` : ""}${rankStr} in NBA player rankings`,
    "swishrank.com/players",
    h(
      "div",
      { style: { display: "flex", gap: 20, marginTop: 22 } },
      statBox(
        view.rank.kind === "ranked" ? "Rating" : "Last rating",
        valStr,
        view.rank.kind === "ranked"
          ? rankStr
          : view.last
            ? dayWithYear(view.last.day)
            : "",
        true,
      ),
      ...(changeStr !== null
        ? [statBox("This season", changeStr, season.label)]
        : []),
      statBox(
        "Career high",
        peakStr,
        view.peak ? dayWithYear(view.peak.day) : "",
      ),
    ),
    ...(polyline
      ? [
          h(
            "div",
            { style: { display: "flex", marginTop: "auto" } },
            h(
              "svg",
              { width: sw, height: sh, viewBox: `0 0 ${sw} ${sh}` },
              h("path", {
                d: `M0,${sh / 2}H${sw}`,
                stroke: token("--grid"),
                "stroke-width": 1.5,
              }),
              h("polyline", {
                points: polyline,
                fill: "none",
                stroke: color,
                "stroke-width": 4,
                "stroke-linejoin": "round",
              }),
            ),
          ),
        ]
      : []),
  );
}

function renderCard(props: Props): El {
  const { season, image, game, playerId } = props;
  switch (image.kind) {
    case "season":
      return seasonOrTeamCard(season, null);
    case "team":
      return seasonOrTeamCard(season, image.abbr);
    case "today":
      return todayCard();
    case "odds":
      return oddsCard(season);
    case "players":
      return playersCard();
    case "compare":
      return compareCard();
    case "injury-report":
      return injuryCard();
    case "record":
      return recordCard();
    case "lottery":
      return lotteryCard(season);
    case "schedule":
      return scheduleCard(season);
    case "game":
      return game ? gameCard(season, game) : seasonOrTeamCard(season, null);
    case "player":
      return playerId !== undefined
        ? playerCard(season, playerId)
        : playersCard();
  }
}

// Content-addressed VDOM hash cache for EVERY share PNG (finished, current, singleton, game, player).
// Hashing the rendered El tree + font list + dimensions takes <0.1ms per card and skips Satori + sharp
// for any card whose pixels did not change (430+ of 458 on injury reports, 458/458 on unrelated UI edits).
const SHARE_FONT_SIG = JSON.stringify({
  size: SHARE_SIZE,
  ibm: fontData["--font-ibm-plex-sans-share"].map((f) => [
    f.weight,
    f.src.find((s) => s.format === "woff")?.url,
  ]),
  sg: fontData["--font-space-grotesk-share"].map((f) => [
    f.weight,
    f.src.find((s) => s.format === "woff")?.url,
  ]),
});

let shareDirReady = false;

export const GET: APIRoute<Props> = async ({ props, url }) => {
  const tree = renderCard(props);
  const dir = cacheDir("share");
  let cachedFile: string | null = null;
  if (dir) {
    const hash = createHash("sha256")
      .update("share-vdom-v2\n")
      .update(SHARE_FONT_SIG)
      .update("\n")
      .update(JSON.stringify(tree))
      .digest("hex")
      .slice(0, 20);
    recordUsedShareHash(hash);
    cachedFile = join(dir, `${hash}.png`);
    if (existsSync(cachedFile)) {
      return new Response(new Uint8Array(readFileSync(cachedFile)), {
        headers: { "Content-Type": "image/png" },
      });
    }
  }
  const svg = await satori(tree, {
    ...SHARE_SIZE,
    fonts: await loadFaces(url),
  });
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  if (cachedFile && dir && !isCacheReadOnly()) {
    try {
      if (!shareDirReady) {
        mkdirSync(dir, { recursive: true });
        shareDirReady = true;
      }
      const tmp = `${cachedFile}.${process.pid}.${Date.now()}.tmp`;
      writeFileSync(tmp, png);
      renameSync(tmp, cachedFile);
    } catch {
      // Non-fatal if cache is read-only.
    }
  }
  return new Response(new Uint8Array(png), {
    headers: { "Content-Type": "image/png" },
  });
};
