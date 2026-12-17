// The ratings a season's odds play its games with. A team's shown rating leaves out players out for weeks
// (src/lib/inputs.ts longAbsences) and counts missed games as zero in its last-10-game usual rotation, which is
// right for its next games and too harsh to extrapolate across the rest of a season and the playoffs. For the odds:
// - Long absences with a return date before the regular season ends return on that date at full healthy minutes,
//   while season-ending ones stay out across every step.
// - Short and medium absences still on the injury report with a return date before season's end return on that date
//   at the player's healthy minutes rate (his USUAL_DECAY-weighted minutes over non-injured games, matching
//   usualRotations(), or his season average when he missed all 10 recent games or arrived in a trade).
// - Players who already came back within the last 10 games (no longer on the report, and not sitting as healthy
//   DNP-CDs after their injury, but still carrying zero-minute injury absences in the rolling window) step back to
//   their healthy rate on the next day.
// - Restored minutes displace fill-ins rather than diluting returning players: up to half of the overflow above 240
//   minutes is trimmed from teammates' excess minutes over their average when the returning players played, and the
//   rest scales the existing rotation down proportionally.
// - Veterans with no appearances this season fall back to their prior season's fitted player value rather than 0.
import { addDays, dayKey, ELO_PER_SIGMA, finalDays, PARAMS, playerPart, START, type Abbr, type Fit, type FitDay, type Season, type SeasonData, type ShownLineups } from "./elo.ts";
import type { Injury, InjuryArchive } from "./injuries.ts";
import type { LongAbsences } from "./inputs.ts";
import { scaled, USUAL, USUAL_DECAY, type Athlete, type Lineup, type SeasonBox } from "./players.ts";
import { shownOutlook, type Outlook } from "./project.ts";
import { stage } from "./teams.ts";

/**
 * A player's minutes a game when he plays: for `abbr` this season, else anywhere this season (for mid-season
 * trades), else last season's anywhere, else 0. When `data` and `day` are given, only games on or before `day` count.
 */
export function minutesTable(box: SeasonBox, lastBox: SeasonBox | undefined, data?: SeasonData): (athlete: Athlete, abbr: Abbr, day?: string) => number {
  const last = new Map<Athlete, [number, number]>();
  for (const sides of Object.values(lastBox?.games ?? {})) {
    for (const lines of Object.values(sides)) {
      for (const l of lines ?? []) {
        const s = last.get(l[0]) ?? [0, 0];
        s[0] += l[1];
        s[1]++;
        last.set(l[0], s);
      }
    }
  }
  const lastMean = (athlete: Athlete) => {
    const s = last.get(athlete);
    return s ? s[0] / s[1] : undefined;
  };
  if (data) {
    const byAthlete = new Map<Athlete, { day: string; abbr: Abbr; min: number }[]>();
    for (const { day, games } of finalDays(data)) {
      for (const g of games) {
        for (const [abbr, lines] of Object.entries(box.games[g.id] ?? {})) {
          for (const l of lines ?? []) {
            const list = byAthlete.get(l[0]) ?? [];
            list.push({ day, abbr, min: l[1] });
            byAthlete.set(l[0], list);
          }
        }
      }
    }
    return (athlete, abbr, day) => {
      const list = byAthlete.get(athlete);
      if (list) {
        let tm = 0, tg = 0, am = 0, ag = 0;
        for (const e of list) {
          if (day !== undefined && e.day > day) break;
          am += e.min;
          ag++;
          if (e.abbr === abbr) { tm += e.min; tg++; }
        }
        if (tg > 0) return tm / tg;
        if (ag > 0) return am / ag;
      }
      return lastMean(athlete) ?? 0;
    };
  }
  const sum = new Map<string, [number, number]>();
  const add = (key: string, min: number) => { const s = sum.get(key) ?? [0, 0]; s[0] += min; s[1]++; sum.set(key, s); };
  for (const sides of Object.values(box.games)) {
    for (const [abbr, lines] of Object.entries(sides)) {
      for (const l of lines ?? []) {
        add(`${abbr} ${l[0]}`, l[1]);
        add(`cur ${l[0]}`, l[1]);
      }
    }
  }
  const mean = (key: string) => { const s = sum.get(key); return s ? s[0] / s[1] : undefined; };
  return (athlete, abbr) => mean(`${abbr} ${athlete}`) ?? mean(`cur ${athlete}`) ?? lastMean(athlete) ?? 0;
}

