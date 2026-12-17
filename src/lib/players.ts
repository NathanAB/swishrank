// Players, for version 2 of the model (docs/model-v2.md): each player's box rating, which centres his value in
// the fit, and the lineup each game is predicted with. Both walk every season's box scores in date order,
// because a player's history crosses teams and seasons.
import { finalDays, type Abbr, type SeasonData } from "./elo.ts";

/** ESPN's athlete id. */
export type Athlete = number;
/** One player's game: [athlete, MIN, PTS, FGM, FGA, FTM, FTA, OREB, DREB, AST, STL, BLK, TO, PF]. */
export type BoxLine = [Athlete, number, number, number, number, number, number, number, number, number, number, number, number, number];
/** A season's box scores, from src/data/box/<season>.json: game id, then team, then the lines of every player who played. */
export type SeasonBox = { season: string; games: Record<string, Partial<Record<Abbr, BoxLine[]>>> };
/** A player in a lineup, with `share` his expected minutes / 48. */
export type Slot = { athlete: Athlete; share: number };
export type Lineup = Slot[];
export type Sides<T> = { home: T; away: T };
/** Each team's rotation, the lineup its shown rating counts, after each game day from its first game on. */
export type SeasonRotations = Map<string, Partial<Record<Abbr, Lineup>>>;
/** One season's games and box scores, the unit the walks below go through in order. */
export type SeasonPlayers = { data: SeasonData; box: SeasonBox };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isLine = (v: unknown): v is BoxLine => Array.isArray(v) && v.length === 14 && v.every((x) => typeof x === "number" && Number.isFinite(x)) && v[1] > 0;

export function parseBox(raw: unknown, id: string): SeasonBox {
  const where = `src/data/box/${id}.json`;
  if (!isRecord(raw) || raw.season !== id || !isRecord(raw.games)) throw new Error(`${where}: expected { season: "${id}", games }`);
  const games: SeasonBox["games"] = {};
  for (const [game, teams] of Object.entries(raw.games)) {
    if (!isRecord(teams)) throw new Error(`${where}: game ${game} is not a map of teams`);
    const sides: Partial<Record<Abbr, BoxLine[]>> = {};
    for (const [abbr, lines] of Object.entries(teams)) {
      if (!Array.isArray(lines) || !lines.every(isLine)) throw new Error(`${where}: game ${game} ${abbr} has a malformed line`);
      sides[abbr] = lines;
    }
    games[game] = sides;
  }
  return { season: id, games };
}

const GAME_SCORE = [1, 0.4, -0.7, 0.4, -0.4, 0.7, 0.3, 0.7, 1, 0.7, -1, -0.4];
/** Hollinger's Game Score: PTS + 0.4 FGM - 0.7 FGA - 0.4 (FTA - FTM) + 0.7 OREB + 0.3 DREB + STL + 0.7 AST + 0.7 BLK - 0.4 PF - TO. */
export const gameScore = (line: BoxLine) => GAME_SCORE.reduce((t, w, i) => t + w * line[i + 2], 0);

/** Per-36 Game Score of a player with no appearances: the 20th percentile among 2015-16 players with 500 minutes or more. */
export const REPLACEMENT = 8.49;
/** Minutes of replacement-level play every box rating starts from. */
export const PSEUDO_MINUTES = 400;

/**
 * Start-of-season frozen box state for a veteran seen in earlier seasons who is absent from `BoxRatings.athletes`
 * (e.g. a play-by-play stint before his first 1-minute box score, or a stint-only appearance).
 */
export type BoxVeteran = {
  M: number;
  last: number;
  L: number;
  shift: number;
  rawScore?: number;
  P?: number;
  g?: number;
};

/**
 * Causal fallback data for evaluating a player's box rating on any game day when he is absent from `athletes`.
 * Stored as plain serializable data so disk caches (`node:v8` serialize) preserve it verbatim.
 */
export type BoxFallback = {
  /** Minutes-weighted league center (`mean`, or `mean + meanAge` with career-age curve) after each game day. */
  center: Map<string, number>;
  /** Starting box rating before centering for a player with no prior box scores. */
  replLevel: number;
  /** Starting box rating before centering for an unseen top-3 draft pick (`topPicks`), if applicable. */
  topLevel?: number;
  /** Unseen draftees eligible for `topLevel` in this season. */
  topPicks?: Set<Athlete>;
  /** Nonzero career-age shift by athlete for this season, if an age curve is active. */
  ageShifts?: Map<Athlete, number>;
  /** Decay half-life (days) and pseudo-minutes used to evaluate `veterans`. */
  halfLife: number;
  pseudo: number;
  /** Frozen start-of-season box state for veterans seen in earlier seasons who are absent from `athletes`. */
  veterans?: Map<Athlete, BoxVeteran>;
};

