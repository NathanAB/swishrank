import { test } from "node:test";
import assert from "node:assert/strict";
import { ledger, replacement, type Ledger } from "./player-total.ts";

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

test("replacement is the median rating of ranks 301 to 400, or the lowest rating with fewer than 301 rated", () => {
  // Ratings 400 down to 1: ranks 301 to 400 hold 100 down to 1, whose median is 50.5.
  assert.equal(replacement(Array.from({ length: 400 }, (_, i) => 400 - i)), 50.5);
  assert.equal(replacement([10, -3, 7]), -3);
});

test("a 20-minute rate leader falls below a 34-minute starter, each counted over replacement for his last 20 games", () => {
  // Player 1, rated 60, played 40 minutes in his first 5 games and 20 in his last 20; player 2, rated 30, played 34 in
  // all 25; player 3, rated -20 at 30 minutes, is the lowest of the three, so replacement. Over -20: player 1 is
  // 80 × 20 / 48 = 33.33, player 2 is 50 × 34 / 48 = 35.42, player 3 is 0.
  const book = ledger();
  feed(book, 25, (d) => [{ abbr: "A", athlete: 1, minutes: d <= 5 ? 40 : 20 }, { abbr: "A", athlete: 2, minutes: 34 }, { abbr: "A", athlete: 3, minutes: 30 }]);
  assert.deepEqual(totals(book, [[1, 60], [2, 30], [3, -20]]), { 1: 33.33, 2: 35.42, 3: 0 });
});

test("a player whose 5 most recent games are older than his team's last 20 is not ranked; one back from a short absence is", () => {
  // A plays days 1 to 40, so its 20th most recent game is day 21. Player 1 played days 1 to 15: his 5th most recent is
  // day 11. Player 2 missed days 30 to 36: his 5th most recent is day 29. Player 3, rated 0, is replacement.
  const book = ledger();
  feed(book, 40, (d) => [
    ...(d <= 15 ? [{ abbr: "A", athlete: 1, minutes: 40 }] : []),
    ...(d < 30 || d > 36 ? [{ abbr: "A", athlete: 2, minutes: 30 }] : []),
    { abbr: "A", athlete: 3, minutes: 30 },
  ]);
  // Player 2: 40 × 30 / 48 = 25.
  assert.deepEqual(totals(book, [[1, 50], [2, 40], [3, 0]]), { 1: null, 2: 25, 3: 0 });
});

test("a traded player stays ranked: his games are set against his new team's by date", () => {
  // A and B each play days 1 to 30. Player 1 played for A to day 25, then for B from day 27: 4 games for B, his 5th
  // most recent on day 25 against B's 20th most recent on day 11. Player 2, rated 0 for B, is replacement.
  const book = ledger();
  feed(book, 30, (d) => [
    ...(d <= 25 ? [{ abbr: "A", athlete: 1, minutes: 30 }] : d >= 27 ? [{ abbr: "B", athlete: 1, minutes: 30 }] : []),
    { abbr: "A", athlete: 9, minutes: 10 },
    { abbr: "B", athlete: 2, minutes: 30 },
  ]);
  assert.equal(book.team(1), "B");
  // 30 × 30 / 48 = 18.75.
  assert.deepEqual(totals(book, [[1, 30], [2, 0]]), { 1: 18.75, 2: 0 });
});

test("a player is rated from 500 career minutes, and only rated players count toward replacement", () => {
  // Player 3 has 6 × 50 = 300 minutes: unrated, so player 2, at -10, is the lowest rated and replacement.
  const book = ledger();
  feed(book, 6, () => [{ abbr: "A", athlete: 1, minutes: 100 }, { abbr: "A", athlete: 2, minutes: 100 }, { abbr: "A", athlete: 3, minutes: 50 }]);
  assert.equal(book.rated(3), false);
  // Player 1: (20 + 10) × 100 / 48 = 62.5.
  assert.deepEqual(totals(book, [[1, 20], [2, -10], [3, -50]]), { 1: 62.5, 2: 0 });
});

test("a new season resets who is available: everyone before his team's first game, then a quarter of its games so far", () => {
  // Last season, A played days 1 to 40; player 1 played 60 minutes a game and stopped after day 10 (injured), player 2
  // played every game, player 3 (rated 0) is replacement. A new season starts: before A plays, player 1 is ranked
  // again, 40 x 60 / 48 = 50.
  const book = ledger();
  feed(book, 40, (d) => [...(d <= 10 ? [{ abbr: "A", athlete: 1, minutes: 60 }] : []), { abbr: "A", athlete: 2, minutes: 30 }, { abbr: "A", athlete: 3, minutes: 30 }]);
  assert.equal(totals(book, [[1, 40], [2, 20], [3, 0]])[1], null);
  book.season();
  assert.equal(totals(book, [[1, 40], [2, 20], [3, 0]])[1], 50);
  // The season's first 8 games, days 101 to 108: player 1 plays day 101 only. 1 of 8 is short of a quarter (2), and he
  // missed the last 3, so he isn't ranked.
  const play = (d: number, with1: boolean) => book.game(day(d), [...(with1 ? [{ abbr: "A", athlete: 1, minutes: 30 }] : []), { abbr: "A", athlete: 2, minutes: 30 }, { abbr: "A", athlete: 3, minutes: 30 }]);
  for (const d of range(101, 108)) play(d, d === 101);
  assert.equal(totals(book, [[1, 40], [2, 20], [3, 0]])[1], null);
  // Had he also played day 102, 2 of 8 is a quarter: ranked. His last 12 games average (10 x 60 + 2 x 30) / 12 = 55
  // minutes: 40 x 55 / 48 = 45.83.
  const other = ledger();
  feed(other, 40, (d) => [...(d <= 10 ? [{ abbr: "A", athlete: 1, minutes: 60 }] : []), { abbr: "A", athlete: 2, minutes: 30 }, { abbr: "A", athlete: 3, minutes: 30 }]);
  other.season();
  for (const d of range(101, 108)) other.game(day(d), [...(d <= 102 ? [{ abbr: "A", athlete: 1, minutes: 30 }] : []), { abbr: "A", athlete: 2, minutes: 30 }, { abbr: "A", athlete: 3, minutes: 30 }]);
  assert.equal(totals(other, [[1, 40], [2, 20], [3, 0]])[1], 45.83);
});

test("a player back from a long absence is ranked once he plays one of his team's last 3 games", () => {
  // A plays days 1 to 40. Player 1 played days 1 to 18, then day 40 only: 1 of A's last 20 games, but one of its last 3.
  // Player 2 played days 1 to 18 and day 37: 1 of the last 20, none of the last 3. Player 3 (rated 0) is replacement.
  const book = ledger();
  feed(book, 40, (d) => [
    ...(d <= 18 || d === 40 ? [{ abbr: "A", athlete: 1, minutes: 30 }] : []),
    ...(d <= 18 || d === 37 ? [{ abbr: "A", athlete: 2, minutes: 30 }] : []),
    { abbr: "A", athlete: 3, minutes: 30 },
  ]);
  // Player 1: 40 x 30 / 48 = 25.
  assert.deepEqual(totals(book, [[1, 40], [2, 40], [3, 0]]), { 1: 25, 2: null, 3: 0 });
});