/** Precomputed per-season box and injury-report lookup used by returnsOutlook() to separate injury misses from DNP-CDs. */
export type AbsenceContext = {
  /** Injuries listed on the report saved the morning after `day` (or the latest before it). */
  reportFor: (day: string) => readonly Injury[];
  /** Athletes listed on any team's injury report for `day`. */
  injuredAnyOn: (day: string) => ReadonlySet<Athlete>;
  /** Athletes listed on `abbr`'s injury report for `day`. */
  injuredTeamOn: (abbr: Abbr, day: string) => ReadonlySet<Athlete>;
  /** All of a team's boxed games on or before `day`, each mapping athlete -> minutes played. */
  seasonGames: (abbr: Abbr, day: string) => readonly { day: string; minutes: ReadonlyMap<Athlete, number> }[];
  /** All of a team's boxed regular-season games on or before `day`, each mapping athlete -> minutes played. */
  regularGames: (abbr: Abbr, day: string) => readonly { day: string; minutes: ReadonlyMap<Athlete, number> }[];
  /** All of a team's boxed play-in and playoff games on or before `day`, each mapping athlete -> minutes played. */
  postseasonGames: (abbr: Abbr, day: string) => readonly { day: string; minutes: ReadonlyMap<Athlete, number> }[];
  /** A team's last `USUAL` boxed games on or before `day`, each mapping athlete -> minutes played. */
  lastWindow: (abbr: Abbr, day: string) => readonly { day: string; minutes: ReadonlyMap<Athlete, number> }[];
  /** Whether `athlete` played for a different team on or before `day` (mid-season arrival via trade). */
  playedElsewhereBy: (abbr: Abbr, athlete: Athlete, day: string) => boolean;
  /** The latest day on or before `day` that `athlete` played for (or was injured on) another team before his current stint on `abbr`, if any. */
  lastOtherTeam: (abbr: Abbr, athlete: Athlete, day: string) => string | undefined;
  /** The latest day on or before `day` that `athlete` played for `abbr`, if any. */
  lastPlayedTeam: (abbr: Abbr, athlete: Athlete, day: string) => string | undefined;
  /** The latest game on or before `day` that `athlete` played for any team, if any. */
  lastPlayedAny: (athlete: Athlete, day: string) => { day: string; abbr: Abbr } | undefined;
};

