import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildGamesCard,
  compactStatus,
  formatTipET,
  type GameCardEntry,
} from "./games.ts";

const sampleGame = (injuries: GameCardEntry["injuries"]): GameCardEntry => ({
  tipLabel: "7:30 PM ET",
  away: {
    abbr: "BOS",
    winPct: 53.7,
    rank: 3,
    record: "14–8",
    paint: { fill: "#1b412a", tint: "#319d60" },
  },
  home: {
    abbr: "DET",
    winPct: 46.3,
    rank: 5,
    record: "14–7",
    paint: { fill: "#263857", tint: "#5b85d3" },
  },
  injuries,
});

test("compactStatus maps NBA injury statuses to concise tags", () => {
  assert.equal(compactStatus("Out"), "Out");
  assert.equal(compactStatus("Questionable"), "Q");
  assert.equal(compactStatus("Doubtful"), "D");
  assert.equal(compactStatus("Probable"), "P");
});

test("formatTipET converts UTC ISO tipoff into Eastern Time", () => {
  assert.equal(formatTipET("2026-12-06T00:30Z"), "7:30 PM ET");
  assert.equal(formatTipET("2026-12-06T03:00Z"), "10:00 PM ET");
});

test("buildGamesCard scales height cleanly across 0-injury and multi-game slates", () => {
  const zeroInj = buildGamesCard({
    title: "NBA Games · Dec 5",
    games: [sampleGame([])],
  });
  const oneInj = buildGamesCard({
    title: "NBA Games · Dec 5",
    games: [
      sampleGame([
        { name: "Cade Cunningham", team: "DET", status: "Out", impactPct: 7.6 },
      ]),
    ],
  });
  const twoGames = buildGamesCard({
    title: "NBA Cup Quarterfinals · Dec 5",
    games: [
      sampleGame([
        { name: "Cade Cunningham", team: "DET", status: "Out", impactPct: 7.6 },
      ]),
      sampleGame([
        { name: "Damian Lillard", team: "POR", status: "Out", impactPct: 6.3 },
        {
          name: "Jrue Holiday",
          team: "POR",
          status: "Questionable",
          impactPct: 4.3,
        },
      ]),
    ],
  });

  assert.equal(zeroInj.width, 960);
  assert.ok(oneInj.height > zeroInj.height);
  assert.ok(twoGames.height > oneInj.height);
  const rendered = JSON.stringify(twoGames.tree);
  assert.match(rendered, /NBA Cup Quarterfinals · Dec 5/);
  assert.match(rendered, /Cade Cunningham/);
  assert.match(rendered, /BOS/);
  assert.throws(() => buildGamesCard({ title: "Empty", games: [] }));
});
