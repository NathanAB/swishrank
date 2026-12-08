import { test } from "node:test";
import assert from "node:assert/strict";
import type { Game, SeasonData } from "./elo.ts";
import { modelInputs } from "./inputs.ts";
import {
  keepEver,
  walkTimeline,
  walkTimelineContinue,
  walkTimelinePrefix,
  type PlayerTimeline,
} from "./player-timeline.ts";
import type { BoxLine } from "./players.ts";

const team = (name: string) => ({
  name,
  short: name,
  color: "000000",
  alternateColor: "ffffff",
});
const game = (id: string, day: string): Game => ({
  id,
  t: `${day}T23:00Z`,
  home: "A",
  away: "B",
  hs: 100,
  as: 90,
  final: true,
  neutral: false,
  note: null,
});
const line = (athlete: number, minutes: number): BoxLine => [
  athlete,
  minutes,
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
  2,
];

// Two seasons of A against B. Player 1 plays 250 minutes in each of A's first two games, so he passes 500 before the
// first weekly sample. Player 3 plays 100 a game: for B, then A from Oct 30, then B again in the next season, where his
// fifth game takes him to 500 exactly. Player 5 plays 10 minutes once and is never ranked.
const before: SeasonData = {
  season: "2024-25",
  teams: { A: team("A"), B: team("B") },
  games: [
    game("1", "2024-10-20"),
    game("2", "2024-10-22"),
    game("3", "2024-10-30"),
    game("4", "2024-11-02"),
  ],
};
const now: SeasonData = {
  season: "2025-26",
  teams: { A: team("A"), B: team("B") },
  games: [game("5", "2025-10-21"), game("6", "2025-10-23")],
};
const box = {
  "2024-25": {
    1: { A: [line(1, 250)], B: [line(3, 100)] },
    2: { A: [line(1, 250)], B: [line(3, 100), line(5, 10)] },
    3: { A: [line(1, 100), line(3, 100)], B: [line(2, 100)] },
    4: { A: [line(1, 100), line(3, 100)], B: [line(2, 100)] },
  },
  "2025-26": {
    5: { A: [line(1, 100)], B: [line(3, 100)] },
    6: { A: [line(1, 100)], B: [line(3, 100), line(2, 100)] },
  },
};
const inputs = modelInputs(
  [before, now].map((data) => ({
    data,
    box: { season: data.season, games: box[data.season as keyof typeof box] },
    preseason: undefined,
  })),
);
const timeline = walkTimeline(
  [
    {
      id: "2025-26",
      label: "2025–26",
      current: true,
      data: now,
      inputs: inputs.get("2025-26")!,
    },
    {
      id: "2024-25",
      label: "2024–25",
      current: false,
      data: before,
      inputs: inputs.get("2024-25")!,
    },
  ],
  (a) => `Player ${a}`,
);
const player = (id: number) => timeline.players.find((p) => p.id === id);
const rated = (id: number) => player(id)?.v.map((v) => v !== null);

test("a finished season is read the day before its first game, weekly, and on its last game day; the season under way on every game day", () => {
  assert.deepEqual(timeline.days, [
    "2024-10-19",
    "2024-10-30",
    "2024-11-02",
    "2025-10-20",
    "2025-10-21",
    "2025-10-23",
  ]);
  assert.deepEqual(timeline.seasons, [
    { id: "2024-25", label: "2024–25", from: 0, to: 2 },
    { id: "2025-26", label: "2025–26", from: 3, to: 5 },
  ]);
});

test("a player is ranked once his career minutes reach 500, counted across seasons", () => {
  assert.deepEqual(
    rated(1),
    [false, true, true, true, true, true],
    "500 minutes after A's second game",
  );
  assert.deepEqual(
    rated(3),
    [false, false, false, false, true, true],
    "400 minutes in his first season, 500 after his first game in the next",
  );
  assert.equal(
    player(3)?.provisional?.[0],
    null,
    "no provisional rating before playing a minute",
  );
  assert.equal(
    typeof player(3)?.provisional?.[1],
    "number",
    "provisional rating once he has played, before 500 minutes",
  );
  assert.equal(
    player(3)?.provisional?.[4],
    null,
    "provisional clears once ranked at 500 minutes",
  );
});

test("a player's stint opens at his first sample and wherever his team changes, the next season's from opening night", () => {
  assert.deepEqual(player(3)?.stints, [
    [0, "B"],
    [1, "A"],
    [3, "B"],
  ]);
  assert.deepEqual(player(1)?.stints, [[0, "A"]]);
});

