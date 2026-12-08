// What the site shows of a season's odds (src/lib/project.ts): each team's projected record and its chances of a
// top-6 seed, the play-in, the playoffs, the Finals, the title and the first draft pick, and its title and playoff
// chances on every day of the season so far, for the title race and the week's changes.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Abbr } from "./elo.ts";
import {
  meanWins,
  seriesChance,
  simulate,
  winsAt,
  type Projection,
  type Setup,
} from "./project.ts";
import { conferenceOf, type Conference } from "./teams.ts";

/** Seasons played out for the day's odds, and for each earlier day's. */
export const RUNS = 20_000;
export const HISTORY_RUNS = 2_000;

/** One team's odds, each chance in percent to a tenth; `seed` holds seeds 1 to 15 in its conference. */
export type TeamOdds = {
  wins: number;
  winsLow: number;
  winsHigh: number;
  top6: number;
  playIn: number;
  playoffs: number;
  round2: number;
  confFinals: number;
  finals: number;
  title: number;
  firstPick: number;
  top4Pick: number;
  seed: number[];
};
/** A projected playoff pairing: higher seed (or better record in the Finals), lower seed, its chance of happening and the higher seed's exact best-of-7 chance. */
export type MatchupOdds = {
  hi: Abbr;
  lo: Abbr;
  chance: number;
  series: number;
};
/** Wins needed for a playoff cut line, as the 25th, 50th and 75th percentiles across simulated seasons. */
export type CutBand = { p25: number; p50: number; p75: number };
export type ConferenceCut = { top6: CutBand; playIn: CutBand };
/** One side's playoff and title odds (in percent to a tenth) if it wins vs. loses a single upcoming game. */
export type SideStake = {
  playoffsIfWin: number;
  playoffsIfLoss: number;
  titleIfWin: number;
  titleIfLoss: number;
};
export type GameStake = { home: SideStake; away: SideStake; maxSwing: number };
/** Every team's title and playoff chances at the end of a day. */
export type OddsDay = {
  day: string;
  title: Record<Abbr, number>;
  playoffs: Record<Abbr, number>;
};
/** A season's odds after its latest day, and its days so far, the latest's from the same odds. */
export type SeasonOdds = {
  day: string;
  teams: Record<Abbr, TeamOdds>;
  history: OddsDay[];
  matchups: {
    finals: MatchupOdds[];
    firstRound: Record<Conference, MatchupOdds[]>;
  };
  cuts: Record<Conference, ConferenceCut>;
  stakes: Record<string, GameStake>;
};

const tenth = (count: number, runs: number) =>
  Math.round((1000 * count) / runs) / 10;

/** A projection's odds for each team. */
export function teamOdds(p: Projection): Record<Abbr, TeamOdds> {
  return Object.fromEntries(
    Object.entries(p.teams).map(([abbr, o]) => [
      abbr,
      {
        wins: Math.round(meanWins(o.wins) * 10) / 10,
        winsLow: winsAt(o.wins, 0.1),
        winsHigh: winsAt(o.wins, 0.9),
        top6: tenth(
          o.seed.slice(0, 6).reduce((s, x) => s + x, 0),
          p.runs,
        ),
        playIn: tenth(o.playIn, p.runs),
        playoffs: tenth(o.playoffs, p.runs),
        round2: tenth(o.round2, p.runs),
        confFinals: tenth(o.confFinals, p.runs),
        finals: tenth(o.finals, p.runs),
        title: tenth(o.title, p.runs),
        firstPick: tenth(o.pick[0], p.runs),
        top4Pick: tenth(
          o.pick.slice(0, 4).reduce((s, x) => s + x, 0),
          p.runs,
        ),
        seed: o.seed.map((c) => tenth(c, p.runs)),
      },
    ]),
  );
}

