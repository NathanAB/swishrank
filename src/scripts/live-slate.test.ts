import assert from "node:assert/strict";
import { test } from "node:test";
import type { TodayApiPayload } from "../lib/today-payload.ts";
import {
  featuredInjuryCount,
  formatClock,
  gameTileState,
  safePathname,
  shortName,
  shortStatus,
  shouldApplyLivePayload,
  statusTone,
} from "./live-slate.ts";

test("formatClock converts Eastern ISO timestamps into 12-hour ET clock strings", () => {
  assert.equal(formatClock("2026-12-17T13:30"), "1:30 PM ET");
  assert.equal(formatClock("2026-12-17T00:05"), "12:05 AM ET");
  assert.equal(formatClock("2026-12-17T12:00"), "12:00 PM ET");
  assert.equal(formatClock("2026-12-17T09:15"), "9:15 AM ET");
  assert.equal(formatClock("raw-value"), "raw-value");
});

test("statusTone and shortStatus map NBA injury statuses consistently", () => {
  assert.equal(statusTone("Out"), "danger");
  assert.equal(statusTone("Doubtful"), "danger");
  assert.equal(statusTone("Questionable"), "warning");
  assert.equal(statusTone("Probable"), "positive");

  assert.equal(shortStatus("Questionable"), "Q");
  assert.equal(shortStatus("Doubtful"), "D");
  assert.equal(shortStatus("Probable"), "P");
  assert.equal(shortStatus("Out"), "Out");
});

test("shortName preserves generational suffixes and handles single-name players", () => {
  assert.equal(shortName("LeBron James"), "James");
  assert.equal(shortName("Jaren Jackson Jr."), "Jackson Jr.");
  assert.equal(shortName("Gary Trent III"), "Trent III");
  assert.equal(shortName("Nene"), "Nene");
  assert.equal(shortName("  Karl-Anthony Towns  "), "Towns");
});

test("safePathname extracts pathnames from absolute URLs and preserves relative paths", () => {
  assert.equal(safePathname("https://swishrank.com/games/401800123/"), "/games/401800123/");
  assert.equal(safePathname("/games/401800123/"), "/games/401800123/");
  assert.equal(safePathname("not a url"), "not a url");
});

test("featuredInjuryCount caps at 12, floors at min(6, total), and includes all >= 1.5% swings", () => {
  assert.equal(featuredInjuryCount([]), 0);
  assert.equal(featuredInjuryCount([{ winSwingPct: 0.4 }, { winSwingPct: 0.2 }]), 2);
  assert.equal(
    featuredInjuryCount(Array.from({ length: 10 }, () => ({ winSwingPct: 0.5 }))),
    6,
  );
  assert.equal(
    featuredInjuryCount([
      ...Array.from({ length: 9 }, () => ({ winSwingPct: 2.1 })),
      ...Array.from({ length: 5 }, () => ({ winSwingPct: 0.3 })),
    ]),
    9,
  );
  assert.equal(
    featuredInjuryCount(Array.from({ length: 20 }, () => ({ winSwingPct: 3.0 }))),
    12,
  );
});

test("shouldApplyLivePayload validates matching day and strictly newer report timestamp", () => {
  // Morning static build (builtReport === "") receiving today's first afternoon report -> apply!
  assert.equal(
    shouldApplyLivePayload({ day: "2026-12-17", latestInjuryReportET: "2026-12-17T13:30" }, "2026-12-17", ""),
    true,
  );
  // Yesterday's KV payload arriving when morning build has builtReport === "" -> REJECT!
  assert.equal(
    shouldApplyLivePayload({ day: "2026-12-16", latestInjuryReportET: "2026-12-16T22:00" }, "2026-12-17", ""),
    false,
  );
  // Tomorrow's KV payload on today's static page -> REJECT!
  assert.equal(
    shouldApplyLivePayload({ day: "2026-12-18", latestInjuryReportET: "2026-12-18T13:30" }, "2026-12-17", ""),
    false,
  );
  // Offseason / missing day -> REJECT!
  assert.equal(
    shouldApplyLivePayload({ day: null, latestInjuryReportET: "2026-12-17T13:30" }, "2026-12-17", ""),
    false,
  );
  assert.equal(
    shouldApplyLivePayload({ day: "2026-12-17", latestInjuryReportET: "2026-12-17T13:30" }, "", ""),
    false,
  );
  // No report in payload -> REJECT!
  assert.equal(
    shouldApplyLivePayload({ day: "2026-12-17", latestInjuryReportET: null }, "2026-12-17", ""),
    false,
  );
  // Same or older report -> REJECT!
  assert.equal(
    shouldApplyLivePayload({ day: "2026-12-17", latestInjuryReportET: "2026-12-17T13:30" }, "2026-12-17", "2026-12-17T13:30"),
    false,
  );
  assert.equal(
    shouldApplyLivePayload({ day: "2026-12-17", latestInjuryReportET: "2026-12-17T13:30" }, "2026-12-17", "2026-12-17T15:30"),
    false,
  );
  // Newer intraday report -> APPLY!
  assert.equal(
    shouldApplyLivePayload({ day: "2026-12-17", latestInjuryReportET: "2026-12-17T15:30" }, "2026-12-17", "2026-12-17T13:30"),
    true,
  );
});

