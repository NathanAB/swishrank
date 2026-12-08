import { test } from "node:test";
import assert from "node:assert/strict";
import {
  compute,
  played,
  winProb,
  type ModelInputs,
  type SeasonData,
} from "./elo.ts";
import {
  matchupPreview,
  recomputeMatchup,
  reportClock,
  type MatchupSim,
} from "./matchup.ts";
import type { NbaArchive } from "./nba-report.ts";
import type { BoxLine, SeasonBox } from "./players.ts";
import { rosterAvailability } from "./roster-lineups.ts";
import { SITE } from "./site.ts";
import { availability } from "./v4.ts";

test("recomputeMatchup moves win probability monotonically when toggling a positive star in or out", () => {
  const sim: MatchupSim = {
    ratingsGap: 0,
    homeEdge: 40,
    b2bEdge: 0,
    baseGap: 40,
    fillScale: -40,
    earlyWiden: 1,
    away: {
      abbr: "BOS",
      short: "Celtics",
      covered: true,
      shownPart: 60,
      players: [
        {
          id: 1,
          name: "Star",
          status: "Questionable",
          missed: 0,
          usual: 36,
          plays: 0.5,
          minMult: 1,
          expected: 30,
          value: 90,
          regular: true,
        },
        {
          id: 2,
          name: "Starter",
          status: "unlisted",
          missed: 0,
          usual: 32,
          plays: 0.95,
          minMult: 1,
          expected: 50,
          value: 20,
          regular: true,
        },
        {
          id: 3,
          name: "Bench",
          status: "unlisted",
          missed: 0,
          usual: 20,
          plays: 0.9,
          minMult: 1,
          expected: 40,
          value: -10,
          regular: true,
        },
      ],
    },
    home: {
      abbr: "NY",
      short: "Knicks",
      covered: true,
      shownPart: 40,
      players: [
        {
          id: 4,
          name: "Home Star",
          status: "unlisted",
          missed: 0,
          usual: 36,
          plays: 0.95,
          minMult: 1,
          expected: 120,
          value: 60,
          regular: true,
        },
        {
          id: 5,
          name: "Home Bench",
          status: "unlisted",
          missed: 0,
          usual: 24,
          plays: 0.95,
          minMult: 1,
          expected: 120,
          value: 0,
          regular: true,
        },
      ],
    },
  };
  const base = recomputeMatchup(sim);
  const starIn = recomputeMatchup(sim, { 1: "in" });
  const starOut = recomputeMatchup(sim, { 1: "out" });
  assert.ok(
    starIn.pAway > base.pAway,
    "forcing an away star in lifts away win chance",
  );
  assert.ok(
    starOut.pAway < base.pAway,
    "forcing an away star out lowers away win chance",
  );
  assert.ok(Math.abs(base.pHome + base.pAway - 1) < 1e-12);
  assert.equal(reportClock("2026-12-02T17:30"), "5:30 PM ET");
  assert.equal(reportClock("2026-12-02T11:00"), "11:00 AM ET");
});

test("matchupPreview reproduces compute()'s pre-game gap and win probability from rosterAvailability", () => {
  const teams = {
    BOS: {
      name: "Boston Celtics",
      short: "Celtics",
      color: "008348",
      alternateColor: "ffffff",
    },
    NY: {
      name: "New York Knicks",
      short: "Knicks",
      color: "f58426",
      alternateColor: "006bb6",
    },
  };
  const line = (id: number, min: number, pts: number): BoxLine => [
    id,
    min,
    pts,
    5,
    10,
    2,
    2,
    1,
    4,
    3,
    1,
    1,
    1,
    2,
  ];
  const s1: SeasonData = {
    season: "2025-26",
    teams,
    games: [
      {
        id: "g0",
        t: "2025-11-01T23:00:00Z",
        home: "NY",
        away: "BOS",
        hs: 110,
        as: 105,
        final: true,
        neutral: false,
        note: null,
      },
    ],
  };
  const b1: SeasonBox = {
    season: "2025-26",
    games: {
      g0: {
        BOS: [line(1, 36, 28), line(2, 32, 14)],
        NY: [line(3, 36, 25), line(4, 32, 12)],
      },
    },
  };
  const s2: SeasonData = {
    season: "2026-27",
    teams,
    games: [
      {
        id: "g1",
        t: "2026-11-01T23:00:00Z",
        home: "NY",
        away: "BOS",
        hs: 108,
        as: 112,
        final: true,
        neutral: false,
        note: null,
      },
      {
        id: "g2",
        t: "2026-11-03T23:00:00Z",
        home: "BOS",
        away: "NY",
        hs: null,
        as: null,
        final: false,
        neutral: false,
        note: null,
      },
    ],
  };
  const b2: SeasonBox = {
    season: "2026-27",
    games: {
      g1: {
        BOS: [line(1, 36, 30), line(2, 32, 16)],
        NY: [line(3, 36, 22), line(4, 32, 10)],
      },
    },
  };
  const archives = new Map<string, NbaArchive>([
    [
      "2025-26",
      {
        season: "2025-26",
        games: { g0: { published: "2025-11-01T17:30", home: {}, away: {} } },
      },
    ],
    [
      "2026-27",
      {
        season: "2026-27",
        games: {
          g2: {
            published: "2026-11-03T17:30",
            home: { 1: "Questionable" },
            away: {},
          },
        },
      },
    ],
  ]);
  const v4 = availability(
    [
      { data: s1, box: b1 },
      { data: s2, box: b2 },
    ],
    archives,
    () => new Map(),
  );
  const roster = rosterAvailability(
    [
      { data: s1, box: b1 },
      { data: s2, box: b2 },
    ],
    archives,
    SITE.roster!,
    v4,
  ).get("2026-27")!;
  const ratings = {
    athletes: [1, 2, 3, 4],
    start: new Float64Array([1.5, 0.2, 1.1, -0.3]),
    after: new Map([["2026-11-01", new Float64Array([1.6, 0.2, 1.0, -0.3])]]),
  };
  const inputs: ModelInputs = {
    players: {
      box: b2,
      ratings,
      lineups: roster.lineups,
      rotation: new Map([
        [
          "2026-11-01",
          {
            BOS: [
              { athlete: 1, share: 2.6 },
              { athlete: 2, share: 2.4 },
            ],
            NY: [
              { athlete: 3, share: 2.6 },
              { athlete: 4, share: 2.4 },
            ],
          },
        ],
      ]),
      prospects: roster.prospects,
    },
    extra: roster.extra,
  };
  const model = compute(s2, inputs);
  const game = s2.games[1];
  const preview = matchupPreview(
    model,
    inputs,
    archives.get("2026-27")!.games.g2,
    game,
    { nameOf: (id) => `P${id}`, linkOf: () => undefined },
  );
  assert.ok(preview);
  const factorSum = preview.result.factors.reduce((s, f) => s + f.value, 0);
  assert.ok(Math.abs(factorSum - preview.result.totalGap) < 1e-6);
  assert.ok(Math.abs(preview.result.totalGap - model.gaps[game.id]) < 0.6);
  assert.ok(
    Math.abs(
      preview.result.pHome -
        winProb(model.gaps[game.id], played(model.log, game)),
    ) < 0.002,
  );
});