/** Indexes a season's box scores and optional injury archive once so returnsOutlook() and playoffRatings() stay fast across every day of a season. */
export function absenceContext(data: SeasonData, box: SeasonBox, archive?: InjuryArchive): AbsenceContext {
  const reportDays = archive ? Object.keys(archive.days).sort() : [];
  const reportFor = (day: string): readonly Injury[] => {
    if (!archive) return [];
    const cutoff = addDays(day, 1);
    let rd: string | undefined;
    for (const d of reportDays) {
      if (d <= cutoff) rd = d;
      else break;
    }
    return rd ? archive.days[rd].injuries : [];
  };
  const emptyAthletes: ReadonlySet<Athlete> = new Set();
  const injuredCache = new Map<string, ReadonlySet<Athlete>>();
  const injuredAnyOn = (day: string): ReadonlySet<Athlete> => {
    let s = injuredCache.get(day);
    if (!s) {
      s = new Set(reportFor(day).map((e) => e.athlete));
      injuredCache.set(day, s);
    }
    return s;
  };
  const teamInjuredCache = new Map<string, Map<Abbr, Set<Athlete>>>();
  const injuredTeamOn = (abbr: Abbr, day: string): ReadonlySet<Athlete> => {
    let byTeam = teamInjuredCache.get(day);
    if (!byTeam) {
      byTeam = new Map();
      for (const e of reportFor(day)) {
        let s = byTeam.get(e.team);
        if (!s) byTeam.set(e.team, (s = new Set()));
        s.add(e.athlete);
      }
      teamInjuredCache.set(day, byTeam);
    }
    return byTeam.get(abbr) ?? emptyAthletes;
  };
  const reportByAthlete = new Map<Athlete, { day: string; abbr: Abbr }[]>();
  for (const rd of reportDays) {
    for (const e of archive!.days[rd].injuries) {
      const arr = reportByAthlete.get(e.athlete) ?? [];
      arr.push({ day: dayKey(e.date), abbr: e.team });
      reportByAthlete.set(e.athlete, arr);
    }
  }
  const teamGames = new Map<Abbr, { day: string; regular: boolean; minutes: ReadonlyMap<Athlete, number> }[]>();
  const byAthlete = new Map<Athlete, { day: string; abbr: Abbr }[]>();
  for (const { day, games } of finalDays(data)) {
    for (const g of games) {
      const regular = stage(g.note).phase === "regular";
      for (const abbr of [g.home, g.away]) {
        const lines = box.games[g.id]?.[abbr];
        if (!lines) continue;
        const minutes = new Map<Athlete, number>(lines.map((l) => [l[0], l[1]]));
        const arr = teamGames.get(abbr) ?? [];
        arr.push({ day, regular, minutes });
        teamGames.set(abbr, arr);
        for (const l of lines) {
          const hist = byAthlete.get(l[0]) ?? [];
          hist.push({ day, abbr });
          byAthlete.set(l[0], hist);
        }
      }
    }
  }
  const seasonGames = (abbr: Abbr, day: string) => {
    const arr = teamGames.get(abbr);
    if (!arr?.length) return [];
    let end = arr.length;
    while (end > 0 && arr[end - 1].day > day) end--;
    return arr.slice(0, end);
  };
  const regularGames = (abbr: Abbr, day: string) => seasonGames(abbr, day).filter((g) => g.regular);
  const postseasonGames = (abbr: Abbr, day: string) => seasonGames(abbr, day).filter((g) => !g.regular);
  const lastWindow = (abbr: Abbr, day: string) => {
    const arr = seasonGames(abbr, day);
    return arr.slice(Math.max(0, arr.length - USUAL));
  };
  const playedElsewhereBy = (abbr: Abbr, athlete: Athlete, day: string): boolean => {
    const hist = byAthlete.get(athlete);
    if (!hist) return false;
    let playedHere = false, playedOther = false;
    for (let i = 0; i < hist.length; i++) {
      if (hist[i].day > day) break;
      if (hist[i].abbr === abbr) playedHere = true;
      else playedOther = true;
    }
    return playedOther && !playedHere;
  };
  const lastPlayedTeam = (abbr: Abbr, athlete: Athlete, day: string): string | undefined => {
    const hist = byAthlete.get(athlete);
    if (!hist) return undefined;
    for (let i = hist.length - 1; i >= 0; i--) {
      if (hist[i].day <= day && hist[i].abbr === abbr) return hist[i].day;
    }
    return undefined;
  };
  const lastPlayedAny = (athlete: Athlete, day: string): { day: string; abbr: Abbr } | undefined => {
    const hist = byAthlete.get(athlete);
    if (!hist) return undefined;
    for (let i = hist.length - 1; i >= 0; i--) {
      if (hist[i].day <= day) return hist[i];
    }
    return undefined;
  };
  const lastOtherTeam = (abbr: Abbr, athlete: Athlete, day: string): string | undefined => {
    const hist = byAthlete.get(athlete);
    let firstHere: string | undefined;
    let lastHere: string | undefined;
    if (hist) {
      for (let i = 0; i < hist.length && hist[i].day <= day; i++) {
        if (hist[i].abbr === abbr) {
          if (firstHere === undefined) firstHere = hist[i].day;
          lastHere = hist[i].day;
        }
      }
      const limit = lastHere ?? day;
      for (let i = hist.length - 1; i >= 0; i--) {
        if (hist[i].day <= limit && hist[i].abbr !== abbr && hist[i].day !== lastHere) return hist[i].day;
      }
    }
    const rep = reportByAthlete.get(athlete);
    if (rep) {
      let latest: string | undefined;
      for (const r of rep) {
        if (r.abbr !== abbr && (firstHere !== undefined ? r.day < firstHere : r.day <= day)) {
          if (latest === undefined || r.day > latest) latest = r.day;
        }
      }
      return latest;
    }
    return undefined;
  };
  return { reportFor, injuredAnyOn, injuredTeamOn, seasonGames, regularGames, postseasonGames, lastWindow, playedElsewhereBy, lastOtherTeam, lastPlayedTeam, lastPlayedAny };
}

