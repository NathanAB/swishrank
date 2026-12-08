import { test } from "node:test";
import assert from "node:assert/strict";
import { compute, type Game, type SeasonData } from "./elo.ts";
import type { Schedule } from "./schedule.ts";
import { scheduleStrengthOf } from "./sos.ts";

const team = (short: string) => ({
  name: short,
  short,
  color: "000000",
  alternateColor: "ffffff",
});

test("scheduleStrengthOf ranks teams by venue- and rest-adjusted remaining opponent Elo and counts B2Bs", () => {
  const teams = {
    OKC: team("Thunder"),
    BOS: team("Celtics"),
    WSH: team("Wizards"),
    CHA: team("Hornets"),
  };
  // OKC dominates WSH & CHA so OKC > BOS > CHA > WSH.
  const games: Game[] = [
    {
      id: "f1",
      t: "2026-10-25T23:00Z",
      home: "OKC",
      away: "WSH",
      hs: 130,
      as: 90,
      final: true,
      neutral: false,
      note: null,
    },
    {
      id: "f2",
      t: "2026-10-27T23:00Z",
      home: "BOS",
      away: "CHA",
      hs: 115,
      as: 100,
      final: true,
      neutral: false,
      note: null,
    },
    // Upcoming in games file: WSH plays at OKC on consecutive nights (B2B for WSH)
    {
      id: "u1",
      t: "2026-11-01T23:00Z",
      home: "OKC",
      away: "WSH",
      hs: null,
      as: null,
      final: false,
      neutral: false,
      note: null,
    },
    {
      id: "u2",
      t: "2026-11-02T23:00Z",
      home: "BOS",
      away: "WSH",
      hs: null,
      as: null,
      final: false,
      neutral: false,
      note: null,
    },
  ];
  const schedule: Schedule = {
    season: "2026-27",
    games: [
      // Duplicate of u1 must not be double-counted
      {
        id: "u1",
        t: "2026-11-01T23:00Z",
        home: "OKC",
        away: "WSH",
        hs: null,
        as: null,
        final: false,
        neutral: false,
        note: null,
      },
      // Extra schedule game: OKC hosts CHA
      {
        id: "s1",
        t: "2026-11-10T23:00Z",
        home: "OKC",
        away: "CHA",
        hs: null,
        as: null,
        final: false,
        neutral: false,
        note: null,
      },
    ],
  };
  const data: SeasonData = { season: "2026-27", teams, games };
  const model = compute(data);
  const sos = scheduleStrengthOf(model, schedule);

  // WSH has two road games at the top two teams plus a B2B, so WSH has the hardest remaining schedule (#1).
  assert.equal(sos.rows[0].abbr, "WSH");
  assert.equal(sos.byTeam.WSH.rank, 1);
  assert.equal(sos.byTeam.WSH.remainingGames, 2);
  assert.equal(sos.byTeam.WSH.remainingAway, 2);
  assert.equal(sos.byTeam.WSH.remainingHome, 0);
  assert.equal(sos.byTeam.WSH.remainingB2b, 1);
  assert.equal(sos.byTeam.WSH.next5.length, 2);
  assert.equal(sos.byTeam.WSH.next5[1].b2b, true);
  assert.ok(sos.byTeam.WSH.next5[0].game !== null);

  // OKC hosts WSH (in games file) and CHA (in schedule file): easiest remaining schedule, 2 home games, 0 away.
  assert.equal(sos.byTeam.OKC.remainingGames, 2);
  assert.equal(sos.byTeam.OKC.remainingHome, 2);
  assert.equal(sos.byTeam.OKC.remainingAway, 0);
  assert.equal(sos.byTeam.OKC.next5[1].game, null);
  assert.ok(
    sos.byTeam.OKC.remainingDifficulty! < sos.byTeam.WSH.remainingDifficulty!,
  );
  assert.ok(sos.byTeam.OKC.avgTeamWinPct! > sos.byTeam.WSH.avgTeamWinPct!);
});

test("scheduleStrengthOf measures avgTeamWinPct against current league mean and keeps neutral games out of remainingAway", () => {
  const teams = { OKC: team("Thunder"), BOS: team("Celtics") };
  const games: Game[] = [
    {
      id: "n1",
      t: "2027-01-14T19:00Z",
      home: "OKC",
      away: "BOS",
      hs: null,
      as: null,
      final: false,
      neutral: true,
      note: "NBA Paris Game",
    },
  ];
  const base = compute({ season: "2026-27", teams, games });
  // Uniformly deflate every team's rating by 40 points (e.g., late-season mean drift below 1000).
  const deflated = {
    ...base,
    r: { OKC: base.r.OKC - 40, BOS: base.r.BOS - 40 },
  };
  const sosBase = scheduleStrengthOf(base);
  const sosDeflated = scheduleStrengthOf(deflated);

  assert.equal(sosDeflated.byTeam.OKC.remainingGames, 1);
  assert.equal(sosDeflated.byTeam.OKC.remainingHome, 0);
  assert.equal(
    sosDeflated.byTeam.OKC.remainingAway,
    0,
    "neutral game is neither home nor away",
  );
  assert.equal(
    sosDeflated.byTeam.BOS.remainingAway,
    0,
    "neutral game is not counted as away for visitor either",
  );
  assert.ok(
    Math.abs(sosDeflated.byTeam.OKC.avgTeamWinPct! - 0.5) < 1e-9,
    `expected 0.5 against league mean, got ${sosDeflated.byTeam.OKC.avgTeamWinPct}`,
  );
  assert.ok(
    Math.abs(
      sosDeflated.byTeam.OKC.avgTeamWinPct! - sosBase.byTeam.OKC.avgTeamWinPct!,
    ) < 1e-9,
    "avgTeamWinPct is shift-invariant",
  );
});