// One season of six games on six days, then the next season's first two. Players 1 and 2 play 100 minutes a game, for
// A and for B; player 3 plays 10 minutes a game for A, 60 in all.
const days6 = [
  "2024-10-20",
  "2024-10-21",
  "2024-10-22",
  "2024-10-23",
  "2024-10-24",
  "2024-10-25",
];
const last: SeasonData = {
  season: "2024-25",
  teams: { A: team("A"), B: team("B") },
  games: days6.map((d, k) => game(`L${k}`, d)),
};
const next: SeasonData = {
  season: "2025-26",
  teams: { A: team("A"), B: team("B") },
  games: [game("N0", "2025-10-21"), game("N1", "2025-10-23")],
};
const box2 = {
  "2024-25": Object.fromEntries(
    days6.map((_, k) => [
      `L${k}`,
      { A: [line(1, 100), line(3, 10)], B: [line(2, 100)] },
    ]),
  ),
  "2025-26": {
    N0: { A: [line(1, 100)], B: [line(2, 100)] },
    N1: { A: [line(1, 100)], B: [line(2, 100)] },
  },
};
const inputs2 = modelInputs(
  [last, next].map((data) => ({
    data,
    box: { season: data.season, games: box2[data.season as keyof typeof box2] },
    preseason: undefined,
  })),
);
const timeline2 = walkTimeline(
  [last, next].map((data, k) => ({
    id: data.season,
    label: data.season,
    current: k === 1,
    data,
    inputs: inputs2.get(data.season)!,
  })),
  (a) => `Player ${a}`,
);

test("the sample before a season's first game ranks players by last season's games", () => {
  const opening = timeline2.seasons[1].from;
  assert.equal(timeline2.days[opening], "2025-10-20");
  const ranked = (id: number) =>
    timeline2.players.find((p) => p.id === id)?.total[opening] !== null;
  assert.deepEqual(
    [ranked(1), ranked(2), ranked(3)],
    [true, true, false],
    "players 1 and 2 have 6 games and 600 minutes; player 3 has 60",
  );
});

test("the walk holds every player, and the players page's table only those ever ranked near the top", () => {
  assert.deepEqual(timeline.players.map((p) => p.id).sort(), [1, 2, 3, 5]);
  assert.deepEqual(
    keepEver(timeline2)
      .map((p) => p.id)
      .sort(),
    [1, 2],
  );
});

test("samples where a ranked player has missed 5 or more team games are recorded in out", () => {
  // Season of 6 games: player 1 plays game 1 (500 min) then misses games 2..6 (5 missed by game 6), while player 2 plays all 6.
  const g6 = days6.map((d, k) => game(`M${k}`, d));
  const data6: SeasonData = {
    season: "2025-26",
    teams: { A: team("A"), B: team("B") },
    games: g6,
  };
  const box6 = Object.fromEntries(
    g6.map((g, k) => [
      g.id,
      {
        A: k === 0 ? [line(1, 500), line(3, 500)] : [line(3, 100)],
        B: [line(2, 500)],
      },
    ]),
  );
  const in6 = modelInputs([
    {
      data: data6,
      box: { season: data6.season, games: box6 },
      preseason: undefined,
    },
  ]);
  const t = walkTimeline(
    [
      {
        id: "2025-26",
        label: "2025–26",
        current: true,
        data: data6,
        inputs: in6.get("2025-26")!,
      },
    ],
    (a) => `Player ${a}`,
  );
  // Samples: 0 = pre-opening, 1..6 = games 1..6. Player 1 misses games 2..6 (5 in a row) at sample 6 only.
  assert.deepEqual(t.players.find((p) => p.id === 1)?.out, [6]);
  assert.equal(t.players.find((p) => p.id === 2)?.out, undefined);
});

test("a player is kept when he was in the top `top` at any sample, and dropped when he never was", () => {
  const p = (name: string, total: (number | null)[]) => ({
    id: name.charCodeAt(0),
    name,
    v: total,
    total,
    stints: [],
  });
  const t: PlayerTimeline = {
    days: ["2026-01-01", "2026-01-08"],
    seasons: [{ id: "x", label: "x", from: 0, to: 1 }],
    players: [p("W", [2, 1]), p("X", [10, 5]), p("Y", [8, 9]), p("Z", [1, 7])],
  };
  // Sample 0 ranks X, Y, W, Z; sample 1 ranks Y, Z, X, W. W is never in the top two.
  assert.deepEqual(
    keepEver(t, 2).map((x) => x.name),
    ["X", "Y", "Z"],
  );
});

test("resuming a timeline walk from a finished-seasons prefix matches walking every season at once", () => {
  const finished = [
    {
      id: "2024-25",
      label: "2024–25",
      current: false,
      data: before,
      inputs: inputs.get("2024-25")!,
    },
  ];
  const current = [
    {
      id: "2025-26",
      label: "2025–26",
      current: true,
      data: now,
      inputs: inputs.get("2025-26")!,
    },
  ];
  const prefix = walkTimelinePrefix(finished);
  const resumed = walkTimelineContinue(prefix, current, (a) => `Player ${a}`);
  assert.deepEqual(resumed, timeline);
});
