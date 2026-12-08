import { test } from "node:test";
import assert from "node:assert/strict";
import type { Result } from "./elo.ts";
import {
  bands,
  biggestUpsets,
  calibrationScale,
  dotRadius,
  isUpsetCall,
  recordView,
  sameGames,
  summary,
  trackRecord,
  vegasCalls,
  type Call,
  type SeasonInput,
} from "./record.ts";

const call = (id: string, p: number, y: 0 | 1): Call => ({
  id,
  season: "2025-26",
  p,
  y,
});

const makeResult = (
  id: string,
  p: number,
  hs: number,
  as: number,
  t = "2026-01-20T00:00Z",
): Result => ({
  game: {
    id,
    t,
    home: "OKC",
    away: "IND",
    hs,
    as,
    final: true,
    neutral: false,
    note: null,
  },
  day: t.slice(0, 10),
  p,
  pre: { h: 1500, a: 1500 },
  post: { h: 1505, a: 1495 },
  shown: { h: 1505, a: 1495 },
});

test("a game falls in the band of its favourite's chance: an even game is the home side's, an edge opens the band above it, and a home underdog's game is the away favourite's", () => {
  const got = bands([
    call("even", 0.5, 0), // the home side is the favourite at 50%, and lost
    call("edge", 0.55, 1),
    call("sixty", 0.6, 1),
    call("underdog", 0.3, 1), // the away side is a 70% favourite, and the home side won
    call("sure", 1, 1),
  ]);
  assert.deepEqual(
    got.map(({ lo, games, won }) => ({ lo, games, won })),
    [
      { lo: 50, games: 1, won: 0 },
      { lo: 55, games: 1, won: 1 },
      { lo: 60, games: 1, won: 1 },
      { lo: 70, games: 1, won: 0 },
      { lo: 95, games: 1, won: 1 },
    ],
  );
});

test("a band counts its games, the favourite's wins and the mean chance it was given, whichever side the favourite was", () => {
  const got = bands([
    call("a", 0.71, 1), // home favourite won
    call("b", 0.29, 0), // away favourite at 71% won
    call("c", 0.74, 0), // home favourite lost
    call("d", 0.52, 1),
  ]);
  assert.equal(got.length, 2);
  assert.deepEqual(
    { lo: got[1].lo, games: got[1].games, won: got[1].won },
    { lo: 70, games: 3, won: 2 },
  );
  assert.ok(Math.abs(got[1].stated - 0.72) < 1e-12, `stated ${got[1].stated}`);
});

test("the summary gives favourite win share, log loss, Brier score and upsets count, and handles empty lists without throwing", () => {
  // a: home favourite won (80%, not upset). b: home underdog won (40%, not upset). c: away underdog at 20% won (upset). d: home at 34.4% won (rounds to 34% < 35%, upset).
  const got = summary([
    call("a", 0.8, 1),
    call("b", 0.4, 1),
    call("c", 0.8, 0),
    call("d", 0.344, 1),
  ]);
  assert.equal(got.games, 4);
  assert.equal(got.favouriteWon, 0.25);
  assert.equal(got.upsets, 2);
  // Brier = ((0.8-1)^2 + (0.4-1)^2 + (0.8-0)^2 + (0.344-1)^2) / 4
  const expectedBrier = (0.04 + 0.36 + 0.64 + 0.656 ** 2) / 4;
  assert.ok(Math.abs(got.brier - expectedBrier) < 1e-12, `brier ${got.brier}`);
  assert.equal(isUpsetCall({ p: 0.346, y: 1 }), false); // rounds to 35%, not an upset
  assert.equal(isUpsetCall({ p: 0.344, y: 1 }), true); // rounds to 34%, an upset

  const empty = summary([]);
  assert.equal(empty.games, 0);
  assert.equal(empty.upsets, 0);
  assert.ok(Number.isNaN(empty.logLoss));
  assert.ok(Number.isNaN(empty.brier));
});

test("the comparison scores the model and Vegas on the games Vegas priced and no others", () => {
  const calls = [call("a", 0.6, 1), call("b", 0.7, 0), call("c", 0.4, 0)];
  const got = sameGames(calls, { a: 0.65, c: 0.7 });
  assert.deepEqual([got.model.games, got.vegas.games], [2, 2]);
  // a: both favourites are home, and home won. c: the model's away favourite won; Vegas had home at 70%, and home lost.
  // b, which the model missed, has no line, so it counts against neither.
  assert.deepEqual([got.model.favouriteWon, got.vegas.favouriteWon], [1, 0.5]);

  const vCalls = vegasCalls(calls, { a: 0.65, c: 0.7 });
  assert.deepEqual(
    vCalls.map((c) => ({ id: c.id, p: c.p, y: c.y })),
    [
      { id: "a", p: 0.65, y: 1 },
      { id: "c", p: 0.7, y: 0 },
    ],
  );
});

