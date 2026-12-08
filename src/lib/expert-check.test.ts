import { test } from "node:test";
import assert from "node:assert/strict";
import {
  awardFlags,
  awardGames,
  listFlags,
  matchNames,
  ranks,
  spearman,
  type Rated,
} from "./expert-check.ts";

const player = (
  i: number,
  rate: number,
  total: number | null = rate,
): Rated => ({ id: i, name: `Player ${i}`, rate, total });
/** 100 players, Player 1 best, each rated one point below the one before. */
const hundred = Array.from({ length: 100 }, (_, i) => player(i + 1, 100 - i));

test("ranking by total orders players by points a game over replacement and leaves out those who aren't available", () => {
  const rows = [
    player(1, 60, 33.3),
    player(2, 30, 35.4),
    player(3, 100, null),
    player(4, -40, 0),
  ];
  assert.deepEqual(
    [...ranks(rows, "total")],
    [
      [2, 1],
      [1, 2],
      [4, 3],
    ],
  );
  assert.deepEqual(
    [...ranks(rows, "rate")],
    [
      [3, 1],
      [1, 2],
      [2, 3],
      [4, 4],
    ],
  );
});

test("a ranked list flags a player one side has in its top 25 and the other beyond 75", () => {
  // Their list is ours with Player 1 and Player 90 swapped.
  const list = hundred.map((r) => r.name);
  [list[0], list[89]] = [list[89], list[0]];
  const flags = listFlags(list, hundred, ranks(hundred, "rate"));
  assert.deepEqual(
    flags.map((f) => [f.name, f.ours, f.theirs]),
    [
      ["Player 90", 90, 1],
      ["Player 1", 1, 90],
    ],
  );
});

test("a ranked list flags our top-25 player it leaves out", () => {
  const list = hundred.slice(1).map((r) => r.name);
  const flags = listFlags(list, hundred, ranks(hundred, "rate"));
  assert.deepEqual(
    flags.map((f) => [f.name, f.ours, f.theirs]),
    [["Player 1", 1, null]],
  );
});

test("award votes flag an All-NBA pick beyond our 50, an MVP top 5 beyond our 25, and our top 10 without a vote", () => {
  const votes = {
    allNba: [
      { name: "Player 60", points: 400, team: 1 as const },
      { name: "Player 3", points: 300, team: 2 as const },
      ...[1, 2, 4, 5, 6, 7, 8, 9, 10].map((i) => ({
        name: `Player ${i}`,
        points: 10,
        team: null,
      })),
    ],
    mvp: [
      { name: "Player 60", share: 0.9 },
      { name: "Player 30", share: 0.5 },
      { name: "Player 3", share: 0.2 },
    ],
  };
  const flags = awardFlags(votes, hundred, ranks(hundred, "rate"));
  assert.deepEqual(
    flags.map((f) => [f.name, f.ours]),
    [
      ["Player 60", 60],
      ["Player 60", 60],
      ["Player 30", 30],
    ],
  );
  // Take Player 7's vote away: our 7th has no vote, and is flagged.
  const fewer = {
    ...votes,
    allNba: votes.allNba.filter((v) => v.name !== "Player 7"),
  };
  assert.deepEqual(
    awardFlags(fewer, hundred, ranks(hundred, "rate"))
      .map((f) => f.name)
      .slice(3),
    ["Player 7"],
  );
});

test("names match with accents and suffixes ignored, then by first initial and last name when only one player fits", () => {
  const rows = [
    { id: 1, name: "Nikola Jokic", rate: 0, total: 0 },
    { id: 2, name: "Jimmy Butler III", rate: 0, total: 0 },
    { id: 3, name: "Norman Powell", rate: 0, total: 0 },
    { id: 4, name: "Jalen Williams", rate: 0, total: 0 },
    { id: 5, name: "Jaylin Williams", rate: 0, total: 0 },
  ];
  const { ids, unmatched } = matchNames(
    [
      "Nikola Jokić",
      "Jimmy Butler",
      "Norm Powell",
      "Jalen Williams",
      "J. Williams",
    ],
    rows,
  );
  assert.deepEqual(
    [...ids],
    [
      ["Nikola Jokić", 1],
      ["Jimmy Butler", 2],
      ["Norm Powell", 3],
      ["Jalen Williams", 4],
    ],
  );
  assert.deepEqual(unmatched, ["J. Williams"]);
});

test("Spearman's correlation is 1 for the same order, -1 for the reverse, and 0.8 with one adjacent swap in four", () => {
  assert.equal(
    spearman([
      [1, 1],
      [2, 2],
      [3, 3],
    ]),
    1,
  );
  assert.equal(
    spearman([
      [1, 3],
      [2, 2],
      [3, 1],
    ]),
    -1,
  );
  assert.ok(
    Math.abs(
      spearman([
        [1, 2],
        [2, 1],
        [3, 3],
        [4, 4],
      ]) - 0.8,
    ) < 1e-12,
  );
});

test("from 2023-24 our top 10 without an award vote is flagged only with the 65 games the awards need", () => {
  // Player 1 is our 1st with 40 games and Player 2 our 2nd with 70; neither got a vote.
  const rows = hundred.map((r) => ({ ...r, games: r.id === 1 ? 40 : 70 }));
  const votes = {
    allNba: rows
      .slice(2, 10)
      .map((r) => ({ name: r.name, points: 10, team: null })),
    mvp: [],
  };
  const ours = ranks(rows, "rate");
  assert.deepEqual(
    awardFlags(votes, rows, ours, awardGames("2024-25")).map((f) => f.name),
    ["Player 2"],
  );
  assert.deepEqual(
    awardFlags(votes, rows, ours, awardGames("2022-23")).map((f) => f.name),
    ["Player 1", "Player 2"],
  );
});