test("gameTileState derives win probability split, favorite side, and key game injuries", () => {
  const game: TodayApiPayload["games"][number] = {
    id: "401800123",
    tipOff: "2026-12-18T00:30Z",
    neutral: false,
    away: { abbr: "BOS", name: "Boston Celtics", rank: 2, rating: 1120.4, winProb: 0.584 },
    home: { abbr: "NY", name: "New York Knicks", rank: 5, rating: 1082.1, winProb: 0.416 },
    expectedEloGap: -62.5,
    lineupsEloEdge: -48.0,
    b2bEloEdge: 0,
    maxStakeSwingPct: 3.1,
    url: "https://swishrank.com/games/401800123/",
  };
  const injuries: TodayApiPayload["injuries"] = [
    {
      id: 1,
      name: "Jalen Brunson",
      team: "NY",
      teamShort: "Knicks",
      opponent: "BOS",
      gameLabel: "Celtics at Knicks",
      status: "Out",
      winSwingPct: 5.4,
      eloSwing: 38,
      teamWinProbIfIn: 0.47,
      teamWinProbIfOut: 0.416,
      link: "/players/jalen-brunson/",
      gameUrl: "https://swishrank.com/games/401800123/",
    },
    {
      id: 2,
      name: "OG Anunoby",
      team: "NY",
      teamShort: "Knicks",
      opponent: "BOS",
      gameLabel: "Celtics at Knicks",
      status: "Questionable",
      winSwingPct: 2.3,
      eloSwing: 16,
      teamWinProbIfIn: 0.43,
      teamWinProbIfOut: 0.407,
      link: null,
      gameUrl: "/games/401800123/",
    },
    {
      id: 3,
      name: "Bench Guard",
      team: "BOS",
      teamShort: "Celtics",
      opponent: "NY",
      gameLabel: "Celtics at Knicks",
      status: "Probable",
      winSwingPct: 0.8,
      eloSwing: 5,
      teamWinProbIfIn: 0.59,
      teamWinProbIfOut: 0.582,
      link: null,
      gameUrl: "https://swishrank.com/games/401800123/",
    },
    {
      id: 4,
      name: "Other Game Star",
      team: "OKC",
      teamShort: "Thunder",
      opponent: "DEN",
      gameLabel: "Nuggets at Thunder",
      status: "Out",
      winSwingPct: 9.1,
      eloSwing: 70,
      teamWinProbIfIn: 0.65,
      teamWinProbIfOut: 0.559,
      link: null,
      gameUrl: "https://swishrank.com/games/401800999/",
    },
  ];

  const state = gameTileState(game, injuries);
  assert.equal(state.awayPct, "58%");
  assert.equal(state.homePct, "42%");
  assert.equal(state.awayFav, true);
  assert.equal(state.homeFav, false);
  assert.equal(
    state.gridTemplateColumns,
    "minmax(max-content, 58.40fr) minmax(max-content, 41.60fr)",
  );
  assert.equal(state.leadInjury?.name, "Jalen Brunson");
  assert.equal(state.extraInjuries, 1);
  assert.equal(state.injurySummary, "Jalen Brunson (NY, Out, −5.4%) · OG Anunoby (NY, Questionable, −2.3%)");

  // Exact 50/50 tie favors home (matching fixtures.ts)
  const even = gameTileState(
    { ...game, away: { ...game.away, winProb: 0.5 }, home: { ...game.home, winProb: 0.5 } },
    [],
  );
  assert.equal(even.homeFav, true);
  assert.equal(even.awayFav, false);
  assert.equal(even.leadInjury, null);
  assert.equal(even.extraInjuries, 0);
  assert.equal(even.injurySummary, "");
});
