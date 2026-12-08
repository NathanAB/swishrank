import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildRankingsCard,
  computeRankMoves,
  formatDelta,
  formatPlayoffsPct,
  type RankingTeamRow,
} from "./rankings.ts";

test("computeRankMoves derives exact 7-day rank delta from rating and weekChange", () => {
  const moves = computeRankMoves([
    { abbr: "SA", rank: 1, rating: 1166, weekChange: 3 }, // prev 1163 -> #1 (0)
    { abbr: "DET", rank: 2, rating: 1084, weekChange: 20 }, // prev 1064 -> #3 (+1)
    { abbr: "DEN", rank: 3, rating: 1047, weekChange: -44 }, // prev 1091 -> #2 (-1)
  ]);
  assert.deepEqual(moves, { SA: 0, DET: 1, DEN: -1 });
});

test("formatDelta and formatPlayoffsPct handle edge cases", () => {
  assert.equal(formatDelta(10), "+10");
  assert.equal(formatDelta(-44), "−44");
  assert.equal(formatDelta(0), "0");
  assert.equal(formatPlayoffsPct(99.7), ">99%");
  assert.equal(formatPlayoffsPct(0.2), "<1%");
  assert.equal(formatPlayoffsPct(57.4), "57%");
});

test("buildRankingsCard renders all right-column modes cleanly", () => {
  const teams: RankingTeamRow[] = [
    {
      rank: 1,
      rankMove: 0,
      abbr: "SA",
      short: "Spurs",
      record: "19–5",
      rating: 1166,
      weekChange: 3,
      playoffsPct: 99.7,
      curve: [1150, 1166],
      tint: "#c4ced4",
    },
    {
      rank: 2,
      rankMove: 2,
      abbr: "DET",
      short: "Pistons",
      record: "14–7",
      rating: 1084,
      weekChange: 12,
      playoffsPct: 96.9,
      curve: [1060, 1084],
      tint: "#295dc3",
    },
    {
      rank: 3,
      rankMove: -2,
      abbr: "SAC",
      short: "Kings",
      record: "2–19",
      rating: 740,
      weekChange: -18,
      playoffsPct: 0.0,
      curve: [790, 740],
      tint: "#7a49a5",
    },
  ];

  for (const right of ["delta", "spark", "playoffs"] as const) {
    const out = buildRankingsCard({
      title: "NBA Power Rankings · Dec 5",
      teams,
      right,
    });
    assert.equal(out.width, 960);
    assert.ok(out.height > 200);
    const tree = JSON.stringify(out.tree);
    assert.ok(tree.includes("NBA Power Rankings · Dec 5"));
    assert.ok(tree.includes("Spurs") && tree.includes("1166"));
    assert.ok(tree.includes("Pistons") && tree.includes("Kings"));
  }
  assert.throws(() => buildRankingsCard({ title: "Empty", teams: [] }));
});
