import { test } from "node:test";
import assert from "node:assert/strict";
import { ELO_PER_SIGMA, PARAMS, START, type Abbr, type Fit, type FitDay, type Season, type SeasonData, type ShownLineups } from "./elo.ts";
import type { InjuryArchive } from "./injuries.ts";
import type { LongAbsences } from "./inputs.ts";
import { scaled, type BoxLine, type SeasonBox } from "./players.ts";
import { absenceContext, minutesTable, playoffRatings, returnsOutlook } from "./returns.ts";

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
  // Restored minutes displace the existing rotation instead of shrinking the returning star proportionally:
  // star keeps ~30 / 240 of team minutes (share ~30/48), much closer to full healthy minutes than 30 / (239.3 + 30).
  const fullRating = START + fit.v.get(1)! * (30 / 48) * (ELO_PER_SIGMA / PARAMS.sigma);
  assert.ok(Math.abs(step.rating - fullRating) < 1.0, `got ${step.rating}, expected near ${fullRating}`);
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
  // Player 1 (missed 6/10 injured, returning Nov 18) MUST step up to ~35 min on Nov 18!
  const step = outlook.BOS.find((s) => s.day === "2026-11-18");
  assert.ok(step, "short/medium injury should restore on returnDate");
  const fullRating = START + fit.v.get(1)! * (35 / 48) * (ELO_PER_SIGMA / PARAMS.sigma);
  assert.ok(Math.abs(step.rating - fullRating) < 2.0, `got ${step.rating}, expected near ${fullRating}`);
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
  const fullStar = START + fit.v.get(1)! * (30 / 48) * (ELO_PER_SIGMA / PARAMS.sigma);
  assert.ok(step.rating > fullStar - 2.0 && step.rating < fullStar + 5.0, `got ${step.rating}, expected near ${fullStar}`);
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

