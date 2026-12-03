import { test } from "node:test";
import assert from "node:assert/strict";
import { ELO_PER_SIGMA, PARAMS, START, type Abbr, type Fit, type FitDay, type Season, type SeasonData, type ShownLineups } from "./elo.ts";
import type { InjuryArchive } from "./injuries.ts";
import type { LongAbsences } from "./inputs.ts";
import { scaled, type BoxLine, type SeasonBox } from "./players.ts";
import { absenceContext, minutesTable, returnsOutlook } from "./returns.ts";

const boxLine = (athlete: number, min: number): BoxLine => [athlete, min, 10, 4, 8, 2, 2, 1, 3, 2, 1, 0, 1, 2];

/** Builds a minimal synthetic 2-team season over `days` with custom box scores and injury reports. */
function fixture(opts: {
  days: string[];
  boxByDay: Record<string, Partial<Record<Abbr, BoxLine[]>>>;
  reports?: InjuryArchive["days"];
  playerValues: Record<number, number>;
  teamRatings?: Record<Abbr, number>;
  shown?: Record<Abbr, number>;
}) {
  const games = opts.days.map((d, i) => ({
    id: `g${i}`,
    t: `${d}T23:00Z`,
    home: "BOS",
    away: "NY",
    hs: 100,
    as: 95,
    final: true as const,
    neutral: false,
    note: "",
  }));
  const data: SeasonData = {
    season: "2026-27",
    teams: {
      BOS: { name: "Boston Celtics", short: "Celtics", color: "#007A33", alternateColor: "#FFFFFF" },
      NY: { name: "New York Knicks", short: "Knicks", color: "#006BB6", alternateColor: "#F58426" },
    },
    games,
  };
  const box: SeasonBox = {
    season: "2026-27",
    games: Object.fromEntries(games.map((g, i) => [g.id, opts.boxByDay[opts.days[i]] ?? {}])),
  };
  const archive: InjuryArchive = {
    season: "2026-27",
    days: opts.reports ?? {},
  };
  const fit: Fit = {
    r: opts.teamRatings ?? { BOS: 0, NY: 0 },
    home: 0.25,
    v: new Map(Object.entries(opts.playerValues).map(([k, v]) => [Number(k), v])),
  };
  const lastDay = opts.days.at(-1)!;
  const fits: FitDay[] = opts.days.map((day) => ({ day, games: [], before: fit, after: fit }));
  const shown = opts.shown ?? { BOS: 1000, NY: 1000 };
  const model = {
    data,
    abbrs: ["BOS", "NY"],
    r: shown,
    series: [{ day: lastDay, r: shown }],
  } as unknown as Season;
  return { data, box, archive, fit, fits, model, lastDay };
}

