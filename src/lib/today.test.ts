import { test } from "node:test";
import assert from "node:assert/strict";
import { compute, type Game, type SeasonData } from "./elo.ts";
import { buildTodaySlate } from "./today.ts";

const team = (short: string) => ({ name: short, short, color: "112233", alternateColor: "ffffff" });

test("buildTodaySlate selects today's games when present, or the next upcoming day otherwise, and picks highlights", () => {
  const teams = { OKC: team("Thunder"), BOS: team("Celtics"), WSH: team("Wizards"), NY: team("Knicks") };
  const games: Game[] = [
    { id: "f1", t: "2026-10-25T23:00Z", home: "OKC", away: "WSH", hs: 125, as: 95, final: true, neutral: false, note: null },
    { id: "f2", t: "2026-10-26T23:00Z", home: "BOS", away: "NY", hs: 108, as: 105, final: true, neutral: false, note: null },
    // Upcoming on 2026-12-02 Eastern (2026-12-03T00:00Z)
    { id: "u1", t: "2026-12-03T00:00Z", home: "OKC", away: "WSH", hs: null, as: null, final: false, neutral: false, note: null },
    { id: "u2", t: "2026-12-03T01:00Z", home: "BOS", away: "NY", hs: null, as: null, final: false, neutral: false, note: null },
    // Next day (2026-12-03 Eastern)
    { id: "u3", t: "2026-12-04T00:00Z", home: "NY", away: "WSH", hs: null, as: null, final: false, neutral: false, note: null },
  ];
  const data: SeasonData = { season: "2026-27", teams, games };
  const model = compute(data);
  const look = {
    nameOf: (id: number) => `Player ${id}`,
    linkOf: () => undefined,
    teamHref: (a: string) => `/teams/${a.toLowerCase()}/`,
    gameHref: (g: Game) => `/games/${g.id}/`,
    tintOf: () => "#f08c3a",
  };

  const today = buildTodaySlate(model, "2026-12-02", undefined, () => undefined, undefined, undefined, look);
  assert.equal(today.day, "2026-12-02");
  assert.equal(today.isToday, true);
  assert.equal(today.games.length, 2);
  assert.equal(today.highlights.biggestFavorite?.game.id, "u1");
  assert.equal(today.highlights.closestGame?.game.id, "u2");

  // Off-day rolls forward to the next scheduled day
  const earlier = buildTodaySlate(model, "2026-12-01", undefined, () => undefined, undefined, undefined, look);
  assert.equal(earlier.day, "2026-12-02");
  assert.equal(earlier.isToday, false);
  assert.equal(earlier.games.length, 2);

  // After all upcoming games returns empty slate cleanly
  const done = buildTodaySlate(model, "2026-12-10", undefined, () => undefined, undefined, undefined, look);
  assert.equal(done.day, null);
  assert.equal(done.games.length, 0);
});