/**
 * Each of a season's players' box rating, in `athletes` order: before its first game day, then after each game day.
 * `athletes` lists them by first appearance in the season's final games, day by day.
 */
export type BoxRatings = { athletes: Athlete[]; start: Float64Array; after: Map<string, Float64Array>; fallback?: BoxFallback };

const epochDay = (day: string) => Date.parse(day) / 86_400_000;
const linesOf = (box: SeasonBox, id: string): BoxLine[][] => Object.values(box.games[id] ?? {}).flatMap((lines) => (lines ? [lines] : []));

/**
 * Every season's box ratings for `halfLife`. A rating is 36 * (G + L * PSEUDO_MINUTES / 36) / (M + PSEUDO_MINUTES),
 * minus the minutes-weighted mean of every player seen so far, where G and M are his Game Score and minutes over
 * every earlier appearance, each weighted by 0.5^(days since / halfLife), and L, his starting level, is REPLACEMENT,
 * or what `level` gives for him in the season of his first appearance (version 4's top-three picks), fixed then.
 */
export function boxRatings(seasons: readonly SeasonPlayers[], halfLife: number, level?: (athlete: Athlete, season: string) => number | undefined): Map<string, BoxRatings> {
  const index = new Map<Athlete, number>();
  const G: number[] = [], M: number[] = [], last: number[] = [], L: number[] = [];
  const out = new Map<string, BoxRatings>();
  for (const { data, box } of seasons) {
    const days = finalDays(data);
    const playersOf = (id: string) => linesOf(box, id).flatMap((lines) => lines.map((l) => l[0]));
    // By first appearance, day by day: a fit sums over the players in this order, so a later game must not reorder them.
    const athletes = [...new Set([...days.flatMap(({ games }) => games.flatMap((g) => playersOf(g.id))), ...Object.keys(box.games).flatMap(playersOf)])];
    const startOf = (a: Athlete) => level?.(a, data.season) ?? REPLACEMENT;
    const snapshot = (now: number) => {
      const rel = new Float64Array(G.length);
      let sw = 0, sr = 0;
      for (let i = 0; i < G.length; i++) {
        const f = 0.5 ** ((now - last[i]) / halfLife), m = f * M[i];
        rel[i] = (36 * (f * G[i] + (L[i] * PSEUDO_MINUTES) / 36)) / (m + PSEUDO_MINUTES);
        sw += m; sr += m * rel[i];
      }
      const mean = sw ? sr / sw : REPLACEMENT;
      return Float64Array.from(athletes, (a) => {
        const i = index.get(a);
        return (i === undefined ? startOf(a) : rel[i]) - mean;
      });
    };
    const ratings: BoxRatings = { athletes, start: snapshot(days.length ? epochDay(days[0].day) : 0), after: new Map() };
    for (const { day, games } of days) {
      const now = epochDay(day);
      for (const g of games) for (const lines of linesOf(box, g.id)) for (const l of lines) {
        let i = index.get(l[0]);
        if (i === undefined) { i = G.length; index.set(l[0], i); G.push(0); M.push(0); last.push(now); L.push(startOf(l[0])); }
        const f = 0.5 ** ((now - last[i]) / halfLife);
        G[i] = f * G[i] + gameScore(l); M[i] = f * M[i] + l[1]; last[i] = now;
      }
      ratings.after.set(day, snapshot(now));
    }
    out.set(data.season, ratings);
  }
  return out;
}

/** A season's lineups. `next` holds, after each game day, the lineup each team that played takes into its next game. */
export type Lineups = {
  previous: Map<string, Sides<Lineup>>;
  atTip: Map<string, Sides<Lineup>>;
  next: Map<string, Partial<Record<Abbr, Lineup>>>;
};

/** A lineup's minutes: everyone's expected minutes scaled so the team's total is 240. */
const MINUTES = 240;
/** Expected minutes a player needs to count in a lineup. */
export const ROTATION = 10;
/** Appearances a player's expected minutes average over. */
export const RECENT = 10;
/** Expected minutes of a player with no appearances. */
export const UNKNOWN = 15;
/** Games in a team's usual-rotation window (also the early-season prior cutoff and unboxed-game guard). */
export const USUAL = 10;
/** Per-game exponential decay for a team's usual rotation (effective half-life ~4.3 games, steady-state weight 15% on the latest game). */
export const USUAL_DECAY = 0.85;
/** Minimum blend weight onto a returning player's game minutes after missing at least USUAL_RETURN_GAP consecutive boxed games. */
export const USUAL_RETURN_STEP = 0.45;
/** Consecutive missed boxed team games needed to trigger USUAL_RETURN_STEP on return. */
export const USUAL_RETURN_GAP = 3;
/** Minimum smoothed minutes a game kept in a team's usual rotation before a long-absent player fades out. */
const USUAL_MIN = 0.05;
/**
 * Games a player's minutes per game last season count for in his team's rotation until it has played USUAL games,
 * times the share of boxed games he has played in, at no more than his most minutes in one of them.
 */
