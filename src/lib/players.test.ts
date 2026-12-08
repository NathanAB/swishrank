import { test } from "node:test";
import assert from "node:assert/strict";
import type { Game, SeasonData } from "./elo.ts";
import {
  boxRatings,
  lineups,
  usualRotations,
  type BoxLine,
  type SeasonBox,
} from "./players.ts";

const team = (name: string) => ({
  name,
  short: name,
  color: "000000",
  alternateColor: "ffffff",
});
const game = (id: string, day: number): Game => ({
  id,
  t: `2026-10-${day}T23:00Z`,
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

test("a game is predicted with the players of the team's previous game, never with those who played in it", () => {
  // Players 1 and 2 play the first game for A; player 2 sits out the second and player 3 comes in.
  const data: SeasonData = {
    season: "x",
    teams: { A: team("A"), B: team("B") },
    games: [game("1", 20), game("2", 22), game("3", 24)],
  };
  const box: SeasonBox = {
    season: "x",
    games: {
      1: { A: [line(1, 30), line(2, 30)], B: [line(9, 30)] },
      2: { A: [line(1, 30), line(3, 30)], B: [line(9, 30)] },
      3: { A: [line(1, 30), line(2, 30)], B: [line(9, 30)] },
    },
  };
  const season = lineups([{ data, box }]).get("x")!;
  const players = (l: { athlete: number }[] | undefined) =>
    l?.map((p) => p.athlete);
  assert.deepEqual(
    players(season.previous.get("1")!.home),
    [],
    "a team's first game has no players",
  );
  assert.deepEqual(
    players(season.previous.get("2")!.home),
    [1, 2],
    "player 3 had not played yet",
  );
  assert.deepEqual(
    players(season.previous.get("3")!.home),
    [1, 3],
    "player 2 missed the game before",
  );
  assert.deepEqual(players(season.next.get("2026-10-22")!.A), [1, 3]);
});

test("a player returning from a multi-game absence regains rotation share much faster than after a short 2-game absence", () => {
  // Long absence: player 2 plays game 1 (40m), misses 4 games, returns game 6 (30m).
  const games = Array.from({ length: 6 }, (_, i) => ({
    ...game(String(i + 1), 10 + i),
  }));
  const data: SeasonData = {
    season: "x",
    teams: { A: team("A"), B: team("B") },
    games,
  };
  const box: SeasonBox = {
    season: "x",
    games: Object.fromEntries(
      games.map((g, i) => [
        g.id,
        {
          A:
            i === 0
              ? [line(1, 30), line(2, 40)]
              : i === 5
                ? [line(1, 20), line(2, 30)]
                : [line(1, 20)],
          B: [line(9, 30)],
        },
      ]),
    ),
  };
  const rotation = usualRotations([{ data, box }]).get("x")!;
  const minsOf = (day: number) =>
    Object.fromEntries(
      rotation
        .get(`2026-10-${10 + day}`)!
        .A!.map((p) => [p.athlete, p.share * 48]),
    );
  // Shares always normalize to 240 team minutes.
  assert.ok(Math.abs(minsOf(0)[1] + minsOf(0)[2] - 240) < 1e-9);
  assert.ok(
    minsOf(0)[2] > minsOf(0)[1],
    "40m player starts with larger share than 30m player",
  );
  // While player 2 is out, his share decays each game; on return, his share jumps significantly back toward 30/50 of 240 (144).
  const beforeReturn = minsOf(4)[2] ?? 0;
  const afterReturn = minsOf(5)[2];
  assert.ok(beforeReturn < 80, `decayed share before return: ${beforeReturn}`);
  assert.ok(
    afterReturn > beforeReturn + 40,
    `return after 4 missed games lifts share substantially (${beforeReturn} -> ${afterReturn})`,
  );

  // Compare return step when returning after 3 missed games vs 2 missed games from the same pre-return state.
  const runCase = (missed: number) => {
    const n = missed + 2;
    const gs = Array.from({ length: n }, (_, i) => ({
      ...game(String(i + 1), 10 + i),
    }));
    const bx: SeasonBox = {
      season: "x",
      games: Object.fromEntries(
        gs.map((g, i) => [
          g.id,
          {
            A:
              i === 0 || i === n - 1
                ? [line(1, 20), line(2, 30)]
                : [line(1, 20)],
            B: [line(9, 30)],
          },
        ]),
      ),
    };
    const rot = usualRotations([{ data: { ...data, games: gs }, box: bx }]).get(
      "x",
    )!;
    const shareAt = (d: number) =>
      rot.get(`2026-10-${10 + d}`)!.A!.find((p) => p.athlete === 2)?.share ?? 0;
    return shareAt(n - 1) - shareAt(n - 2);
  };
  assert.ok(
    runCase(3) > runCase(2) + 0.15,
    "3+ missed games triggers a noticeably larger return jump than a 2-game absence",
  );
});

test("early-season rotations blend last season's minutes before game 10 and drop the prior from game 10 on", () => {
  const at = (season: string, month: string, n: number) =>
    Array.from({ length: n }, (_, i) => ({
      ...game(`${season}${i + 1}`, 10 + i),
      t: `${month}-${10 + i}T23:00Z`,
    }));
  const before = at("w", "2025-10", 2),
    now = at("x", "2026-10", 10);
  const seasons = [
    {
      data: {
        season: "w",
        teams: { A: team("A"), B: team("B") },
        games: before,
      },
      box: {
        season: "w",
        games: Object.fromEntries(
          before.map((g, i) => [
            g.id,
            { A: [line(9, 30)], B: [line(1, i ? 14 : 12)] },
          ]),
        ),
      },
    },
    {
      data: { season: "x", teams: { A: team("A"), B: team("B") }, games: now },
      box: {
        season: "x",
        games: Object.fromEntries(
          now.map((g) => [
            g.id,
            { A: [line(1, 18), line(3, 18)], B: [line(9, 30)] },
          ]),
        ),
      },
    },
  ];
  const rotation = usualRotations(seasons).get("x")!;
  const mins = (day: number) =>
    Object.fromEntries(
      rotation
        .get(`2026-10-${10 + day}`)!
        .A!.map((p) => [p.athlete, p.share * 48]),
    );
  // Player 1 averaged 13m last season vs 18m this season; player 3 has no prior so counts 18m.
  assert.ok(
    mins(0)[1] < mins(0)[3] - 10,
    "game 1 blends player 1's lower prior",
  );
  assert.ok(
    mins(8)[1] > mins(0)[1] && mins(8)[1] < 120,
    "by game 9 prior weight has faded but is still present",
  );
  assert.ok(
    Math.abs(mins(9)[1] - 120) < 1e-6 && Math.abs(mins(9)[3] - 120) < 1e-6,
    "from game 10 on, equal this-season minutes get equal share",
  );
});

test("last season's prior scales with games played and caps at the player's highest minutes this season", () => {
  const at = (season: string, month: string, n: number) =>
    Array.from({ length: n }, (_, i) => ({
      ...game(`${season}${i + 1}`, 10 + i),
      t: `${month}-${10 + i}T23:00Z`,
    }));
  const before = at("w", "2025-10", 2),
    now = at("x", "2026-10", 4);
  // Player 4 averaged 30m last season, but only plays 4m per game this season: his prior must not inflate him above 4m.
  const seasons = [
    {
      data: {
        season: "w",
        teams: { A: team("A"), B: team("B") },
        games: before,
      },
      box: {
        season: "w",
        games: Object.fromEntries(
          before.map((g) => [g.id, { A: [line(9, 30)], B: [line(4, 30)] }]),
        ),
      },
    },
    {
      data: { season: "x", teams: { A: team("A"), B: team("B") }, games: now },
      box: {
        season: "x",
        games: Object.fromEntries(
          now.map((g, i) => [
            g.id,
            {
              A: [line(5, 24), line(6, 24), ...(i ? [line(4, 4)] : [])],
              B: [line(9, 30)],
            },
          ]),
        ),
      },
    },
  ];
  const lineup = usualRotations(seasons).get("x")!.get("2026-10-13")!.A!;
  const p4 = lineup.find((p) => p.athlete === 4)!.share * 48;
  // Uncapped 30m prior would push player 4 well above 30 of 240; capped at 4m keeps him under 20 of 240.
  assert.ok(p4 > 0 && p4 < 20, `capped prior keeps player 4 small, got ${p4}`);
});

test("a season's box ratings list its players by first appearance, day by day, whatever order the box file holds its games in", () => {
  // The later game has the smaller id, and a file's numeric keys read back in ascending order.
  const data: SeasonData = {
    season: "x",
    teams: { A: team("A"), B: team("B") },
    games: [game("9", 20), game("5", 22)],
  };
  const box: SeasonBox = {
    season: "x",
    games: {
      5: { A: [line(3, 30), line(1, 30)] },
      9: { A: [line(1, 30), line(2, 30)] },
    },
  };
  assert.deepEqual(
    boxRatings([{ data, box }], 365).get("x")?.athletes,
    [1, 2, 3],
  );
});
