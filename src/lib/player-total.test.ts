import { test } from "node:test";
import assert from "node:assert/strict";
import { ledger, REPLACEMENT, type Ledger } from "./player-total.ts";

/** Day `n` of 2026, n = 1 being Jan 1. */
const day = (n: number) => new Date(Date.UTC(2026, 0, n)).toISOString().slice(0, 10);
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, k) => from + k);
/** Feeds `book` days 1 to `days`: each day, one game for each team with a line that day, with its lines. */
const feed = (book: Ledger, days: number, lines: (d: number) => { abbr: string; athlete: number; minutes: number }[]) => {
  for (const d of range(1, days)) for (const abbr of new Set(lines(d).map((l) => l.abbr))) book.game(day(d), lines(d).filter((l) => l.abbr === abbr));
};
/** Each player's points a game over replacement, to a hundredth. */
const totals = (book: Ledger, rates: [number, number][]) =>
  Object.fromEntries([...book.totals(new Map(rates))].map(([a, t]) => [a, t === null ? null : Math.round(t * 100) / 100]));

test("replacement is fixed at -40, so adding or removing other players never shifts a player's total", () => {
  assert.equal(REPLACEMENT, -40);
  const book = ledger();
  feed(book, 20, () => [{ abbr: "A", athlete: 1, minutes: 36 }, { abbr: "A", athlete: 2, minutes: 30 }, { abbr: "A", athlete: 3, minutes: 30 }]);
  // Player 1 at rate 20 with 36 mpg: (20 - (-40)) * 36 / 48 = 45.
  assert.equal(totals(book, [[1, 20]])[1], 45);
  assert.equal(totals(book, [[1, 20], [2, -80], [3, 100]])[1], 45);
});

test("a 20-minute rate leader falls below a 34-minute starter, each counted over replacement for his last 20 games", () => {
  // Player 1, rated 60, played 40 minutes in his first 5 games and 20 in his last 20; player 2, rated 30, played 34 in
  // all 25; player 3, rated -40 at 30 minutes, is right at replacement. Over -40: player 1 is 100 × 20 / 48 = 41.67,
  // player 2 is 70 × 34 / 48 = 49.58, player 3 is 0.
  const book = ledger();
  feed(book, 25, (d) => [{ abbr: "A", athlete: 1, minutes: d <= 5 ? 40 : 20 }, { abbr: "A", athlete: 2, minutes: 34 }, { abbr: "A", athlete: 3, minutes: 30 }]);
  assert.deepEqual(totals(book, [[1, 60], [2, 30], [3, -40]]), { 1: 41.67, 2: 49.58, 3: 0 });
});

test("a player stays ranked while out for 5 to 24 consecutive team games, and drops off at 25", () => {
  // A plays days 1 to 40. Player 1 stops after day 15 (25 missed: dropped). Player 2 stops after day 16 (24 missed:
  // still ranked and marked out). Player 3 stops after day 35 (5 missed: ranked and marked out). Player 4 stops after
  // day 36 (4 missed: ranked and not out). Player 5, rated -40, is at replacement.
  const book = ledger();
  feed(book, 40, (d) => [
    ...(d <= 15 ? [{ abbr: "A", athlete: 1, minutes: 40 }] : []),
    ...(d <= 16 ? [{ abbr: "A", athlete: 2, minutes: 36 }] : []),
    ...(d <= 35 ? [{ abbr: "A", athlete: 3, minutes: 30 }] : []),
    ...(d <= 36 ? [{ abbr: "A", athlete: 4, minutes: 30 }] : []),
    { abbr: "A", athlete: 5, minutes: 30 },
  ]);
  // Player 2: (40 - (-40)) × 36 / 48 = 60. Players 3 and 4: 80 × 30 / 48 = 50.
  assert.deepEqual(totals(book, [[1, 50], [2, 40], [3, 40], [4, 40], [5, -40]]), { 1: null, 2: 60, 3: 50, 4: 50, 5: 0 });
  assert.deepEqual([book.out(1), book.out(2), book.out(3), book.out(4), book.out(5)], [false, true, true, false, false]);
});

