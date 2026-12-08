import { test } from "node:test";
import assert from "node:assert/strict";
import { ledger, replacement, type Ledger } from "./player-total.ts";

/** Day `n` of 2026, n = 1 being Jan 1. */
const day = (n: number) =>
  new Date(Date.UTC(2026, 0, n)).toISOString().slice(0, 10);
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, k) => from + k);
/** Feeds `book` days 1 to `days`: each day, one game for each team with a line that day, with its lines. */
const feed = (
  book: Ledger,
  days: number,
  lines: (d: number) => { abbr: string; athlete: number; minutes: number }[],
) => {
  for (const d of range(1, days))
    for (const abbr of new Set(lines(d).map((l) => l.abbr)))
      book.game(
        day(d),
        lines(d).filter((l) => l.abbr === abbr),
      );
};
/** Each player's points a game over replacement, to a hundredth. */
const totals = (book: Ledger, rates: [number, number][]) =>
  Object.fromEntries(
    [...book.totals(new Map(rates))].map(([a, t]) => [
      a,
      t === null ? null : Math.round(t * 100) / 100,
    ]),
  );

test("replacement is the median rating of ranks 301 to 400, or the lowest rating with fewer than 301 rated", () => {
  // Ratings 400 down to 1: ranks 301 to 400 hold 100 down to 1, whose median is 50.5.
  assert.equal(
    replacement(Array.from({ length: 400 }, (_, i) => 400 - i)),
    50.5,
  );
  assert.equal(replacement([10, -3, 7]), -3);
});

test("a 20-minute rate leader falls below a 34-minute starter, each counted over replacement for his last 20 games", () => {
  // Player 1, rated 60, played 40 minutes in his first 5 games and 20 in his last 20; player 2, rated 30, played 34 in
  // all 25; player 3, rated -20 at 30 minutes, is the lowest of the three, so replacement. Over -20: player 1 is
  // 80 × 20 / 48 = 33.33, player 2 is 50 × 34 / 48 = 35.42, player 3 is 0.
  const book = ledger();
  feed(book, 25, (d) => [
    { abbr: "A", athlete: 1, minutes: d <= 5 ? 40 : 20 },
    { abbr: "A", athlete: 2, minutes: 34 },
    { abbr: "A", athlete: 3, minutes: 30 },
  ]);
  assert.deepEqual(
    totals(book, [
      [1, 60],
      [2, 30],
      [3, -20],
    ]),
    { 1: 33.33, 2: 35.42, 3: 0 },
  );
});

test("a player stays ranked while out for 5 to 24 consecutive team games, and drops off at 25", () => {
  // A plays days 1 to 40. Player 1 stops after day 15 (25 missed: dropped). Player 2 stops after day 16 (24 missed:
  // still ranked and marked out). Player 3 stops after day 35 (5 missed: ranked and marked out). Player 4 stops after
  // day 36 (4 missed: ranked and not out). Player 5, rated 0, is replacement.
  const book = ledger();
  feed(book, 40, (d) => [
    ...(d <= 15 ? [{ abbr: "A", athlete: 1, minutes: 40 }] : []),
    ...(d <= 16 ? [{ abbr: "A", athlete: 2, minutes: 36 }] : []),
    ...(d <= 35 ? [{ abbr: "A", athlete: 3, minutes: 30 }] : []),
    ...(d <= 36 ? [{ abbr: "A", athlete: 4, minutes: 30 }] : []),
    { abbr: "A", athlete: 5, minutes: 30 },
  ]);
  // Player 2: 40 × 36 / 48 = 30. Players 3 and 4: 40 × 30 / 48 = 25.
  assert.deepEqual(
    totals(book, [
      [1, 50],
      [2, 40],
      [3, 40],
      [4, 40],
      [5, 0],
    ]),
    { 1: null, 2: 30, 3: 25, 4: 25, 5: 0 },
  );
  assert.deepEqual(
    [book.out(1), book.out(2), book.out(3), book.out(4), book.out(5)],
    [false, true, true, false, false],
  );
});