/** Most likely Finals and first-round series from a projection, each paired with the higher seed's exact best-of-7 chance on current ratings. */
export function matchupOdds(
  p: Projection,
  ratings: Record<Abbr, number>,
  home: number,
  limits = { finals: 8, firstRound: 6 },
): SeasonOdds["matchups"] {
  const row = ([pair, count]: [string, number]): MatchupOdds => {
    const [hi, lo] = pair.split("-");
    return {
      hi,
      lo,
      chance: tenth(count, p.runs),
      series:
        Math.round(
          seriesChance(ratings[hi] ?? 1000, ratings[lo] ?? 1000, home) * 1000,
        ) / 10,
    };
  };
  const byCount = (a: [string, number], b: [string, number]) =>
    b[1] - a[1] || a[0].localeCompare(b[0]);
  const finals = [...p.finalsPairs.entries()]
    .sort(byCount)
    .slice(0, limits.finals)
    .map(row);
  const firstEntries = [...p.firstRound.entries()].sort(byCount);
  const firstRound: Record<Conference, MatchupOdds[]> = {
    East: firstEntries
      .filter(([k]) => conferenceOf(k.split("-")[0]) === "East")
      .slice(0, limits.firstRound)
      .map(row),
    West: firstEntries
      .filter(([k]) => conferenceOf(k.split("-")[0]) === "West")
      .slice(0, limits.firstRound)
      .map(row),
  };
  return { finals, firstRound };
}

/** Wins needed for the 6th and 10th seeds in each conference, as 25th, 50th and 75th percentiles. */
export function conferenceCuts(
  p: Projection,
): Record<Conference, ConferenceCut> {
  const band = (wins: readonly number[]): CutBand => ({
    p25: winsAt(wins, 0.25),
    p50: winsAt(wins, 0.5),
    p75: winsAt(wins, 0.75),
  });
  return {
    East: { top6: band(p.cut.East[6]), playIn: band(p.cut.East[10]) },
    West: { top6: band(p.cut.West[6]), playIn: band(p.cut.West[10]) },
  };
}

/** Playoff and title odds swing for each watched upcoming game, keyed by game id. */
export function gameStakes(
  p: Projection,
  abbrs: Abbr[],
  games: readonly { id: string; home: Abbr; away: Abbr }[],
): Record<string, GameStake> {
  const w = p.watched;
  if (!w) return {};
  const n = abbrs.length;
  const idx = new Map(abbrs.map((a, i) => [a, i]));
  const byId = new Map(games.map((g) => [g.id, g]));
  const pct = (num: number, den: number) =>
    den ? Math.round((num / den) * 1000) / 10 : 0;
  const out: Record<string, GameStake> = {};
  w.ids.forEach((id, k) => {
    const g = byId.get(id);
    if (!g) return;
    const hi = idx.get(g.home),
      ai = idx.get(g.away);
    if (hi === undefined || ai === undefined) return;
    const homeWon = w.homeWon[k];
    let hw = 0,
      hmW = 0,
      hmL = 0,
      htW = 0,
      htL = 0,
      amW = 0,
      amL = 0,
      atW = 0,
      atL = 0;
    for (let r = 0; r < p.runs; r++) {
      const base = r * n;
      if (homeWon[r]) {
        hw++;
        hmW += w.made[base + hi];
        htW += w.title[base + hi];
        amL += w.made[base + ai];
        atL += w.title[base + ai];
      } else {
        hmL += w.made[base + hi];
        htL += w.title[base + hi];
        amW += w.made[base + ai];
        atW += w.title[base + ai];
      }
    }
    const aw = p.runs - hw;
    const home: SideStake = {
      playoffsIfWin: pct(hmW, hw),
      playoffsIfLoss: pct(hmL, aw),
      titleIfWin: pct(htW, hw),
      titleIfLoss: pct(htL, aw),
    };
    const away: SideStake = {
      playoffsIfWin: pct(amW, aw),
      playoffsIfLoss: pct(amL, hw),
      titleIfWin: pct(atW, aw),
      titleIfLoss: pct(atL, hw),
    };
    const maxSwing =
      Math.round(
        Math.max(
          Math.abs(home.playoffsIfWin - home.playoffsIfLoss),
          Math.abs(away.playoffsIfWin - away.playoffsIfLoss),
          Math.abs(home.titleIfWin - home.titleIfLoss),
          Math.abs(away.titleIfWin - away.titleIfLoss),
        ) * 10,
      ) / 10;
    out[id] = { home, away, maxSwing };
  });
  return out;
}

/** A day of the title race from a projection. */
export const oddsDay = (day: string, p: Projection): OddsDay => ({
  day,
  title: Object.fromEntries(
    Object.entries(p.teams).map(([a, o]) => [a, tenth(o.title, p.runs)]),
  ),
  playoffs: Object.fromEntries(
    Object.entries(p.teams).map(([a, o]) => [a, tenth(o.playoffs, p.runs)]),
  ),
});