export type ReturnsInputs = {
  model: Season;
  /** The season's fits, day by day (elo.ts fitModel). */
  fits: readonly FitDay[];
  /** Each team's usual rotation, the injury report left out (elo.ts shownLineups over players.ts usualRotations). */
  usual: ShownLineups;
  /** Who the shown rating leaves out for weeks, after each game day; undefined without injury reports. */
  away: LongAbsences | undefined;
  /** Optional indexed box/injury context to also restore short/medium absences and recently-returned players. */
  context?: AbsenceContext;
  minutes: (athlete: Athlete, abbr: Abbr, day?: string) => number;
  /** Optional prior-season fitted player values, used when a returning veteran has 0 appearances this season. */
  fallbackValues?: ReadonlyMap<Athlete, number>;
  /** The regular season's last day: a return after it stays out. */
  end: string;
};

type Restore = { athlete: Athlete; date: string; target: number; isLong: boolean };

/** Share of minutes overflow trimmed first from fill-ins' excess over their co-played minutes with returning players. */
const COPLAYED_EXCESS_SHARE = 0.5;
const TEAM_MINUTES = 240;
/** Days before `end` treated as the late-season rest window (spans every team's final ~4-5 regular games). */
const PLAYOFF_REST_DAYS = 8;
/** Pre-rest regular-season games averaged for healthy playoff-entry rotations. */
const PLAYOFF_WINDOW = 20;
/** Minimum share of pre-rest window games played to count in a team's healthy playoff rotation. */
const PLAYOFF_MIN_SHARE = 0.25;
/** Trailing games missed at the end of the pre-rest window that mark a player as long-absent without an injury archive. */
const PLAYOFF_MAX_TRAIL_MISS = 8;
/** Days after `end` roughly when Round 1 starts; `Out` entries with return dates past this stay excluded from playoff ratings. */
const PLAYOFF_ROUND1_DAYS = 7;
/** Postseason games played before a team's live playoff rotation replaces the pre-rest regular-season fallback. */
const PLAYOFF_CLEAR_GAMES = 4;

function evalFitAt(fits: readonly FitDay[], day: string, fallbackValues?: ReadonlyMap<Athlete, number>) {
  const upTo = fits.filter((f) => f.day <= day).at(-1);
  const fit: Fit | undefined = upTo?.after ?? fits[0]?.before;
  const asOf = upTo?.day ?? fits[0]?.day ?? "";
  if (!fit) return { upTo, fit: undefined, evalFit: undefined, asOf };
  let evalFit: Fit = fit;
  if (fallbackValues?.size) {
    const merged = new Map(fallbackValues);
    for (const [athlete, val] of fit.v) merged.set(athlete, val);
    evalFit = { ...fit, v: merged };
  }
  return { upTo, fit, evalFit, asOf };
}

/**
 * Each team's ratings for the games after `day`: its shown rating that day, then a step up on each distinct return
 * date as injured players rejoin at their healthy minutes rate (and on the next day for players who already returned
 * within the last 10 games). A long-absent player with no return date, or one after `end`, stays out. A day before
 * the first game day reads the absences of the first, as the shown rating's opening rotation does.
 */