test("a traded player stays ranked: his games are set against his new team's by date", () => {
  // A and B each play days 1 to 30. Player 1 played for A to day 25, missed 1 day, then played for B from day 27.
  // Player 2, rated -40 for B, is at replacement.
  const book = ledger();
  feed(book, 30, (d) => [
    ...(d <= 25 ? [{ abbr: "A", athlete: 1, minutes: 30 }] : d >= 27 ? [{ abbr: "B", athlete: 1, minutes: 30 }] : []),
    { abbr: "A", athlete: 9, minutes: 10 },
    { abbr: "B", athlete: 2, minutes: 30 },
  ]);
  assert.equal(book.team(1), "B");
  assert.equal(book.out(1), false);
  // (30 - (-40)) × 30 / 48 = 43.75.
  assert.deepEqual(totals(book, [[1, 30], [2, -40]]), { 1: 43.75, 2: 0 });
});

test("a player is rated from 500 career minutes, and unrated players stay out of totals", () => {
  // Player 3 has 6 × 50 = 300 minutes: unrated.
  const book = ledger();
  feed(book, 6, () => [{ abbr: "A", athlete: 1, minutes: 100 }, { abbr: "A", athlete: 2, minutes: 100 }, { abbr: "A", athlete: 3, minutes: 50 }]);
  assert.equal(book.rated(3), false);
  // Player 1: (20 - (-40)) × 100 / 48 = 125. Player 2: (-10 - (-40)) × 100 / 48 = 62.5.
  assert.deepEqual(totals(book, [[1, 20], [2, -10], [3, -50]]), { 1: 125, 2: 62.5 });
  // Provisional uses fixed REPLACEMENT by default: (-50 - (-40)) × 50 / 48 = -10.42.
  assert.equal(Math.round(book.provisional(3, -50)! * 100) / 100, -10.42);
});

test("a new season resets missed team games: everyone is ranked and healthy before his team's first game", () => {
  // Last season, A played days 1 to 40; player 1 played 60 minutes a game and stopped after day 10 (30 missed, dropped),
  // player 2 played every game, player 3 (rated -40) is at replacement. A new season starts: before A plays, player 1 is
  // ranked and healthy again, (40 - (-40)) x 60 / 48 = 100.
  const book = ledger();
  feed(book, 40, (d) => [...(d <= 10 ? [{ abbr: "A", athlete: 1, minutes: 60 }] : []), { abbr: "A", athlete: 2, minutes: 30 }, { abbr: "A", athlete: 3, minutes: 30 }]);
  assert.equal(totals(book, [[1, 40], [2, 20], [3, -40]])[1], null);
  book.season();
  assert.equal(totals(book, [[1, 40], [2, 20], [3, -40]])[1], 100);
  assert.equal(book.out(1), false);
  // A plays 5 games without player 1: still ranked, now marked out.
  for (const d of range(101, 105)) book.game(day(d), [{ abbr: "A", athlete: 2, minutes: 30 }, { abbr: "A", athlete: 3, minutes: 30 }]);
  assert.equal(totals(book, [[1, 40], [2, 20], [3, -40]])[1], 100);
  assert.equal(book.out(1), true);
  // Playing day 106 clears the out flag at once, and updates his load: (10 x 60 + 30) / 11 = 57.27 -> 80 x 57.27 / 48 = 95.45.
  book.game(day(106), [{ abbr: "A", athlete: 1, minutes: 30 }, { abbr: "A", athlete: 2, minutes: 30 }, { abbr: "A", athlete: 3, minutes: 30 }]);
  assert.equal(book.out(1), false);
  assert.equal(totals(book, [[1, 40], [2, 20], [3, -40]])[1], 95.45);
});

test("playing a single game clears a long absence immediately", () => {
  // A plays days 1 to 40. Player 1 played days 1 to 10 (missed 29 games), then played day 40: ranked and not out.
  // Player 2 played days 1 to 10 and day 35 (missed 5 games since): ranked and out. Player 3 (rated -40) is at replacement.
  const book = ledger();
  feed(book, 40, (d) => [
    ...(d <= 10 || d === 40 ? [{ abbr: "A", athlete: 1, minutes: 50 }] : []),
    ...(d <= 10 || d === 35 ? [{ abbr: "A", athlete: 2, minutes: 50 }] : []),
    { abbr: "A", athlete: 3, minutes: 50 },
  ]);
  // (40 - (-40)) x 50 / 48 = 83.33.
  assert.deepEqual(totals(book, [[1, 40], [2, 40], [3, -40]]), { 1: 83.33, 2: 83.33, 3: 0 });
  assert.deepEqual([book.out(1), book.out(2)], [false, true]);
});