/** A finished season's title race as src/data/odds/<season>.json keeps it: one list a team, a value a day. */
export type HistoryFile = {
  season: string;
  runs: number;
  days: string[];
  title: Record<Abbr, number[]>;
  playoffs: Record<Abbr, number[]>;
};

export function toHistoryFile(
  season: string,
  runs: number,
  days: readonly OddsDay[],
): HistoryFile {
  const abbrs = Object.keys(days[0]?.title ?? {}).sort();
  return {
    season,
    runs,
    days: days.map((d) => d.day),
    title: Object.fromEntries(
      abbrs.map((a) => [a, days.map((d) => d.title[a])]),
    ),
    playoffs: Object.fromEntries(
      abbrs.map((a) => [a, days.map((d) => d.playoffs[a])]),
    ),
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isSeries = (v: unknown, n: number): v is number[] =>
  Array.isArray(v) && v.length === n && v.every((x) => typeof x === "number");

/** A history file as read from JSON, as days; undefined when there is none. */
export function parseHistory(raw: unknown, id: string): OddsDay[] | undefined {
  if (raw === undefined) return undefined;
  const where = `src/data/odds/${id}.json`;
  if (
    !isRecord(raw) ||
    raw.season !== id ||
    !Array.isArray(raw.days) ||
    !isRecord(raw.title) ||
    !isRecord(raw.playoffs)
  )
    throw new Error(
      `${where}: expected { season: "${id}", days, title, playoffs }`,
    );
  const days = raw.days.map(String);
  const { title, playoffs } = raw;
  for (const [a, v] of [...Object.entries(title), ...Object.entries(playoffs)])
    if (!isSeries(v, days.length))
      throw new Error(`${where}: ${a} needs one number a day`);
  return days.map((day, i) => ({
    day,
    title: Object.fromEntries(
      Object.entries(title).map(([a, v]) => [a, (v as number[])[i]]),
    ),
    playoffs: Object.fromEntries(
      Object.entries(playoffs).map(([a, v]) => [a, (v as number[])[i]]),
    ),
  }));
}

/**
 * Where a build keeps each day's odds for the next one, from SWISHRANK_CACHE, or nowhere when it is unset. A day's
 * odds are kept under a key made from the simulation's code and everything the day's setup holds, so a day whose
 * games, ratings or schedule change is played out again. Tests and the dev server leave it unset.
 */
const CACHE_ROOT =
  process.env.SWISHRANK_CACHE ?? process.env.SWISHRANK_CACHE_READONLY ?? null;
const CACHE = CACHE_ROOT ? join(CACHE_ROOT, "odds") : null;
const CACHE_WRITABLE = Boolean(process.env.SWISHRANK_CACHE);
let code: string | undefined;
const codeHash = () =>
  (code ??= createHash("sha256")
    .update(readFileSync(join(process.cwd(), "src", "lib", "project.ts")))
    .digest("hex"));

/** One day's title race, from the cache when its key still matches, else played out and kept there. */
export function historyDay(
  season: string,
  setup: Setup,
  seed: number,
  runs = HISTORY_RUNS,
): OddsDay {
  const run = () => oddsDay(setup.today, simulate(setup, runs, seed));
  if (!CACHE || runs !== HISTORY_RUNS) return run();
  const key = createHash("sha256")
    .update(codeHash())
    .update(JSON.stringify(setup))
    .update(`${runs} ${seed}`)
    .digest("hex");
  const file = join(CACHE, season, `${setup.today}.json`);
  try {
    const kept = JSON.parse(readFileSync(file, "utf8")) as {
      key: string;
      day: OddsDay;
    };
    if (kept.key === key) return kept.day;
  } catch {
    // No file yet, or one this build cannot read: play the day out.
  }
  const day = run();
  if (CACHE_WRITABLE) {
    try {
      mkdirSync(join(CACHE, season), { recursive: true });
      writeFileSync(file, JSON.stringify({ key, day }));
    } catch {
      // A build that cannot write the cache still has its odds.
    }
  }
  return day;
}

/** A seed for a day, so each day's odds are the same every build. */
export const daySeed = (day: string) => Number(day.replaceAll("-", ""));
