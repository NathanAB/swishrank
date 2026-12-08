import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addDays,
  compute,
  ELO_PER_SIGMA,
  fitModel,
  PARAMS,
  playerPart,
  playerParts,
  shownLineups,
  START,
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
const line = (athlete: number, min: number, pts: number): BoxLine => [
  athlete,
  min,
  pts,
  Math.floor(pts / 2),
  pts,
  0,
  0,
  1,
  3,
  2,
  1,
  0,
  1,
  1,
];

// Synthetic 12-day season with a mid-week roster change and a player out for weeks (gap slot).
const teams = { A: team("A"), B: team("B") };
const days = [
  "2026-10-20",
  "2026-10-22",
  "2026-10-24",
  "2026-10-27",
  "2026-10-29",
  "2026-10-31",
];
const games: Game[] = [
  ...days.map((d, i): Game => ({
    id: `g${i}`,
    t: `${d}T23:00Z`,
    home: i % 2 ? "B" : "A",
    away: i % 2 ? "A" : "B",
    hs: 112 - i,
    as: 100 + i,
    final: true,
    neutral: false,
    note: null,
  })),
  {
    id: "next",
    t: "2026-11-02T23:00Z",
    home: "A",
    away: "B",
    hs: null,
    as: null,
    final: false,
    neutral: false,
    note: null,
  },
];
const boxGames: SeasonBox["games"] = Object.fromEntries(
  days.map((d, i) => [
    `g${i}`,
    {
      // Player 1 plays games 0..2 then goes out for weeks; player 6 joins in game 4.
      A: [
        ...(i < 3 ? [line(1, 36, 26)] : []),
        line(2, 34, 18),
        line(3, 32, 14),
        line(4, 30, 10),
        line(5, 28, 8),
        ...(i >= 4 ? [line(6, 20, 12)] : []),
      ],
      B: [
        line(11, 36, 20),
        line(12, 34, 16),
        line(13, 32, 12),
        line(14, 30, 10),
        line(15, 28, 8),
      ],
    },
  ]),
);
const injuries = {
  season: "2026-27",
  days: {
    "2026-10-28": {
      fetched: "2026-10-28T12:00:00.000Z",
      injuries: [
        {
          athlete: 1,
          team: "A",
          status: "Out",
          date: "2026-10-27T18:00Z",
          returnDate: "2026-12-15",
        },
      ],
    },
    "2026-11-01": {
      fetched: "2026-11-01T12:00:00.000Z",
      injuries: [
        {
          athlete: 1,
          team: "A",
          status: "Out",
          date: "2026-10-27T18:00Z",
          returnDate: "2026-12-15",
        },
      ],
    },
  },
};

const data: SeasonData = { season: "2026-27", teams, games };
const inputs = modelInputs([
  {
    data,
    box: { season: "2026-27", games: boxGames },
    preseason: undefined,
    injuries,
  },
]).get("2026-27")!;
const fitDays = fitModel(data, inputs);
const model = compute(data, inputs);
const shown = shownLineups(data, inputs.players?.rotation);
const scale = ELO_PER_SIGMA / PARAMS.sigma;

test("every team's shown rating is 1000, its team part, and what each counted player adds (including long-absent gap slots)", () => {
  const latest = fitDays.at(-1)!.after;
  let gaps = 0;
  for (const a of model.abbrs) {
    const parts = model.players[a];
    gaps += parts.filter((p) => p.out).length;
    const sum =
      START + latest.r[a] * scale + parts.reduce((s, p) => s + p.adds, 0);
    assert.ok(
      Math.abs(sum - model.r[a]) < 1e-9,
      `${a}: ${sum} vs ${model.r[a]}`,
    );
  }
  assert.ok(gaps > 0, "fixture exercises at least one long-absent gap slot");
});

test("a player's week-ago part is what he added 7 days before the latest day, and a newcomer starts at 0", () => {
  const latestDay = fitDays.at(-1)!.day;
  const then = fitDays.findLast((d) => d.day <= addDays(latestDay, -7))!;
  const lineup = shown.after.get(then.day)!.A;
  const added = new Map(
    playerParts(then.after, lineup, scale).map((p) => [p.athlete, p.adds]),
  );
  for (const p of model.players.A) {
    assert.ok(
      Math.abs((added.get(p.athlete) ?? 0) - p.weekAgo) < 1e-9,
      `player ${p.athlete}`,
    );
  }
  const newcomer = model.players.A.find((p) => p.athlete === 6)!;
  assert.equal(
    newcomer.weekAgo,
    0,
    "player who joined within the last week had 0 weekAgo",
  );
});

test("a team's rating without a player equals its team part plus his slot turned into a gap slot, and out players have 0 worth", () => {
  const latestDay = fitDays.at(-1)!.day;
  const fit = fitDays.at(-1)!.after;
  const lineup = shown.after.get(latestDay)!.A;
  for (const p of model.players.A) {
    const without =
      START +
      (fit.r.A +
        playerPart(
          fit,
          lineup.map((s) =>
            Math.abs(s.athlete) === p.athlete
              ? { ...s, athlete: -p.athlete }
              : s,
          ),
        )) *
        scale;
    assert.ok(
      Math.abs(model.r.A - p.worth - without) < 1e-9,
      `player ${p.athlete}`,
    );
    if (p.out) assert.equal(p.worth, 0);
  }
});