test("a traded player stays ranked: his games are set against his new team's by date", () => {
  // A and B each play days 1 to 30. Player 1 played for A to day 25, missed 1 day, then played for B from day 27.
  // Player 2, rated 0 for B, is replacement.
  const book = ledger();
  feed(book, 30, (d) => [
    ...(d <= 25
      ? [{ abbr: "A", athlete: 1, minutes: 30 }]
      : d >= 27
        ? [{ abbr: "B", athlete: 1, minutes: 30 }]
        : []),
    { abbr: "A", athlete: 9, minutes: 10 },
    { abbr: "B", athlete: 2, minutes: 30 },
  ]);
  assert.equal(book.team(1), "B");
  assert.equal(book.out(1), false);
  // 30 × 30 / 48 = 18.75.
  assert.deepEqual(
    totals(book, [
      [1, 30],
      [2, 0],
    ]),
    { 1: 18.75, 2: 0 },
  );
});

test("a player is rated from 500 career minutes, and only rated players count toward replacement", () => {
  // Player 3 has 6 × 50 = 300 minutes: unrated, so player 2, at -10, is the lowest rated and replacement.
  const book = ledger();
  feed(book, 6, () => [
    { abbr: "A", athlete: 1, minutes: 100 },
    { abbr: "A", athlete: 2, minutes: 100 },
    { abbr: "A", athlete: 3, minutes: 50 },
  ]);
  assert.equal(book.rated(3), false);
  // Player 1: (20 + 10) × 100 / 48 = 62.5.
  assert.deepEqual(
    totals(book, [
      [1, 20],
      [2, -10],
      [3, -50],
    ]),
    { 1: 62.5, 2: 0 },
  );
});

test("a new season resets missed team games: everyone is ranked and healthy before his team's first game", () => {
  // Last season, A played days 1 to 40; player 1 played 60 minutes a game and stopped after day 10 (30 missed, dropped),
  // player 2 played every game, player 3 (rated 0) is replacement. A new season starts: before A plays, player 1 is
  // ranked and healthy again, 40 x 60 / 48 = 50.
  const book = ledger();
  feed(book, 40, (d) => [
    ...(d <= 10 ? [{ abbr: "A", athlete: 1, minutes: 60 }] : []),
    { abbr: "A", athlete: 2, minutes: 30 },
    { abbr: "A", athlete: 3, minutes: 30 },
  ]);
  assert.equal(
    totals(book, [
      [1, 40],
      [2, 20],
      [3, 0],
    ])[1],
    null,
  );
  book.season();
  assert.equal(
    totals(book, [
      [1, 40],
      [2, 20],
      [3, 0],
    ])[1],
    50,
  );
  assert.equal(book.out(1), false);
  // A plays 5 games without player 1: still ranked, now marked out.
  for (const d of range(101, 105))
    book.game(day(d), [
      { abbr: "A", athlete: 2, minutes: 30 },
      { abbr: "A", athlete: 3, minutes: 30 },
    ]);
  assert.equal(
    totals(book, [
      [1, 40],
      [2, 20],
      [3, 0],
    ])[1],
    50,
  );
  assert.equal(book.out(1), true);
  // Playing day 106 clears the out flag at once, and updates his load: (10 x 60 + 30) / 11 = 57.27 -> 40 x 57.27 / 48 = 47.73.
  book.game(day(106), [
    { abbr: "A", athlete: 1, minutes: 30 },
    { abbr: "A", athlete: 2, minutes: 30 },
    { abbr: "A", athlete: 3, minutes: 30 },
  ]);
  assert.equal(book.out(1), false);
  assert.equal(
    totals(book, [
      [1, 40],
      [2, 20],
      [3, 0],
    ])[1],
    47.73,
  );
});

test("playing a single game clears a long absence immediately", () => {
  // A plays days 1 to 40. Player 1 played days 1 to 10 (missed 29 games), then played day 40: ranked and not out.
  // Player 2 played days 1 to 10 and day 35 (missed 5 games since): ranked and out. Player 3 (rated 0) is replacement.
  const book = ledger();
  feed(book, 40, (d) => [
    ...(d <= 10 || d === 40 ? [{ abbr: "A", athlete: 1, minutes: 50 }] : []),
    ...(d <= 10 || d === 35 ? [{ abbr: "A", athlete: 2, minutes: 50 }] : []),
    { abbr: "A", athlete: 3, minutes: 50 },
  ]);
  // 40 x 50 / 48 = 41.67.
  assert.deepEqual(
    totals(book, [
      [1, 40],
      [2, 40],
      [3, 0],
    ]),
    { 1: 41.67, 2: 41.67, 3: 0 },
  );
  assert.deepEqual([book.out(1), book.out(2)], [false, true]);
});