test("long-absent player still partially inside the 10-game window returns at full healthy minutes", () => {
  // Star (id 1, v=+1.0) played only 1 game (6 min injury exit) out of 10; backups (2..6) played all 10.
  const days = Array.from({ length: 10 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
  const boxByDay: Record<string, Partial<Record<Abbr, BoxLine[]>>> = {};
  for (let i = 0; i < 10; i++) {
    const bos = [boxLine(2, 40), boxLine(3, 40), boxLine(4, 40), boxLine(5, 40), boxLine(6, 40)];
    if (i === 0) bos.push(boxLine(1, 6));
    boxByDay[days[i]] = { BOS: bos, NY: [boxLine(10, 48), boxLine(11, 48), boxLine(12, 48), boxLine(13, 48), boxLine(14, 48)] };
  }
  const { data, box, archive, fit, fits, model, lastDay } = fixture({
    days,
    boxByDay,
    playerValues: { 1: 1.0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 10: 0, 11: 0, 12: 0, 13: 0, 14: 0 },
    shown: { BOS: 990, NY: 1000 },
  });
  // Usual rotation still holds star at 0.6 mpg (6 / 10).
  const bosUsual = scaled([
    { athlete: 1, min: 0.6 },
    { athlete: 2, min: 40 },
    { athlete: 3, min: 40 },
    { athlete: 4, min: 40 },
    { athlete: 5, min: 40 },
    { athlete: 6, min: 40 },
  ]);
  const usual: ShownLineups = { opening: { BOS: bosUsual, NY: [] }, after: new Map([[lastDay, { BOS: bosUsual, NY: [] }]]) };
  const away: LongAbsences = new Map([[lastDay, new Map([["BOS", new Map([[1, "2026-12-07"]])]])]]);

  const outlook = returnsOutlook(
    { model, fits, usual, away, context: absenceContext(data, box, archive), minutes: (a) => (a === 1 ? 30 : 40), end: "2027-04-12" },
    lastDay,
  );
  const step = outlook.BOS.find((s) => s.day === "2026-12-07");
  assert.ok(step, "expected a return step on 2026-12-07");
  // Expected share of star when restored at 30 min alongside the remaining ~239.28 min in bosUsual.
  const restMin = bosUsual.filter((s) => s.athlete !== 1).reduce((s, p) => s + p.share * 48, 0);
  const expectedRating = START + fit.v.get(1)! * (5 * (30 / (restMin + 30))) * (ELO_PER_SIGMA / PARAMS.sigma);
  assert.ok(Math.abs(step.rating - expectedRating) < 0.05, `got ${step.rating}, expected ${expectedRating}`);
});

test("season-ending long absence stays out when another teammate returns", () => {
  const days = ["2026-11-10"];
  const { fits, model, lastDay } = fixture({
    days,
    boxByDay: { "2026-11-10": { BOS: [boxLine(1, 30), boxLine(2, 30), boxLine(3, 40), boxLine(4, 40), boxLine(5, 40)] } },
    playerValues: { 1: 1.5, 2: 0.5, 3: 0, 4: 0, 5: 0 },
    shown: { BOS: 980, NY: 1000 },
  });
  // Both player 1 (season-ending) and player 2 (returning Dec 1) are still in usual rotation.
  const bosUsual = scaled([
    { athlete: 1, min: 30 },
    { athlete: 2, min: 30 },
    { athlete: 3, min: 40 },
    { athlete: 4, min: 40 },
    { athlete: 5, min: 40 },
  ]);
  const usual: ShownLineups = { opening: { BOS: bosUsual, NY: [] }, after: new Map([[lastDay, { BOS: bosUsual, NY: [] }]]) };
  const away: LongAbsences = new Map([[lastDay, new Map([["BOS", new Map([[1, "2027-07-01"], [2, "2026-12-01"]])]])]]);

  const withSeasonEndingOut = returnsOutlook({ model, fits, usual, away, minutes: () => 30, end: "2027-04-12" }, lastDay);
  // Compare against a lineup where player 1 is actually healthy (should be MUCH higher than when player 1 stays out).
  const healthyAway: LongAbsences = new Map([[lastDay, new Map([["BOS", new Map([[1, "2026-12-01"], [2, "2026-12-01"]])]])]]);
  const withBothBack = returnsOutlook({ model, fits, usual, away: healthyAway, minutes: () => 30, end: "2027-04-12" }, lastDay);

  const stepOut = withSeasonEndingOut.BOS.at(-1)!;
  const stepBoth = withBothBack.BOS.at(-1)!;
  assert.equal(stepOut.day, "2026-12-01");
  assert.ok(stepBoth.rating - stepOut.rating > 40, `season-ending player 1 should stay out: out=${stepOut.rating}, both=${stepBoth.rating}`);
});

test("short/medium injury (<= 21 days) restores on returnDate while healthy DNP-CDs are ignored", () => {
  const days = Array.from({ length: 10 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
  const boxByDay: Record<string, Partial<Record<Abbr, BoxLine[]>>> = {};
  const reports: InjuryArchive["days"] = {};
  for (let i = 0; i < 10; i++) {
    // Player 1 (star) played games 0..3 (35m each), then missed games 4..9 while Out (returnDate Nov 18, <= 21 days).
    // Player 9 (bench warmer) played 0 of 10 games, was ONLY listed Day-To-Day on the last day (healthy DNP-CD for 9 games).
    const bos = [boxLine(2, 40), boxLine(3, 40), boxLine(4, 40), boxLine(5, 40), boxLine(6, 40)];
    if (i < 4) bos.push(boxLine(1, 35));
    boxByDay[days[i]] = { BOS: bos };
    const nextDay = `2026-11-${String(i + 2).padStart(2, "0")}`;
    const injuries = [];
    if (i >= 4) injuries.push({ athlete: 1, team: "BOS", status: "Out", date: `${nextDay}T14:00Z`, returnDate: "2026-11-18" });
    if (i === 9) injuries.push({ athlete: 9, team: "BOS", status: "Day-To-Day", date: `${nextDay}T14:00Z`, returnDate: "2026-11-12" });
    reports[nextDay] = { fetched: `${nextDay}T15:00Z`, injuries };
  }
  const { data, box, archive, fit, fits, model, lastDay } = fixture({
    days,
    boxByDay,
    reports,
    playerValues: { 1: 1.0, 9: 2.0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 },
    shown: { BOS: 1010, NY: 1000 },
  });
  const bosUsual = scaled([
    { athlete: 1, min: 14 }, // 4*35 / 10
    { athlete: 2, min: 40 },
    { athlete: 3, min: 40 },
    { athlete: 4, min: 40 },
    { athlete: 5, min: 40 },
    { athlete: 6, min: 40 },
  ]);
  const usual: ShownLineups = { opening: { BOS: bosUsual, NY: [] }, after: new Map([[lastDay, { BOS: bosUsual, NY: [] }]]) };
  // Neither player triggered longAbsences (> 21 days).
  const away: LongAbsences = new Map([[lastDay, new Map()]]);

  const outlook = returnsOutlook(
    { model, fits, usual, away, context: absenceContext(data, box, archive), minutes: (a) => (a === 1 ? 35 : a === 9 ? 25 : 40), end: "2027-04-12" },
    lastDay,
  );
  // Player 9 (healthy DNP-CD for 9 games, Day-To-Day 1 game) must NOT create a Nov 12 step!
  assert.equal(outlook.BOS.some((s) => s.day === "2026-11-12"), false, "healthy DNP-CD should not be restored");
  // Player 1 (missed 6/10 injured, returning Nov 18) MUST step up to 35 min on Nov 18!
  const step = outlook.BOS.find((s) => s.day === "2026-11-18");
  assert.ok(step, "short/medium injury should restore on returnDate");
  const restMin = bosUsual.filter((s) => s.athlete !== 1).reduce((s, p) => s + p.share * 48, 0);
  const expectedRating = START + fit.v.get(1)! * (5 * (35 / (restMin + 35))) * (ELO_PER_SIGMA / PARAMS.sigma);
  assert.ok(Math.abs(step.rating - expectedRating) < 0.05, `got ${step.rating}, expected ${expectedRating}`);
});

test("recently returned player steps back to healthy rate next day without inflating DNP-CDs", () => {
  const days = Array.from({ length: 10 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
  const boxByDay: Record<string, Partial<Record<Abbr, BoxLine[]>>> = {};
  const reports: InjuryArchive["days"] = {};
  for (let i = 0; i < 10; i++) {
    // Player 1 (returning star): missed games 0..7 while Out, came back and played games 8..9 (30m each). Now off report.
    // Player 8 (end-of-bench): played game 9 (10m), missed game 8 injured, missed games 0..7 as healthy DNP-CD.
    const bos = [boxLine(2, 40), boxLine(3, 40), boxLine(4, 40), boxLine(5, 40), boxLine(6, 40)];
    if (i >= 8) bos.push(boxLine(1, 30));
    if (i === 9) bos.push(boxLine(8, 10));
    boxByDay[days[i]] = { BOS: bos };
    const nextDay = `2026-11-${String(i + 2).padStart(2, "0")}`;
    const injuries = [];
    if (i < 8) injuries.push({ athlete: 1, team: "BOS", status: "Out", date: `${nextDay}T14:00Z`, returnDate: "2026-11-09" });
    if (i === 8) injuries.push({ athlete: 8, team: "BOS", status: "Day-To-Day", date: `${nextDay}T14:00Z`, returnDate: "2026-11-10" });
    reports[nextDay] = { fetched: `${nextDay}T15:00Z`, injuries };
  }
  const { data, box, archive, fit, fits, model, lastDay } = fixture({
    days,
    boxByDay,
    reports,
    playerValues: { 1: 1.0, 8: 0.5, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 },
    shown: { BOS: 1005, NY: 1000 },
  });
  const bosUsual = scaled([
    { athlete: 1, min: 6 }, // 2*30 / 10
    { athlete: 8, min: 1 }, // 1*10 / 10
    { athlete: 2, min: 40 },
    { athlete: 3, min: 40 },
    { athlete: 4, min: 40 },
    { athlete: 5, min: 40 },
    { athlete: 6, min: 40 },
  ]);
  const usual: ShownLineups = { opening: { BOS: bosUsual, NY: [] }, after: new Map([[lastDay, { BOS: bosUsual, NY: [] }]]) };
  const away: LongAbsences = new Map([[lastDay, new Map()]]);

  const outlook = returnsOutlook(
    { model, fits, usual, away, context: absenceContext(data, box, archive), minutes: minutesTable(box, undefined, data), end: "2027-04-12" },
    lastDay,
  );
  const step = outlook.BOS.find((s) => s.day === "2026-11-11");
  assert.ok(step, "recently returned player should step up the next day");
  // Player 1 healthy rate = 60 / (10 - 8) = 30 min; Player 8 healthy rate = 10 / (10 - 1) = 1.11 min (<= cur + 0.5, stays unchanged).
  const p8Min = bosUsual.find((s) => s.athlete === 8)!.share * 48;
  const restMin = bosUsual.filter((s) => s.athlete !== 1).reduce((s, p) => s + p.share * 48, 0);
  const total = restMin + 30;
  const expectedRating = START + (fit.v.get(1)! * (5 * (30 / total)) + fit.v.get(8)! * (5 * (p8Min / total))) * (ELO_PER_SIGMA / PARAMS.sigma);
  assert.ok(Math.abs(step.rating - expectedRating) < 0.05, `got ${step.rating}, expected ${expectedRating}`);
});

test("minutesTable respects day cutoff and falls back to this-season traded team before last season", () => {
  const days = ["2026-11-01", "2026-11-05"];
  const { data, box } = fixture({
    days,
    boxByDay: {
      "2026-11-01": { NY: [boxLine(1, 32)] },
      "2026-11-05": { BOS: [boxLine(1, 20)] },
    },
    playerValues: { 1: 0.5 },
  });
  const lastBox: SeasonBox = { season: "2025-26", games: { old: { NY: [boxLine(1, 14)] } } };
  const mins = minutesTable(box, lastBox, data);
  // On Nov 1 (before he played for BOS), looking up BOS falls back to his this-season NY minutes (32), not last season (14).
  assert.equal(mins(1, "BOS", "2026-11-01"), 32);
  // Before Nov 1 (no this-season games yet), falls back to last season (14).
  assert.equal(mins(1, "BOS", "2026-10-30"), 14);
  // On Nov 5 (after playing for BOS), uses his BOS minutes (20).
  assert.equal(mins(1, "BOS", "2026-11-05"), 20);
});