export function returnsOutlook({ model, fits, usual, away, context, minutes, fallbackValues, end }: ReturnsInputs, day: string): Outlook {
  const outlook = shownOutlook(model, day);
  const { upTo, fit, evalFit, asOf } = evalFitAt(fits, day, fallbackValues);
  const gone = away?.get(asOf);
  if (!fit || !evalFit || (!gone && !context)) return outlook;
  const rotation = (upTo && usual.after.get(upTo.day)) || usual.opening;
  const scale = ELO_PER_SIGMA / PARAMS.sigma;
  const nextDay = addDays(day, 1);
  const todayReport = context ? context.reportFor(asOf) : [];

  for (const abbr of model.abbrs) {
    if (!(abbr in outlook)) continue;
    const baseRot = rotation[abbr] ?? [];
    if (!baseRot.length) continue;
    const rotMin = new Map<Athlete, number>(baseRot.map((s) => [s.athlete, s.share * 48]));
    const longMap = gone?.get(abbr);
    const games = context ? context.seasonGames(abbr, asOf) : [];
    const gamesInjured = games.map((g) => context!.injuredAnyOn(g.day));
    const gamesTeamInjured = games.map((g) => context!.injuredTeamOn(abbr, g.day));
    const windowStart = Math.max(0, games.length - USUAL);
    const windowLen = games.length - windowStart;

    const statsFor = (athlete: Athlete) => {
      let startIdx = 0;
      const lastOther = context?.lastOtherTeam(abbr, athlete, asOf);
      if (lastOther !== undefined) {
        startIdx = games.length;
        for (let k = 0; k < games.length; k++) {
          if (games[k].day > lastOther && (games[k].minutes.has(athlete) || gamesTeamInjured[k].has(athlete))) {
            startIdx = k;
            break;
          }
        }
      }
      const effWindowStart = Math.max(windowStart, startIdx);
      const effWindowLen = games.length - effWindowStart;
      let played = 0, injured = 0, lastPlayedIdx = -1, lastInjuredIdx = -1;
      let wMins = 0, wHealthy = 0, wPlayed = 0;
      for (let k = startIdx; k < games.length; k++) {
        const w = USUAL_DECAY ** (games.length - 1 - k);
        const m = games[k].minutes.get(athlete);
        const inWindow = k >= effWindowStart;
        const idx = k - effWindowStart;
        if (m !== undefined) {
          wMins += w * m;
          wHealthy += w;
          wPlayed += w;
          if (inWindow) { played++; lastPlayedIdx = idx; }
        } else if (gamesInjured[k].has(athlete)) {
          if (inWindow) { injured++; lastInjuredIdx = idx; }
        } else {
          wHealthy += w;
        }
      }
      return { n: effWindowLen, played, injured, healthy: effWindowLen - injured, wMins, wHealthy, wPlayed, lastPlayedIdx, lastInjuredIdx };
    };

    const healthyTarget = (athlete: Athlete, isLong: boolean): number => {
      const cur = rotMin.get(athlete) ?? 0;
      const full = minutes(athlete, abbr, asOf);
      if (isLong || !context) return Math.max(cur, full);
      const { n, played, healthy, wMins, wHealthy, wPlayed } = statsFor(athlete);
      if (n === 0) return Math.max(cur, full);
      const lastAny = context.lastPlayedAny(athlete, asOf);
      const tradedIn = played === 0 && lastAny !== undefined && lastAny.abbr !== abbr;
      if (healthy === 0 || wHealthy <= 0 || tradedIn) return Math.max(cur, full);
      if (played === 0) return 0;
      if (played === 1) return Math.max(wMins / wHealthy, (wPlayed / wHealthy) * full);
      return wMins / wHealthy;
    };

    const permanentlyOut = new Set<Athlete>();
    const restores = new Map<Athlete, Restore>();

    // 1. Long absences (> 21 days): season-ending ones stay out across every step; returning ones step back at full minutes.
    for (const [athlete, date] of longMap ?? []) {
      if (!date || date > end) {
        permanentlyOut.add(athlete);
        continue;
      }
      const target = healthyTarget(athlete, true);
      if (target <= 0 && !rotMin.has(athlete)) continue;
      restores.set(athlete, { athlete, date: date > day ? date : nextDay, target, isLong: true });
    }

    // 2. Short/medium absences still listed on the injury report with a return date before season's end.
    for (const e of todayReport) {
      if (e.team !== abbr || permanentlyOut.has(e.athlete) || restores.has(e.athlete)) continue;
      const lastTeam = context!.lastPlayedTeam(abbr, e.athlete, asOf);
      if (lastTeam && lastTeam > dayKey(e.date)) continue;
      if (!e.returnDate || e.returnDate > end) continue;
      const cur = rotMin.get(e.athlete) ?? 0;
      const target = healthyTarget(e.athlete, false);
      if (target > cur + 0.5) {
        restores.set(e.athlete, { athlete: e.athlete, date: e.returnDate > day ? e.returnDate : nextDay, target, isLong: false });
      }
    }

    // 3. Recently returned players: back from injury within the last 10 games, still diluted by injury zeros in the window.
    // Skip players who cleared the injury report before the latest game and sat as healthy DNP-CDs without playing since.
    if (context && windowLen) {
      for (const s of baseRot) {
        if (permanentlyOut.has(s.athlete) || restores.has(s.athlete)) continue;
        const st = statsFor(s.athlete);
        if (st.injured === 0) continue;
        if (st.lastPlayedIdx < st.lastInjuredIdx && st.lastInjuredIdx < st.n - 1) continue;
        const cur = s.share * 48;
        const target = healthyTarget(s.athlete, false);
        if (target > cur + 0.5) {
          restores.set(s.athlete, { athlete: s.athlete, date: nextDay, target, isLong: false });
        }
      }
    }

    if (!restores.size) continue;
    const list = [...restores.values()];
    const dates = [...new Set(list.map((r) => r.date))].sort();
    const steps = [outlook[abbr][0]];

    for (const d of dates) {
      const stillLongOut = new Set<Athlete>(permanentlyOut);
      const backByD = new Map<Athlete, number>();
      for (const r of list) {
        if (r.date <= d) backByD.set(r.athlete, r.target);
        else if (r.isLong) stillLongOut.add(r.athlete);
      }

      // Measure each teammate's average minutes in games where the returning players played, weighted by added minutes.
      const deltas = new Map<Athlete, number>();
      for (const [athlete, target] of backByD) {
        const delta = Math.max(0, target - (rotMin.get(athlete) ?? 0));
        if (delta > 0) deltas.set(athlete, delta);
      }
      const coSum = new Map<Athlete, number>();
      let wTotal = 0;
      let lastCoDay = "";
      if (games.length && deltas.size) {
        for (const g of games) {
          let w = 0;
          for (const [athlete, del] of deltas) if (g.minutes.has(athlete)) w += del;
          if (w <= 0) continue;
          wTotal += w;
          if (g.day > lastCoDay) lastCoDay = g.day;
          for (const [aid, m] of g.minutes) coSum.set(aid, (coSum.get(aid) ?? 0) + w * m);
        }
      }

      // Split each player's minutes into existing rotation (`baseMin`) and restored (`addedMin`) so restored minutes
      // displace existing fill-ins instead of proportionally shrinking returning players alongside the whole roster.
      const entries: { athlete: Athlete; baseMin: number; addedMin: number; excess: number }[] = [];
      const seen = new Set<Athlete>();
      for (const s of baseRot) {
        if (stillLongOut.has(s.athlete)) continue;
        const cur = s.share * 48;
        const boosted = backByD.get(s.athlete);
        const added = boosted !== undefined ? Math.max(0, boosted - cur) : 0;
        const tradedInLater = lastCoDay !== "" && context!.playedElsewhereBy(abbr, s.athlete, lastCoDay);
        const coAvg = wTotal > 0 && !tradedInLater ? (coSum.get(s.athlete) ?? 0) / wTotal : cur + added;
        const isLongRet = restores.get(s.athlete)?.isLong ?? false;
        const excess = isLongRet ? 0 : Math.max(0, cur + added - coAvg);
        entries.push({ athlete: s.athlete, baseMin: cur, addedMin: added, excess });
        seen.add(s.athlete);
      }
      for (const [athlete, target] of backByD) {
        if (target > 0 && !seen.has(athlete)) entries.push({ athlete, baseMin: 0, addedMin: target, excess: 0 });
      }

      const rawTotal = entries.reduce((s, e) => s + e.baseMin + e.addedMin, 0);
      const overflow = Math.max(0, rawTotal - TEAM_MINUTES);
      const excessSum = entries.reduce((s, e) => s + e.excess, 0);
      if (overflow > 0 && excessSum > 0) {
        const cutAmt = Math.min(overflow * COPLAYED_EXCESS_SHARE, excessSum);
        const f = cutAmt / excessSum;
        for (const e of entries) {
          const cut = e.excess * f;
          const fromAdd = Math.min(e.addedMin, cut);
          e.addedMin -= fromAdd;
          e.baseMin = Math.max(0, e.baseMin - (cut - fromAdd));
        }
      }

      const addedSum = entries.reduce((s, e) => s + e.addedMin, 0);
      const baseSum = entries.reduce((s, e) => s + e.baseMin, 0);
      let players: { athlete: Athlete; min: number }[];
      if (addedSum >= TEAM_MINUTES) {
        players = entries.filter((e) => e.addedMin > 0).map((e) => ({ athlete: e.athlete, min: e.addedMin }));
      } else {
        const targetBase = Math.max(0, TEAM_MINUTES - addedSum);
        const k = baseSum > targetBase && baseSum > 0 ? targetBase / baseSum : 1;
        players = entries
          .map((e) => ({ athlete: e.athlete, min: e.addedMin + e.baseMin * k }))
          .filter((p) => p.min > 1e-6);
      }

      // Players still out long-term keep the gap on their minutes (elo.ts gapValue), as the shown rating counts them.
      const gaps = baseRot.filter((s) => stillLongOut.has(s.athlete)).map((s) => ({ athlete: -s.athlete, share: s.share }));
      const lineup: Lineup = players.length ? [...scaled(players), ...gaps] : [];
      steps.push({ day: d, rating: START + (evalFit.r[abbr] + playerPart(evalFit, lineup)) * scale });
    }
    outlook[abbr] = steps;
  }
  return outlook;
}

