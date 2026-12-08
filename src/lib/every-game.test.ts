import { test } from "node:test";
import assert from "node:assert/strict";
import {
  compute,
  dayKey,
  shownLineups,
  type Game,
  type SeasonData,
} from "./elo.ts";
import { modelInputs } from "./inputs.ts";
import type { BoxLine, SeasonBox } from "./players.ts";

const team = (name: string) => ({
  name,
  short: name,
  color: "000000",
  alternateColor: "ffffff",
});
const line = (athlete: number, min: number): BoxLine => [
  athlete,
  min,
  10,
  4,
  8,
  2,
  2,
  1,
  3,
  2,
  1,
  0,
  1,
  1,
];

test("a team counts no players while none of its last 10 games has a box score", () => {
  const teams = { A: team("A"), B: team("B") };
  const games: Game[] = Array.from({ length: 12 }, (_, i) => ({
    id: `g${i}`,
    t: `2026-10-${String(10 + i).padStart(2, "0")}T23:00Z`,
    home: "A",
    away: "B",
    hs: 105,
    as: 100,
    final: true,
    neutral: false,
    note: null,
  }));
  // Only game 0 has a box score; by game 10 (index 10), none of A's last 10 games (g1..g10) has one.
  const box: SeasonBox = {
    season: "2026-27",
    games: { g0: { A: [line(1, 240)], B: [line(2, 240)] } },
  };
  const data: SeasonData = { season: "2026-27", teams, games };
  const inputs = modelInputs([{ data, box, preseason: undefined }]).get(
    "2026-27",
  )!;
  const shown = shownLineups(data, inputs.players!.rotation);
  assert.ok(
    shown.after.get("2026-10-10")!.A.length > 0,
    "counts players when box score is in window",
  );
  assert.deepEqual(
    shown.after.get("2026-10-20")!.A,
    [],
    "drops players once 10 straight games lack box scores",
  );
});

test("a traded player never counts for two teams on the same day", () => {
  const teams = { A: team("A"), B: team("B"), C: team("C"), D: team("D") };
  const games: Game[] = [
    {
      id: "g1",
      t: "2026-10-20T23:00Z",
      home: "A",
      away: "C",
      hs: 110,
      as: 100,
      final: true,
      neutral: false,
      note: null,
    },
    {
      id: "g1b",
      t: "2026-10-20T23:30Z",
      home: "B",
      away: "D",
      hs: 102,
      as: 99,
      final: true,
      neutral: false,
      note: null,
    },
    {
      id: "g2",
      t: "2026-10-22T23:00Z",
      home: "B",
      away: "C",
      hs: 108,
      as: 100,
      final: true,
      neutral: false,
      note: null,
    },
  ];
  // Player 7 plays for A on Oct 20 (while B opens without him), then is traded and plays for B on Oct 22.
  const box: SeasonBox = {
    season: "2026-27",
    games: {
      g1: { A: [line(7, 40), line(1, 200)], C: [line(3, 240)] },
      g1b: { B: [line(2, 240)], D: [line(4, 240)] },
      g2: { B: [line(7, 40), line(2, 200)], C: [line(3, 240)] },
    },
  };
  const data: SeasonData = { season: "2026-27", teams, games };
  const inputs = modelInputs([{ data, box, preseason: undefined }]).get(
    "2026-27",
  )!;
  const shown = shownLineups(data, inputs.players!.rotation);
  for (const [day, lineups] of [
    ["opening", shown.opening] as const,
    ...shown.after,
  ]) {
    const seen = new Map<number, string>();
    for (const [abbr, lineup] of Object.entries(lineups)) {
      for (const { athlete } of lineup) {
        assert.ok(
          !seen.has(athlete),
          `${day}: athlete ${athlete} counted for both ${seen.get(athlete)} and ${abbr}`,
        );
        seen.set(athlete, abbr);
      }
    }
  }
});

test("after a team's last game of the season, its rating holds flat while other teams keep playing", () => {
  const teams = { A: team("A"), B: team("B"), C: team("C") };
  const games: Game[] = [
    {
      id: "g1",
      t: "2026-10-20T23:00Z",
      home: "A",
      away: "B",
      hs: 115,
      as: 100,
      final: true,
      neutral: false,
      note: null,
    },
    {
      id: "g2",
      t: "2026-10-22T23:00Z",
      home: "B",
      away: "C",
      hs: 120,
      as: 95,
      final: true,
      neutral: false,
      note: null,
    },
    {
      id: "g3",
      t: "2026-10-24T23:00Z",
      home: "C",
      away: "B",
      hs: 118,
      as: 90,
      final: true,
      neutral: false,
      note: null,
    },
  ];
  const model = compute({ season: "2026-27", teams, games });
  const aLast = dayKey(games[0].t);
  const atEnd = model.series.find((s) => s.day === aLast)!.r.A;
  for (const snap of model.series) {
    if (snap.day >= aLast)
      assert.equal(snap.r.A, atEnd, `A held flat on ${snap.day}`);
  }
});