test("multi-starter return trims fill-in excess above co-played minutes rather than diluting everyone equally", () => {
  // Games 0..2: healthy starters 1 (v=1.2, 36m), 2 (v=0.8, 34m), 3 (v=0.6, 34m), 4 (v=0.2, 34m), 5 (v=0.0, 34m), bench 6..7 (34m each).
  // Games 3..12 (last 10): stars 2 & 3 out; scrubs 8 (v=-0.8) & 9 (v=-0.8) play 34m each as fill-ins.
  const days = Array.from({ length: 13 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
  const boxByDay: Record<string, Partial<Record<Abbr, BoxLine[]>>> = {};
  for (let i = 0; i < 13; i++) {
    if (i < 3) {
      boxByDay[days[i]] = {
        BOS: [boxLine(1, 36), boxLine(2, 34), boxLine(3, 34), boxLine(4, 34), boxLine(5, 34), boxLine(6, 34), boxLine(7, 34)],
      };
    } else {
      boxByDay[days[i]] = {
        BOS: [boxLine(1, 36), boxLine(4, 34), boxLine(5, 34), boxLine(6, 34), boxLine(7, 34), boxLine(8, 34), boxLine(9, 34)],
      };
    }
  }
  const { data, box, archive, fit, fits, model, lastDay } = fixture({
    days,
    boxByDay,
    playerValues: { 1: 1.2, 2: 0.8, 3: 0.6, 4: 0.2, 5: 0, 6: 0, 7: 0, 8: -0.8, 9: -0.8 },
    shown: { BOS: 990, NY: 1000 },
  });
  const bosUsual = scaled([
    { athlete: 1, min: 36 },
    { athlete: 4, min: 34 },
    { athlete: 5, min: 34 },
    { athlete: 6, min: 34 },
    { athlete: 7, min: 34 },
    { athlete: 8, min: 34 },
    { athlete: 9, min: 34 },
  ]);
  const usual: ShownLineups = { opening: { BOS: bosUsual, NY: [] }, after: new Map([[lastDay, { BOS: bosUsual, NY: [] }]]) };
  const away: LongAbsences = new Map([[lastDay, new Map([["BOS", new Map([[2, "2027-01-05"], [3, "2027-01-05"]])]])]]);

  const withCoPlayed = returnsOutlook(
    { model, fits, usual, away, context: absenceContext(data, box, archive), minutes: () => 34, end: "2027-04-12" },
    lastDay,
  );
  const withoutCoPlayed = returnsOutlook(
    { model, fits, usual, away, minutes: () => 34, end: "2027-04-12" },
    lastDay,
  );
  const scale = ELO_PER_SIGMA / PARAMS.sigma;
  // Naive proportional scaling across all 308 raw minutes would yield much lower rating than displacing fill-ins.
  const naiveLineup = scaled([
    { athlete: 1, min: 36 }, { athlete: 2, min: 34 }, { athlete: 3, min: 34 },
    { athlete: 4, min: 34 }, { athlete: 5, min: 34 }, { athlete: 6, min: 34 },
    { athlete: 7, min: 34 }, { athlete: 8, min: 34 }, { athlete: 9, min: 34 },
  ]);
  const naiveRating = START + naiveLineup.reduce((s, p) => s + p.share * (fit.v.get(p.athlete) ?? 0), 0) * scale;
  const coStep = withCoPlayed.BOS.find((s) => s.day === "2027-01-05")!;
  const noCoStep = withoutCoPlayed.BOS.find((s) => s.day === "2027-01-05")!;
  assert.ok(noCoStep.rating > naiveRating + 15, `non-returning scaling (${noCoStep.rating}) should beat naive dilution (${naiveRating})`);
  assert.ok(coStep.rating > noCoStep.rating + 15, `co-played excess trimming (${coStep.rating}) should beat uniform non-returning scaling (${noCoStep.rating})`);
});

test("0-game preseason-injured veteran uses fallbackValues rather than 0 when returning", () => {
  const days = ["2026-11-10"];
  const { data, box, archive, fits, model, lastDay } = fixture({
    days,
    boxByDay: { "2026-11-10": { BOS: [boxLine(2, 48), boxLine(3, 48), boxLine(4, 48), boxLine(5, 48), boxLine(6, 48)] } },
    // Veteran 99 has 0 appearances this season so is absent from fit.v.
    playerValues: { 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 },
    shown: { BOS: 1000, NY: 1000 },
  });
  const bosUsual = scaled([
    { athlete: 2, min: 48 }, { athlete: 3, min: 48 }, { athlete: 4, min: 48 }, { athlete: 5, min: 48 }, { athlete: 6, min: 48 },
  ]);
  const usual: ShownLineups = { opening: { BOS: bosUsual, NY: [] }, after: new Map([[lastDay, { BOS: bosUsual, NY: [] }]]) };
  const away: LongAbsences = new Map([[lastDay, new Map([["BOS", new Map([[99, "2027-01-02"]])]])]]);

  const withoutFallback = returnsOutlook(
    { model, fits, usual, away, context: absenceContext(data, box, archive), minutes: (a) => (a === 99 ? 32 : 48), end: "2027-04-12" },
    lastDay,
  );
  const withFallback = returnsOutlook(
    {
      model, fits, usual, away,
      context: absenceContext(data, box, archive),
      minutes: (a) => (a === 99 ? 32 : 48),
      fallbackValues: new Map([[99, 0.6]]),
      end: "2027-04-12",
    },
    lastDay,
  );
  const noFb = withoutFallback.BOS.find((s) => s.day === "2027-01-02")!;
  const fb = withFallback.BOS.find((s) => s.day === "2027-01-02")!;
  const expected = START + 0.6 * (32 / 48) * (ELO_PER_SIGMA / PARAMS.sigma);
  assert.equal(Math.round(noFb.rating), 1000);
  assert.ok(Math.abs(fb.rating - expected) < 0.05, `got ${fb.rating}, expected ${expected}`);
});

test("step 3 skips a player who came off the injury report and sat as a healthy DNP-CD without playing", () => {
  const days = Array.from({ length: 10 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
  const boxByDay: Record<string, Partial<Record<Abbr, BoxLine[]>>> = {};
  const reports: InjuryArchive["days"] = {};
  for (let i = 0; i < 10; i++) {
    // Player 7 played games 0..2, was Out on games 3..8, then healthy DNP-CD on game 9.
    const bos = [boxLine(2, 48), boxLine(3, 48), boxLine(4, 48), boxLine(5, 48), boxLine(6, 48)];
    if (i < 3) bos.push(boxLine(7, 15));
    boxByDay[days[i]] = { BOS: bos };
    const nextDay = `2026-11-${String(i + 2).padStart(2, "0")}`;
    reports[nextDay] = {
      fetched: `${nextDay}T15:00Z`,
      injuries: i >= 3 && i <= 8 ? [{ athlete: 7, team: "BOS", status: "Out", date: `${nextDay}T14:00Z`, returnDate: "2026-11-10" }] : [],
    };
  }
  const { data, box, archive, fits, model, lastDay } = fixture({
    days,
    boxByDay,
    reports,
    playerValues: { 7: -1.0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 },
    shown: { BOS: 995, NY: 1000 },
  });
  const bosUsual = scaled([
    { athlete: 7, min: 4.5 }, { athlete: 2, min: 48 }, { athlete: 3, min: 48 }, { athlete: 4, min: 48 }, { athlete: 5, min: 48 }, { athlete: 6, min: 48 },
  ]);
  const usual: ShownLineups = { opening: { BOS: bosUsual, NY: [] }, after: new Map([[lastDay, { BOS: bosUsual, NY: [] }]]) };
  const away: LongAbsences = new Map([[lastDay, new Map()]]);

  const outlook = returnsOutlook(
    { model, fits, usual, away, context: absenceContext(data, box, archive), minutes: () => 15, end: "2027-04-12" },
    lastDay,
  );
  assert.equal(outlook.BOS.length, 1, `healthy post-injury DNP-CD should not add a restore step: ${JSON.stringify(outlook.BOS)}`);
});

test("healthyTarget weights games with USUAL_DECAY so recent healthy DNP-CDs are not overwritten by stale early minutes", () => {
  const days = Array.from({ length: 10 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
  const boxByDay: Record<string, Partial<Record<Abbr, BoxLine[]>>> = {};
  const reports: InjuryArchive["days"] = {};
  for (let i = 0; i < 10; i++) {
    // Player 1 played 30m in games 0..5, missed game 6 injured, played 12m in game 7, then sat as healthy DNP-CD in games 8..9.
    const bos = [boxLine(2, 48), boxLine(3, 48), boxLine(4, 48), boxLine(5, 48), boxLine(6, 48)];
    if (i <= 5) bos.push(boxLine(1, 30));
    else if (i === 7) bos.push(boxLine(1, 12));
    boxByDay[days[i]] = { BOS: bos };
    const nextDay = `2026-11-${String(i + 2).padStart(2, "0")}`;
    reports[nextDay] = {
      fetched: `${nextDay}T15:00Z`,
      injuries: i === 6 ? [{ athlete: 1, team: "BOS", status: "Out", date: `${nextDay}T14:00Z`, returnDate: "2026-11-08" }] : [],
    };
  }
  const { data, box, archive, fit, fits, model, lastDay } = fixture({
    days,
    boxByDay,
    reports,
    playerValues: { 1: 1.0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 },
    shown: { BOS: 1015, NY: 1000 },
  });
  // Current EWMA minutes for player 1 across those 10 games is ~13.3m (scaled inside 240m team total).
  const bosUsual = scaled([
    { athlete: 1, min: 13.3 }, { athlete: 2, min: 45 }, { athlete: 3, min: 45 }, { athlete: 4, min: 45 }, { athlete: 5, min: 45 }, { athlete: 6, min: 46.7 },
  ]);
  const usual: ShownLineups = { opening: { BOS: bosUsual, NY: [] }, after: new Map([[lastDay, { BOS: bosUsual, NY: [] }]]) };
  const away: LongAbsences = new Map([[lastDay, new Map()]]);

  const outlook = returnsOutlook(
    { model, fits, usual, away, context: absenceContext(data, box, archive), minutes: () => 27, end: "2027-04-12" },
    lastDay,
  );
  const step = outlook.BOS.find((s) => s.day === "2026-11-11");
  assert.ok(step, "expected a small next-day step removing the single game-6 injury zero");
  const scale = ELO_PER_SIGMA / PARAMS.sigma;
  // Under EWMA 0.85, healthy rate is ~15.1m (removing game 6's ~0.614 weight), whereas flat-10 would jump to 21.3m.
  const flatRating = START + fit.v.get(1)! * (21.3 / 48) * scale;
  const ewmaRating = START + fit.v.get(1)! * (15.1 / 48) * scale;
  assert.ok(Math.abs(step.rating - ewmaRating) < 2.0, `got ${step.rating}, expected near EWMA ${ewmaRating}`);
  assert.ok(step.rating < flatRating - 8.0, `EWMA (${step.rating}) should stay well below stale flat-10 (${flatRating})`);
});

test("playoffRatings ignores late-season rest zeros while excluding season-ending injuries, traded players, and genuine Round-1-missing Out players", () => {
  // 14 regular-season games: 10 pre-rest games (2027-03-15..2027-04-02), then 4 rest games (2027-04-05..2027-04-12, end=2027-04-12).
  // - Star 1 (v=+1.5, 36m): plays all 10 pre-rest games, rests all 4 final games (unlisted) -> MUST be restored for playoffs!
  // - Star 2 (v=+1.5, 36m): plays all 10 pre-rest games, tears ACL in rest window (Out, returnDate 2027-09-01 > end+7) -> MUST be excluded!
  // - Player 3 (v=+1.0, 30m): plays pre-rest games 0..4, traded to NY on 2027-04-05 -> MUST be excluded from BOS!
  // - Star 4 (v=+1.0, 34m): missed pre-rest games injured (longAbsences returning 2027-04-10 <= end) -> MUST be included!
  // - Regulars 5..8 (v=0, 34m): play all 14 games. Scrubs 9..10 (v=-1.0, 36m): play only the 4 rest games -> MUST NOT dilute playoffs!
  const preDays = ["2027-03-15", "2027-03-17", "2027-03-19", "2027-03-21", "2027-03-23", "2027-03-25", "2027-03-27", "2027-03-29", "2027-03-31", "2027-04-02"];
  const restDays = ["2027-04-05", "2027-04-07", "2027-04-10", "2027-04-12"];
  const days = [...preDays, ...restDays];
  const boxByDay: Record<string, Partial<Record<Abbr, BoxLine[]>>> = {};
  for (let i = 0; i < preDays.length; i++) {
    const bos = [boxLine(1, 36), boxLine(2, 36), boxLine(5, 34), boxLine(6, 34), boxLine(7, 34), boxLine(8, 34)];
    if (i < 5) bos.push(boxLine(3, 30));
    boxByDay[preDays[i]] = { BOS: bos, NY: [boxLine(10, 48), boxLine(11, 48), boxLine(12, 48), boxLine(13, 48), boxLine(14, 48)] };
  }
  for (const d of restDays) {
    boxByDay[d] = {
      BOS: [boxLine(5, 34), boxLine(6, 34), boxLine(7, 34), boxLine(8, 34), boxLine(9, 36), boxLine(10, 36)],
      NY: [boxLine(3, 30), boxLine(10, 42), boxLine(11, 42), boxLine(12, 42), boxLine(13, 42), boxLine(14, 42)],
    };
  }
  const reports: InjuryArchive["days"] = {
    "2027-04-13": {
      fetched: "2027-04-13T15:00Z",
      injuries: [
        { athlete: 2, team: "BOS", status: "Out", date: "2027-04-08T14:00Z", returnDate: "2027-09-01" },
        // Rest entry on Game 82 with next-day returnDate must NOT exclude Star 1.
        { athlete: 1, team: "BOS", status: "Out", date: "2027-04-12T14:00Z", returnDate: "2027-04-14" },
      ],
    },
  };
  const { data, box, archive, fit, fits, model, lastDay } = fixture({
    days,
    boxByDay,
    reports,
    playerValues: { 1: 1.5, 2: 1.5, 3: 1.0, 4: 1.0, 5: 0, 6: 0, 7: 0, 8: 0, 9: -1.0, 10: -1.0, 11: 0, 12: 0, 13: 0, 14: 0 },
    shown: { BOS: 960, NY: 1000 },
  });
  const away: LongAbsences = new Map([[lastDay, new Map([["BOS", new Map([[4, "2027-04-10"]])]])]]);
  const ctx = absenceContext(data, box, archive);
  const mins = (a: number) => (a === 4 ? 34 : 34);

  // Mid-season (before end - 8 days) returns undefined so normal projections are untouched.
  assert.equal(playoffRatings({ model, fits, away, context: ctx, minutes: mins, end: "2027-04-12" }, "2027-04-02"), undefined);

  // At regular-season end (2027-04-12): BOS playoff rotation should include Star 1 (36m), Star 4 (34m), and regulars 5..8 (34m each),
  // excluding Star 2 (ACL), Player 3 (traded to NY), and scrubs 9..10 (rest-window only).
  const pr = playoffRatings({ model, fits, away, context: ctx, minutes: mins, end: "2027-04-12" }, lastDay)!;
  assert.ok(pr, "expected playoffRatings inside the final rest window");
  const expectedLineup = scaled([
    { athlete: 1, min: 36 }, { athlete: 4, min: 34 },
    { athlete: 5, min: 34 }, { athlete: 6, min: 34 }, { athlete: 7, min: 34 }, { athlete: 8, min: 34 },
  ]);
  const expectedRating = START + expectedLineup.reduce((s, p) => s + p.share * (fit.v.get(p.athlete) ?? 0), 0) * (ELO_PER_SIGMA / PARAMS.sigma);
  assert.ok(Math.abs(pr.BOS - expectedRating) < 0.05, `BOS playoff rating=${pr.BOS}, expected=${expectedRating}`);
  assert.ok(pr.BOS > 1050, `rested star + returning star should overcome rest-window dip: ${pr.BOS}`);

  // Once a team plays 4 postseason games, playoffRatings hands back its live outlook rating instead of regular-season history.
  const playoffDays = ["2027-04-18", "2027-04-20", "2027-04-22", "2027-04-24"];
  const withPlayoffs: SeasonData = {
    ...data,
    games: [
      ...data.games,
      ...playoffDays.map((d, i) => ({
        id: `p${i}`, t: `${d}T23:00Z`, home: "BOS", away: "NY", hs: 100, as: 95, final: true as const, neutral: false, note: `East 1st Round - Game ${i + 1}`,
      })),
    ],
  };
  const poBox: SeasonBox = {
    ...box,
    games: {
      ...box.games,
      ...Object.fromEntries(playoffDays.map((_, i) => [`p${i}`, { BOS: [boxLine(5, 48), boxLine(6, 48), boxLine(7, 48), boxLine(8, 48), boxLine(9, 48)] }])),
    },
  };
  const poFits: FitDay[] = [...fits, ...playoffDays.map((day) => ({ day, games: [], before: fit, after: fit }))];
  const poCtx = absenceContext(withPlayoffs, poBox, archive);
  const poPr = playoffRatings(
    { model, fits: poFits, away, context: poCtx, minutes: mins, end: "2027-04-12" },
    "2027-04-24",
    { BOS: [{ day: "2027-04-24", rating: 987 }], NY: [{ day: "2027-04-24", rating: 1000 }] },
  )!;
  assert.equal(poPr.BOS, 987, "after 4 playoff games, playoffRatings defers to the live playoff outlook");
});

test("traded star who plays >= 2 games then gets injured is not diluted by pre-trade games, while non-traded DNP-CDs stay diluted", () => {
  // 25 games (Jan 1..Jan 25):
  // - Star 1 (v=+1.2): plays 36m for NY in games 0..19, traded to BOS, plays 36m for BOS in games 20..21, Out in games 22..24 (returning Jan 31).
  // - Non-traded bench player 9 (v=+1.0): sat as healthy DNP-CD on BOS in games 0..19, played 24m in games 20..21, Out in games 22..24 (returning Feb 2).
  const days = Array.from({ length: 25 }, (_, i) => `2027-01-${String(i + 1).padStart(2, "0")}`);
  const boxByDay: Record<string, Partial<Record<Abbr, BoxLine[]>>> = {};
  const reports: InjuryArchive["days"] = {};
  for (let i = 0; i < 25; i++) {
    const bos = [boxLine(2, 40), boxLine(3, 40), boxLine(4, 40), boxLine(5, 40), boxLine(6, 40)];
    const ny = [boxLine(10, 40), boxLine(11, 40), boxLine(12, 40), boxLine(13, 40), boxLine(14, 40)];
    if (i < 20) ny.push(boxLine(1, 36));
    if (i === 20 || i === 21) {
      bos.push(boxLine(1, 36));
      bos.push(boxLine(9, 24));
    }
    boxByDay[days[i]] = { BOS: bos, NY: ny };
    const nextDay = `2027-01-${String(i + 2).padStart(2, "0")}`;
    const injuries = [];
    if (i >= 22) {
      injuries.push({ athlete: 1, team: "BOS", status: "Out", date: `${nextDay}T14:00Z`, returnDate: "2027-01-31" });
      injuries.push({ athlete: 9, team: "BOS", status: "Out", date: `${nextDay}T14:00Z`, returnDate: "2027-02-02" });
    }
    reports[nextDay] = { fetched: `${nextDay}T15:00Z`, injuries };
  }
  const { data, box, archive, fit, fits, model, lastDay } = fixture({
    days,
    boxByDay,
    reports,
    playerValues: { 1: 1.2, 9: 1.0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 10: 0, 11: 0, 12: 0, 13: 0, 14: 0 },
    shown: { BOS: 1010, NY: 1000 },
  });
  // Current usual rotation reflects BOS's last 10 games (star 1 and player 9 played only 2 of the last 5, ~7m and ~5m).
  const bosUsual = scaled([
    { athlete: 1, min: 7 }, { athlete: 9, min: 5 },
    { athlete: 2, min: 45 }, { athlete: 3, min: 45 }, { athlete: 4, min: 45 }, { athlete: 5, min: 45 }, { athlete: 6, min: 48 },
  ]);
  const usual: ShownLineups = { opening: { BOS: bosUsual, NY: [] }, after: new Map([[lastDay, { BOS: bosUsual, NY: [] }]]) };
  const away: LongAbsences = new Map([[lastDay, new Map()]]);

  const outlook = returnsOutlook(
    { model, fits, usual, away, context: absenceContext(data, box, archive), minutes: minutesTable(box, undefined, data), end: "2027-04-12" },
    lastDay,
  );
  const scale = ELO_PER_SIGMA / PARAMS.sigma;
  const starStep = outlook.BOS.find((s) => s.day === "2027-01-31");
  assert.ok(starStep, "traded star should restore on returnDate");
  // Star 1's healthy rate since arriving on BOS is 36.0m (pre-trade games 0..19 excluded); previously diluted to ~10m!
  const expectedStar = START + (fit.v.get(1)! * (36 / 48) + fit.v.get(9)! * (5 / 48) * ((240 - 36) / 233)) * scale;
  assert.ok(Math.abs(starStep.rating - expectedStar) < 5.0, `traded star rating=${starStep.rating}, expected near ${expectedStar}`);
  assert.ok(starStep.rating > START + fit.v.get(1)! * (30 / 48) * scale, `traded star must not be diluted by pre-trade games: ${starStep.rating}`);

  // Non-traded player 9's Feb 2 step must stay diluted by his 20 earlier healthy DNP-CDs (~6.8m, NOT full 24m).
  const benchStep = outlook.BOS.find((s) => s.day === "2027-02-02");
  if (benchStep) {
    const gainFromBench = benchStep.rating - starStep.rating;
    const full24Gain = fit.v.get(9)! * ((24 - 5) / 48) * scale;
    assert.ok(gainFromBench < full24Gain * 0.35, `non-traded DNP-CD gain (${gainFromBench}) must stay heavily diluted vs full 24m (${full24Gain})`);
  }

  // Step 3 (recently returned traded star): played games 20..21, injured games 22..23, returned and played 36m in game 24.
  const boxBack = { ...boxByDay, [days[24]]: { BOS: [...boxByDay[days[24]].BOS!, boxLine(1, 36)], NY: boxByDay[days[24]].NY! } };
  const reportsBack = { ...reports, "2027-01-26": { fetched: "2027-01-26T15:00Z", injuries: [] } };
  const f2 = fixture({
    days,
    boxByDay: boxBack,
    reports: reportsBack,
    playerValues: { 1: 1.2, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 10: 0, 11: 0, 12: 0, 13: 0, 14: 0 },
    shown: { BOS: 1020, NY: 1000 },
  });
  const bosBackUsual = scaled([
    { athlete: 1, min: 14 }, { athlete: 2, min: 45 }, { athlete: 3, min: 45 }, { athlete: 4, min: 45 }, { athlete: 5, min: 45 }, { athlete: 6, min: 46 },
  ]);
  const outlookBack = returnsOutlook(
    {
      model: f2.model,
      fits: f2.fits,
      usual: { opening: { BOS: bosBackUsual, NY: [] }, after: new Map([[lastDay, { BOS: bosBackUsual, NY: [] }]]) },
      away: new Map([[lastDay, new Map()]]),
      context: absenceContext(f2.data, f2.box, f2.archive),
      minutes: minutesTable(f2.box, undefined, f2.data),
      end: "2027-04-12",
    },
    lastDay,
  );
  const nextStep = outlookBack.BOS.find((s) => s.day === "2027-01-26");
  assert.ok(nextStep, "recently returned traded star should step back up next day");
  const full36 = START + f2.fit.v.get(1)! * (36 / 48) * scale;
  assert.ok(Math.abs(nextStep.rating - full36) < 2.0, `step-3 traded star=${nextStep.rating}, expected near ${full36}`);
});

test("playoffRatings uses outCutoff (end + 7) consistently for longMap players returning before Round 1", () => {
  const preDays = ["2027-03-15", "2027-03-17", "2027-03-19", "2027-03-21", "2027-03-23", "2027-03-25", "2027-03-27", "2027-03-29"];
  const restDays = ["2027-04-06", "2027-04-08", "2027-04-10", "2027-04-12"];
  const days = [...preDays, ...restDays];
  const boxByDay: Record<string, Partial<Record<Abbr, BoxLine[]>>> = {};
  for (const d of days) {
    boxByDay[d] = {
      BOS: [boxLine(5, 48), boxLine(6, 48), boxLine(7, 48), boxLine(8, 48), boxLine(9, 48)],
      NY: [boxLine(10, 48), boxLine(11, 48), boxLine(12, 48), boxLine(13, 48), boxLine(14, 48)],
    };
  }
  const reports: InjuryArchive["days"] = {
    "2027-04-13": {
      fetched: "2027-04-13T15:00Z",
      injuries: [
        // Long-absent star 1 returns 2027-04-16: AFTER regular-season end (2027-04-12), BEFORE Round 1 outCutoff (2027-04-19).
        { athlete: 1, team: "BOS", status: "Out", date: "2027-04-12T14:00Z", returnDate: "2027-04-16" },
        // Long-absent star 2 returns 2027-04-25: AFTER outCutoff (2027-04-19) -> must stay excluded.
        { athlete: 2, team: "BOS", status: "Out", date: "2027-04-12T14:00Z", returnDate: "2027-04-25" },
      ],
    },
  };
  const { data, box, archive, fit, fits, model, lastDay } = fixture({
    days,
    boxByDay,
    reports,
    playerValues: { 1: 1.5, 2: 1.5, 5: 0, 6: 0, 7: 0, 8: 0, 9: 0, 10: 0, 11: 0, 12: 0, 13: 0, 14: 0 },
    shown: { BOS: 1000, NY: 1000 },
  });
  const away: LongAbsences = new Map([[lastDay, new Map([["BOS", new Map([[1, "2027-04-16"], [2, "2027-04-25"]])]])]]);
  const pr = playoffRatings(
    { model, fits, away, context: absenceContext(data, box, archive), minutes: (a) => (a === 1 || a === 2 ? 36 : 48), end: "2027-04-12" },
    lastDay,
  )!;
  const expectedLineup = scaled([
    { athlete: 1, min: 36 },
    { athlete: 5, min: 48 }, { athlete: 6, min: 48 }, { athlete: 7, min: 48 }, { athlete: 8, min: 48 }, { athlete: 9, min: 48 },
  ]);
  const expectedRating = START + expectedLineup.reduce((s, p) => s + p.share * (fit.v.get(p.athlete) ?? 0), 0) * (ELO_PER_SIGMA / PARAMS.sigma);
  assert.ok(Math.abs(pr.BOS - expectedRating) < 0.05, `long-absent star returning before Round 1 should be included: got ${pr.BOS}, expected ${expectedRating}`);
});
