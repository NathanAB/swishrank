import { test } from "node:test";
import assert from "node:assert/strict";
import { compute, type Game } from "./elo.ts";
import { monthRoute, months, recentDays } from "./results.ts";
import { routePath } from "./routes.ts";

const team = {
  name: "Team",
  short: "T",
  color: "000000",
  alternateColor: "ffffff",
};
const game = (id: string, t: string): Game => ({
  id,
  t,
  home: "A",
  away: "B",
  hs: 110,
  as: 100,
  final: true,
  neutral: false,
  note: null,
});

const model = compute({
  season: "2025-26",
  teams: { A: team, B: team },
  games: [
    game("g1", "2025-10-25T23:00Z"),
    game("g2", "2025-11-02T22:00Z"),
    game("g3", "2025-11-02T23:30Z"),
    game("g4", "2025-11-10T23:00Z"),
    game("g5", "2026-06-08T23:00Z"),
    game("g6", "2026-06-10T23:00Z"),
    game("g7", "2026-06-13T23:00Z"),
  ],
});
const all = months(model);

test("results split cleanly into calendar months with every final game on exactly one page", () => {
  assert.deepEqual(
    all.map((m) => m.key),
    ["2025-10", "2025-11", "2026-06"],
  );
  const ids = all.flatMap((m) =>
    m.days.flatMap((d) => d.results.map((r) => r.game.id)),
  );
  assert.equal(ids.length, 7);
  assert.equal(new Set(ids).size, 7);
});

test("a month lists its days newest first and each day's games in tip-off order", () => {
  for (const m of all) {
    const days = m.days.map((d) => d.day);
    assert.deepEqual(days, [...days].sort().reverse(), m.key);
    for (const d of m.days) {
      const tips = d.results.map((r) => r.game.t);
      assert.deepEqual(tips, [...tips].sort(), d.day);
      assert.ok(
        d.results.every((r) => r.day === d.day && d.day.startsWith(m.key)),
        d.day,
      );
    }
  }
});

test("the latest results are the game days in the week that ends on the newest one, newest first", () => {
  assert.deepEqual(
    recentDays(model, 7).map((d) => d.day),
    ["2026-06-13", "2026-06-10", "2026-06-08"],
  );
  assert.deepEqual(
    recentDays(compute({ season: "x", teams: {}, games: [] }), 7),
    [],
  );
});

test("every month links to its own page, the newest month included", () => {
  const past = { id: "2025-26", current: false };
  assert.equal(
    routePath(monthRoute(past, "2026-06")),
    "/2025-26/games/2026-06/",
  );
  assert.equal(
    routePath(monthRoute(past, "2026-03")),
    "/2025-26/games/2026-03/",
  );
});