test("calibrationScale starts at 50% normally, lowers across both series when needed, and switches to 20-point steps on wide spans", () => {
  const b = (lo: number, won: number, games: number) => ({
    lo,
    won,
    games,
    stated: (lo + 2.5) / 100,
  });
  assert.deepEqual(calibrationScale([]), {
    lo: 50,
    step: 10,
    ticks: [50, 60, 70, 80, 90, 100],
  });
  assert.deepEqual(calibrationScale([b(55, 6, 10)], [b(60, 4, 9)]), {
    lo: 40,
    step: 10,
    ticks: [40, 50, 60, 70, 80, 90, 100],
  });
  assert.deepEqual(calibrationScale([b(70, 1, 3)]), {
    lo: 20,
    step: 20,
    ticks: [20, 40, 60, 80, 100],
  });
  assert.deepEqual(calibrationScale([b(80, 0, 1)]), {
    lo: 0,
    step: 20,
    ticks: [0, 20, 40, 60, 80, 100],
  });
});

test("dotRadius scales monotonically with sqrt of sample count and clamps cleanly", () => {
  assert.equal(dotRadius(0, 100, 3.5, 10), 3.5);
  assert.equal(dotRadius(10, 0, 3.5, 10), 3.5);
  assert.equal(dotRadius(100, 100, 3.5, 10), 10);
  assert.ok(Math.abs(dotRadius(25, 100, 4, 10) - 7) < 1e-12); // sqrt(0.25) = 0.5 -> midpoint
  assert.ok(dotRadius(50, 100) < dotRadius(80, 100));
});

test("biggestUpsets picks the lowest pre-game win chances under UPSET% and breaks ties deterministically", () => {
  const seasons = [
    {
      id: "2025-26",
      model: {
        results: [
          makeResult("not-upset", 0.65, 100, 110), // away won at 35% (not < 35%)
          makeResult("small-upset", 0.72, 100, 105), // away won at 28%
          makeResult("big-home", 0.12, 115, 100, "2026-01-10T00:00Z"), // home won at 12%, margin 15
          makeResult("big-tie-wider", 0.88, 90, 110, "2026-01-05T00:00Z"), // away won at 12%, margin 20
        ],
      },
    },
    {
      id: "2024-25",
      model: {
        results: [
          makeResult("huge", 0.94, 98, 101, "2025-02-01T00:00Z"), // away won at 6%
        ],
      },
    },
  ];
  const got = biggestUpsets(seasons, 3);
  assert.deepEqual(
    got.map((u) => ({ seasonId: u.seasonId, id: u.outcome.result.game.id })),
    [
      { seasonId: "2024-25", id: "huge" },
      { seasonId: "2025-26", id: "big-tie-wider" },
      { seasonId: "2025-26", id: "big-home" },
    ],
  );
});

test("recordView and trackRecord handle a young season with zero games alongside a played season", () => {
  const young: SeasonInput = {
    id: "2026-27",
    label: "2026–27",
    current: true,
    model: { results: [] },
    vegas: {},
  };
  const past: SeasonInput = {
    id: "2025-26",
    label: "2025–26",
    current: false,
    model: {
      results: [
        makeResult("g1", 0.85, 100, 105),
        makeResult("g2", 0.72, 112, 100),
      ],
    },
    vegas: { g1: 0.8, g2: 0.7 },
  };
  const singleEmpty = recordView([young]);
  assert.equal(singleEmpty.all.games, 0);
  assert.deepEqual(singleEmpty.bands, []);
  assert.deepEqual(singleEmpty.vegasBands, []);
  assert.deepEqual(singleEmpty.upsets, []);

  const pooled = trackRecord([young, past]);
  assert.equal(pooled.since, "2025–26");
  assert.equal(pooled.all.games, 2);
  assert.equal(pooled.vegasBands.length, 2);
  assert.equal(pooled.upsets.length, 1);
  assert.equal(pooled.seasons[0].games, 0);
  assert.equal(pooled.seasons[1].same.vegas.games, 2);
});

test("calibration bands align model and Vegas to the same priced games when Vegas lines exist, and keep all model games when none do", () => {
  const partial: SeasonInput = {
    id: "2016-17",
    label: "2016–17",
    current: false,
    model: {
      results: [
        makeResult("priced", 0.72, 110, 100),
        makeResult("unpriced", 0.91, 95, 100),
      ],
    },
    vegas: { priced: 0.68 },
  };
  const view = recordView([partial]);
  assert.equal(view.all.games, 2);
  assert.deepEqual(
    view.bands.map((b) => ({ lo: b.lo, games: b.games })),
    [{ lo: 70, games: 1 }],
  );
  assert.deepEqual(
    view.vegasBands.map((b) => ({ lo: b.lo, games: b.games })),
    [{ lo: 65, games: 1 }],
  );

  const noVegas = recordView([{ ...partial, vegas: {} }]);
  assert.deepEqual(
    noVegas.bands.map((b) => ({ lo: b.lo, games: b.games })),
    [
      { lo: 70, games: 1 },
      { lo: 90, games: 1 },
    ],
  );
  assert.deepEqual(noVegas.vegasBands, []);
});