/**
 * Clean playoff-entry team ratings once `day` enters the final week of the regular season (`[end - PLAYOFF_REST_DAYS .. end]`).
 * Teams routinely rest healthy starters across their final 4-5 regular-season games, which `usualRotations()` weights heavily
 * (`USUAL_DECAY = 0.85`). For the play-in and playoffs, each team's rotation is instead built from healthy per-appearance minutes
 * over its last 20 pre-rest regular-season games, excluding traded-away players, season-ending absences, and players listed `Out`
 * past Round 1's start, while still including players returning from earlier absences before the playoffs.
 * Returns `undefined` before the late-season rest window so mid-season projections stay unchanged.
 */
export function playoffRatings(
  { model, fits, away, context, minutes, fallbackValues, end }: Pick<ReturnsInputs, "model" | "fits" | "away" | "context" | "minutes" | "fallbackValues" | "end">,
  day: string,
  outlook?: Outlook,
): Record<Abbr, number> | undefined {
  const restStart = addDays(end, -PLAYOFF_REST_DAYS);
  if (day < restStart || !context) return undefined;
  const { evalFit, asOf } = evalFitAt(fits, day, fallbackValues);
  if (!evalFit) return undefined;

  const scale = ELO_PER_SIGMA / PARAMS.sigma;
  const gone = away?.get(asOf);
  const todayReport = context.reportFor(asOf);
  const outCutoff = addDays(day > end ? day : end, PLAYOFF_ROUND1_DAYS);
  const targetDay = day > end ? day : end;
  const fallbackEnd = (abbr: Abbr) => {
    const steps = outlook?.[abbr];
    let r = steps?.[0]?.rating ?? model.r[abbr];
    for (const s of steps ?? []) if (s.day <= targetDay) r = s.rating;
    return r;
  };

  const out: Record<Abbr, number> = {};
  for (const abbr of model.abbrs) {
    const postGames = context.postseasonGames(abbr, asOf);
    if (postGames.length >= PLAYOFF_CLEAR_GAMES) {
      out[abbr] = fallbackEnd(abbr);
      continue;
    }
    const regGames = context.regularGames(abbr, asOf);
    const preRest = regGames.filter((g) => g.day < restStart);
    const slice = [...preRest, ...postGames].slice(-PLAYOFF_WINDOW);
    if (!slice.length) {
      out[abbr] = fallbackEnd(abbr);
      continue;
    }
    const longMap = gone?.get(abbr);
    const excluded = new Set<Athlete>();
    const returning = new Set<Athlete>();
    for (const [athlete, date] of longMap ?? []) {
      if (!date || date > outCutoff) excluded.add(athlete);
      else returning.add(athlete);
    }
    for (const e of todayReport) {
      if (e.team !== abbr) continue;
      const lastTeam = context.lastPlayedTeam(abbr, e.athlete, asOf);
      if (lastTeam && lastTeam > dayKey(e.date)) continue;
      if (e.status === "Out" && (!e.returnDate || e.returnDate > outCutoff)) excluded.add(e.athlete);
      else if (e.returnDate && e.returnDate <= outCutoff && !excluded.has(e.athlete)) returning.add(e.athlete);
    }

    const stats = new Map<Athlete, { sum: number; n: number; lastIdx: number }>();
    slice.forEach((g, idx) => {
      for (const [a, m] of g.minutes) {
        const st = stats.get(a) ?? { sum: 0, n: 0, lastIdx: -1 };
        st.sum += m;
        st.n++;
        st.lastIdx = idx;
        stats.set(a, st);
      }
    });

    const mins = new Map<Athlete, number>();
    for (const [a, st] of stats) {
      if (excluded.has(a)) continue;
      if (context.lastPlayedAny(a, asOf)?.abbr !== abbr) continue;
      if (st.n / slice.length < PLAYOFF_MIN_SHARE) continue;
      if (slice.length - 1 - st.lastIdx >= PLAYOFF_MAX_TRAIL_MISS) continue;
      mins.set(a, st.sum / st.n);
    }

    // Players who missed the pre-rest slice injured and are returning (or already returned in the rest window) rejoin at healthy minutes.
    const restGames = regGames.filter((g) => g.day >= restStart);
    if (restGames.length) {
      const restPlayed = new Set<Athlete>();
      for (const g of restGames) for (const a of g.minutes.keys()) restPlayed.add(a);
      for (const a of restPlayed) {
        if (mins.has(a) || excluded.has(a)) continue;
        if (context.lastPlayedAny(a, asOf)?.abbr !== abbr) continue;
        let injuredInSlice = 0;
        for (const g of slice) if (context.injuredAnyOn(g.day).has(a)) injuredInSlice++;
        if (injuredInSlice >= 3) returning.add(a);
      }
    }
    for (const a of returning) {
      if (excluded.has(a)) continue;
      const lastAny = context.lastPlayedAny(a, asOf);
      if (lastAny && lastAny.abbr !== abbr && !longMap?.has(a)) continue;
      const full = minutes(a, abbr, asOf);
      if (full > (mins.get(a) ?? 0)) mins.set(a, full);
    }

    const players = [...mins].map(([athlete, min]) => ({ athlete, min })).filter((p) => p.min > 0);
    if (!players.length) {
      out[abbr] = fallbackEnd(abbr);
      continue;
    }
    out[abbr] = START + (evalFit.r[abbr] + playerPart(evalFit, scaled(players))) * scale;
  }
  return out;
}
