import { test } from "node:test";
import assert from "node:assert/strict";
import { compute, EARLY, ELO_PER_SIGMA, phi, type Game, type TeamGame } from "./elo.ts";
import { fixture, nextDays } from "./fixtures.ts";

const game = (id: string, t: string, away: string, home: string, more: Partial<Game> = {}): Game => ({
  id, t, home, away, hs: null, as: null, final: false, neutral: false, note: null, ...more,
});

test("the week ahead is the game days among the seven US Eastern days from today, in tip-off order", () => {
  const model = compute({
    season: "2026-27",
    teams: { A: { name: "A A", short: "A", color: "000000", alternateColor: "ffffff" }, B: { name: "B B", short: "B", color: "000000", alternateColor: "ffffff" } },
    games: [
      game("played", "2026-10-24T23:00Z", "A", "B", { hs: 100, as: 90, final: true }),
      game("stale", "2026-10-24T23:30Z", "A", "B"),
      // 11:30 PM Eastern on the 25th, though it is already the 26th in UTC.
      game("late", "2026-10-26T03:30Z", "B", "A"),
      game("early", "2026-10-25T23:00Z", "A", "B"),
      game("last", "2026-10-31T23:00Z", "A", "B"),
      game("beyond", "2026-11-01T23:00Z", "A", "B"),
    ],
  });
  const week = nextDays(model, "2026-10-25", 7);
  assert.deepEqual(
    week.map((d) => [d.day, d.fixtures.map((f) => f.game.id)]),
    [
      ["2026-10-25", ["early", "late"]],
      ["2026-10-31", ["last"]],
    ],
  );
});

test("the favourite is the side at 50% or more, home court counted", () => {
  // Ratings STRONG 1150, EVEN and WEAK 1000, and 100 points of home court.
  const model = { gaps: { 1: 1000 + 100 - 1000, 2: 1000 + 100 - 1150 }, log: { STRONG: [], EVEN: [], WEAK: [] } };
  const fav = (g: Game) => {
    const f = fixture(g, model);
    return f.lines.find((l) => l.side === f.fav)?.abbr;
  };
  // Level teams: home court makes the home side the favourite.
  assert.equal(fav(game("1", "2026-10-25T23:00Z", "WEAK", "EVEN")), "EVEN");
  // 150 points better on the road outweighs 100 of home court.
  assert.equal(fav(game("2", "2026-10-25T23:00Z", "STRONG", "EVEN")), "STRONG");
});

test("a game between teams with few games behind them gets a chance nearer even, which settles once both have five", () => {
  const g = game("1", "2026-10-25T23:00Z", "B", "A");
  const chance = (games: number) => {
    const log = { A: Array(games).fill(null), B: Array(games + 1).fill(null) };
    return fixture(g, { gaps: { 1: 100 }, log }).lines[1].chance;
  };
  assert.ok(chance(4) < chance(5) - 0.01, `${chance(4)} vs ${chance(5)}`);
  assert.equal(chance(5), chance(40));
});

test("a side on the second night of a back-to-back is given less of a chance", () => {
  // A and B meet on the 24th; C then hosts A on the 25th, A's second night, and again on the 27th, with both rested.
  const model = compute({
    season: "2026-27",
    teams: Object.fromEntries(["A", "B", "C"].map((a) => [a, { name: a, short: a, color: "000000", alternateColor: "ffffff" }])),
    games: [
      game("played", "2026-10-24T23:00Z", "A", "B", { hs: 101, as: 100, final: true, neutral: true }),
      game("tired", "2026-10-25T23:00Z", "A", "C"),
      game("rested", "2026-10-27T23:00Z", "A", "C"),
    ],
  });
  const [tired, rested] = ["tired", "rested"].map((id) => fixture(model.upcoming.find((g) => g.id === id)!, model).lines[0].chance);
  assert.ok(tired < rested, `A on its second night ${tired}, rested ${rested}`);
});

test("fixture uses widen0 only when both sides have 0 played games and switches to widen on asymmetric 0-vs-1 matchups", () => {
  const prevWiden0 = EARLY.widen0;
  EARLY.widen0 = 0.65;
  try {
    const g = game("1", "2026-10-22T23:00Z", "DEN", "OKC");
    const one = {} as TeamGame;
    const both0 = fixture(g, { gaps: { 1: 150 }, log: { OKC: [], DEN: [] } }).lines[1].chance;
    const asym = fixture(g, { gaps: { 1: 150 }, log: { OKC: [one], DEN: [] } }).lines[1].chance;
    const both1 = fixture(g, { gaps: { 1: 150 }, log: { OKC: [one], DEN: [one] } }).lines[1].chance;
    assert.ok(Math.abs(both0 - phi(150 / (ELO_PER_SIGMA * 0.65))) < 1e-12, `both0=${both0}`);
    assert.ok(Math.abs(asym - phi(150 / (ELO_PER_SIGMA * EARLY.widen))) < 1e-12, `asym=${asym}`);
    assert.equal(asym, both1, "asymmetric 1-vs-0 uses the same early widening as 1-vs-1, never widen0");
  } finally {
    if (prevWiden0 === undefined) delete EARLY.widen0;
    else EARLY.widen0 = prevWiden0;
  }
});