const PRIOR = 1;

const mean = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
/** Players at their expected minutes, scaled so the team's total is 240, as shares of 48. */
export const scaled = (players: readonly { athlete: Athlete; min: number }[]): Lineup => {
  const total = players.reduce((s, p) => s + p.min, 0);
  return players.map((p) => ({ athlete: p.athlete, share: (p.min * MINUTES) / total / 48 }));
};

/**
 * Every season's lineups. A game's `previous` lineup is the players who played in the team's latest game this
 * season with lines; `atTip` is the players who played in the game itself, or `previous` for a side without lines.
 * Either keeps those whose expected minutes, the mean of their last `recent` appearances on any team (10, or 5 for
 * version 4), are at least 10. A team's first game has none.
 */
export function lineups(seasons: readonly SeasonPlayers[], recent = RECENT): Map<string, Lineups> {
  const minutes = new Map<Athlete, number[]>();
  const expected = (a: Athlete) => {
    const r = minutes.get(a);
    return r ? mean(r) : UNKNOWN;
  };
  const lineup = (lines: readonly BoxLine[] | undefined): Lineup =>
    scaled((lines ?? []).map((l) => ({ athlete: l[0], min: expected(l[0]) })).filter((p) => p.min >= ROTATION));
  const out = new Map<string, Lineups>();
  for (const { data, box } of seasons) {
    const latest = new Map<Abbr, BoxLine[]>();
    const season: Lineups = { previous: new Map(), atTip: new Map(), next: new Map() };
    for (const { day, games } of finalDays(data)) {
      for (const g of games) {
        const lines = box.games[g.id] ?? {};
        const previous = { home: lineup(latest.get(g.home)), away: lineup(latest.get(g.away)) };
        season.previous.set(g.id, previous);
        season.atTip.set(g.id, { home: lines[g.home] ? lineup(lines[g.home]) : previous.home, away: lines[g.away] ? lineup(lines[g.away]) : previous.away });
      }
      const played: Abbr[] = [];
      for (const g of games) for (const [abbr, lines] of Object.entries(box.games[g.id] ?? {})) {
        if (!lines) continue;
        latest.set(abbr, lines);
        played.push(abbr);
        for (const l of lines) minutes.set(l[0], [...(minutes.get(l[0]) ?? []), l[1]].slice(-recent));
      }
      season.next.set(day, Object.fromEntries(played.map((abbr) => [abbr, lineup(latest.get(abbr))])));
    }
    out.set(data.season, season);
  }
  return out;
}

/**
 * Every season's usual rotations, the lineups the site shows each team's rating with, for each team after each
 * day it plays or loses a player. Each player's expected minutes follow an exponentially weighted moving average
 * across his team's boxed games (decay USUAL_DECAY = 0.85, a missed game counting 0) scaled to 240, fading out
 * below USUAL_MIN minutes. When a player returns after missing at least USUAL_RETURN_GAP (3) consecutive boxed team
 * games (or debuts after the team has played at least that many), his minutes step at least USUAL_RETURN_STEP (45%)
 * of the way toward his return-game minutes so returning starters register on game 1 rather than crawling back over
 * 10 games. A player leaves his old team the day he plays for a new one. The rotation is empty when none of the
 * team's last USUAL games has a box score, or while fewer than half its games this season have one: the fit then
 * had few of its players to separate, so its team part already holds them. Until the team has played USUAL games,
 * a player's minutes per game last season, on any team, count as PRIOR (1) game times the share of boxed games he
 * has played in, at no more than his most minutes in one of them.
 */
export function usualRotations(seasons: readonly SeasonPlayers[]): Map<string, SeasonRotations> {
  const out = new Map<string, SeasonRotations>();
  let lastSeason = new Map<Athlete, number>();
  for (const { data, box } of seasons) {
    const smoothed = new Map<Abbr, Map<Athlete, number>>();
    const missedStreak = new Map<Abbr, Map<Athlete, number>>();
    const maxMin = new Map<Abbr, Map<Athlete, number>>();
    const appearances = new Map<Abbr, Map<Athlete, number>>();
    const recentBoxed = new Map<Abbr, boolean[]>();
    const denBy = new Map<Abbr, number>();
    const played = new Map<Abbr, number>();
    const boxed = new Map<Abbr, number>();
    const thisSeason = new Map<Athlete, { minutes: number; games: number }>();
    const teamOf = new Map<Athlete, Abbr>();
    const rotation = (abbr: Abbr): Lineup => {
      const b = boxed.get(abbr) ?? 0;
      const p = played.get(abbr) ?? 0;
      if (2 * b < p || !recentBoxed.get(abbr)?.some(Boolean)) return [];
      const sMap = smoothed.get(abbr);
      const den = denBy.get(abbr) ?? 0;
      if (!sMap?.size || den <= 0) return [];
      const prior = p < USUAL ? PRIOR : 0;
      const mxMap = maxMin.get(abbr)!;
      const appMap = appearances.get(abbr)!;
      return scaled([...sMap].map(([athlete, min]) => {
        const rate = lastSeason.get(athlete);
        if (rate === undefined || prior === 0) return { athlete, min };
        const last = Math.min(rate, mxMap.get(athlete) ?? 0);
        const weight = (prior * (appMap.get(athlete) ?? 0)) / b;
        return { athlete, min: (min * den + weight * last) / (den + weight) };
      }));
    };
    const season: SeasonRotations = new Map();
    for (const { day, games } of finalDays(data)) {
      const teams = new Set<Abbr>();
      for (const g of games) for (const abbr of [g.home, g.away]) {
        const lines = box.games[g.id]?.[abbr];
        played.set(abbr, (played.get(abbr) ?? 0) + 1);
        recentBoxed.set(abbr, [...(recentBoxed.get(abbr) ?? []), lines !== undefined].slice(-USUAL));
        teams.add(abbr);
        if (!lines) continue;
        const prevBoxed = boxed.get(abbr) ?? 0;
        boxed.set(abbr, prevBoxed + 1);
        const sMap = smoothed.get(abbr) ?? new Map<Athlete, number>();
        const mMap = missedStreak.get(abbr) ?? new Map<Athlete, number>();
        const mxMap = maxMin.get(abbr) ?? new Map<Athlete, number>();
        const appMap = appearances.get(abbr) ?? new Map<Athlete, number>();
        const lineMap = new Map<Athlete, number>(lines.map((l) => [l[0], l[1]]));
        const newDen = USUAL_DECAY * (denBy.get(abbr) ?? 0) + 1;
        denBy.set(abbr, newDen);
        const baseAlpha = 1 / newDen;

        for (const [ath, oldVal] of [...sMap]) {
          const m = lineMap.get(ath);
          if (m !== undefined) {
            const prevMiss = mMap.get(ath) ?? 0;
            mMap.set(ath, 0);
            mxMap.set(ath, Math.max(mxMap.get(ath) ?? 0, m));
            appMap.set(ath, (appMap.get(ath) ?? 0) + 1);
            const alpha = prevMiss >= USUAL_RETURN_GAP && m > oldVal ? Math.max(baseAlpha, USUAL_RETURN_STEP) : baseAlpha;
            sMap.set(ath, oldVal + alpha * (m - oldVal));
          } else {
            mMap.set(ath, (mMap.get(ath) ?? 0) + 1);
            const nextVal = oldVal * (1 - baseAlpha);
            if (nextVal < USUAL_MIN) { sMap.delete(ath); mMap.delete(ath); }
            else sMap.set(ath, nextVal);
          }
        }
        for (const [ath, m] of lineMap) {
          const so = thisSeason.get(ath) ?? { minutes: 0, games: 0 };
          thisSeason.set(ath, { minutes: so.minutes + m, games: so.games + 1 });
          if (!sMap.has(ath)) {
            mMap.set(ath, 0);
            mxMap.set(ath, Math.max(mxMap.get(ath) ?? 0, m));
            appMap.set(ath, (appMap.get(ath) ?? 0) + 1);
            const alpha = prevBoxed >= USUAL_RETURN_GAP ? Math.max(baseAlpha, USUAL_RETURN_STEP) : baseAlpha;
            sMap.set(ath, alpha * m);
          }
          const left = teamOf.get(ath);
          teamOf.set(ath, abbr);
          if (left !== undefined && left !== abbr) {
            const had = smoothed.get(left)?.delete(ath) ?? false;
            missedStreak.get(left)?.delete(ath);
            maxMin.get(left)?.delete(ath);
            appearances.get(left)?.delete(ath);
            if (had) teams.add(left);
          }
        }
        smoothed.set(abbr, sMap);
        missedStreak.set(abbr, mMap);
        maxMin.set(abbr, mxMap);
        appearances.set(abbr, appMap);
      }
      season.set(day, Object.fromEntries([...teams].map((abbr) => [abbr, rotation(abbr)])));
    }
    out.set(data.season, season);
    lastSeason = new Map([...thisSeason].map(([athlete, { minutes, games }]) => [athlete, minutes / games]));
  }
  return out;
}
