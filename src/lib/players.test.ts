import { test } from "node:test";
import assert from "node:assert/strict";
import type { Game, SeasonData } from "./elo.ts";
import { boxRatings, lineups, USUAL_DECAY, USUAL_RETURN_GAP, USUAL_RETURN_STEP, usualRotations, type BoxLine, type SeasonBox } from "./players.ts";

const team = (name: string) => ({ name, short: name, color: "000000", alternateColor: "ffffff" });
const game = (id: string, day: number): Game => ({
  id, t: `2026-10-${day}T23:00Z`, home: "A", away: "B", hs: 100, as: 90, final: true, neutral: false, note: null,
});
const line = (athlete: number, minutes: number): BoxLine => [athlete, minutes, 10, 4, 8, 2, 2, 1, 3, 2, 1, 0, 1, 2];

test("a game is predicted with the players of the team's previous game, never with those who played in it", () => {
  // Players 1 and 2 play the first game for A; player 2 sits out the second and player 3 comes in.
  const data: SeasonData = { season: "x", teams: { A: team("A"), B: team("B") }, games: [game("1", 20), game("2", 22), game("3", 24)] };
  const box: SeasonBox = {
    season: "x",
    games: {
      1: { A: [line(1, 30), line(2, 30)], B: [line(9, 30)] },
      2: { A: [line(1, 30), line(3, 30)], B: [line(9, 30)] },
      3: { A: [line(1, 30), line(2, 30)], B: [line(9, 30)] },
    },
  };
  const season = lineups([{ data, box }]).get("x")!;
  const players = (l: { athlete: number }[] | undefined) => l?.map((p) => p.athlete);
  assert.deepEqual(players(season.previous.get("1")!.home), [], "a team's first game has no players");
  assert.deepEqual(players(season.previous.get("2")!.home), [1, 2], "player 3 had not played yet");
  assert.deepEqual(players(season.previous.get("3")!.home), [1, 3], "player 2 missed the game before");
  assert.deepEqual(players(season.next.get("2026-10-22")!.A), [1, 3]);
});

test("a team's usual rotation uses EWMA (decay 0.85) with a 45% return step after 3+ missed games", () => {
  // Player 2 plays game 1 (40m), misses games 2..5 (4 missed games >= USUAL_RETURN_GAP), and returns in game 6 (30m).
  // Player 1 plays all 6 games: 30m in game 1, 20m thereafter.
  const games = Array.from({ length: 6 }, (_, i) => ({ ...game(String(i + 1), 10 + i) }));
  const data: SeasonData = { season: "x", teams: { A: team("A"), B: team("B") }, games };
  const box: SeasonBox = {
    season: "x",
    games: Object.fromEntries(games.map((g, i) => [g.id, { A: i === 0 ? [line(1, 30), line(2, 40)] : i === 5 ? [line(1, 20), line(2, 30)] : [line(1, 20)], B: [line(9, 30)] }])),
  };
  const rotation = usualRotations([{ data, box }]).get("x")!;
  const minsOf = (day: number) => Object.fromEntries(rotation.get(`2026-10-${10 + day}`)!.A!.map((p) => [p.athlete, p.share * 48]));
  assert.equal(minsOf(0)[1].toFixed(6), (240 * (30 / 70)).toFixed(6));
  assert.equal(minsOf(0)[2].toFixed(6), (240 * (40 / 70)).toFixed(6));
  let den = 0, s1 = 0, s2 = 0;
  for (let i = 0; i < 6; i++) {
    den = USUAL_DECAY * den + 1;
    const a = 1 / den;
    if (i === 0) { s1 = 30; s2 = 40; }
    else if (i < 5) { s1 = s1 + a * (20 - s1); s2 = s2 * (1 - a); }
    else {
      s1 = s1 + a * (20 - s1);
      s2 = s2 + Math.max(a, USUAL_RETURN_STEP) * (30 - s2);
    }
  }
  assert.equal(minsOf(5)[1].toFixed(6), ((240 * s1) / (s1 + s2)).toFixed(6));
  assert.equal(minsOf(5)[2].toFixed(6), ((240 * s2) / (s1 + s2)).toFixed(6));
  // A short 2-game miss (< USUAL_RETURN_GAP) does NOT trigger the 45% return step.
  const shortGames = Array.from({ length: 4 }, (_, i) => ({ ...game(String(i + 1), 10 + i) }));
  const shortBox: SeasonBox = {
    season: "x",
    games: Object.fromEntries(shortGames.map((g, i) => [g.id, { A: i === 0 || i === 3 ? [line(1, 20), line(2, 30)] : [line(1, 20)], B: [line(9, 30)] }])),
  };
  const shortRot = usualRotations([{ data: { ...data, games: shortGames }, box: shortBox }]).get("x")!;
  let sDen = 0, ss1 = 0, ss2 = 0;
  for (let i = 0; i < 4; i++) {
    sDen = USUAL_DECAY * sDen + 1;
    const a = 1 / sDen;
    if (i === 0) { ss1 = 20; ss2 = 30; }
    else if (i < 3) { ss1 = ss1 + a * (20 - ss1); ss2 = ss2 * (1 - a); }
    else { ss1 = ss1 + a * (20 - ss1); ss2 = ss2 + a * (30 - ss2); }
  }
  assert.equal(USUAL_RETURN_GAP, 3);
  const shortD3 = Object.fromEntries(shortRot.get("2026-10-13")!.A!.map((p) => [p.athlete, p.share * 48]));
  assert.equal(shortD3[2].toFixed(6), ((240 * ss2) / (ss1 + ss2)).toFixed(6));
});

test("until a team has played 10 games, a player's minutes per game last season count as one more game", () => {
  const at = (season: string, month: string, n: number) => Array.from({ length: n }, (_, i) => ({ ...game(`${season}${i + 1}`, 10 + i), t: `${month}-${10 + i}T23:00Z` }));
  const before = at("w", "2025-10", 2), now = at("x", "2026-10", 10);
  const seasons = [
    { data: { season: "w", teams: { A: team("A"), B: team("B") }, games: before }, box: { season: "w", games: Object.fromEntries(before.map((g, i) => [g.id, { A: [line(9, 30)], B: [line(1, i ? 14 : 12)] }])) } },
    { data: { season: "x", teams: { A: team("A"), B: team("B") }, games: now }, box: { season: "x", games: Object.fromEntries(now.map((g) => [g.id, { A: [line(1, 18), line(3, 18)], B: [line(9, 30)] }])) } },
  ];
  const rotation = usualRotations(seasons).get("x")!;
  const minutes = (day: number) => Object.fromEntries(rotation.get(`2026-10-${10 + day}`)!.A!.map((p) => [p.athlete, (p.share * 48).toFixed(6)]));
  assert.deepEqual(minutes(0), { 1: (240 * (15.5 / 33.5)).toFixed(6), 3: (240 * (18 / 33.5)).toFixed(6) }, "player 1 counts (18 + 13) / 2, player 3 18");
  let den9 = 0;
  for (let i = 0; i < 9; i++) den9 = USUAL_DECAY * den9 + 1;
  const p1g9 = (18 * den9 + 13) / (den9 + 1);
  assert.deepEqual(minutes(8), { 1: ((240 * p1g9) / (p1g9 + 18)).toFixed(6), 3: ((240 * 18) / (p1g9 + 18)).toFixed(6) }, "player 1 blends prior with EWMA weight on game 9");
  assert.deepEqual(minutes(9), { 1: "120.000000", 3: "120.000000" }, "from A's 10th game, this season alone");
});

test("last season's minutes count only for the share of the team's games a player has played in", () => {
  const at = (season: string, month: string, n: number) => Array.from({ length: n }, (_, i) => ({ ...game(`${season}${i + 1}`, 10 + i), t: `${month}-${10 + i}T23:00Z` }));
  const before = at("w", "2025-10", 2), now = at("x", "2026-10", 4);
  const seasons = [
    { data: { season: "w", teams: { A: team("A"), B: team("B") }, games: before }, box: { season: "w", games: Object.fromEntries(before.map((g, i) => [g.id, { A: [line(9, 30)], B: [line(4, 30)] }])) } },
    { data: { season: "x", teams: { A: team("A"), B: team("B") }, games: now }, box: { season: "x", games: Object.fromEntries(now.map((g, i) => [g.id, { A: [line(5, 24), line(6, 24), ...(i === 3 ? [line(4, 32)] : [])], B: [line(9, 30)] }])) } },
  ];
  const lineup = usualRotations(seasons).get("x")!.get("2026-10-13")!.A!;
  let den4 = 0;
  for (let i = 0; i < 4; i++) den4 = USUAL_DECAY * den4 + 1;
  const s4 = Math.max(1 / den4, USUAL_RETURN_STEP) * 32;
  const usual = (s4 * den4 + 0.25 * 30) / (den4 + 0.25);
  assert.equal((lineup.find((p) => p.athlete === 4)!.share * 48).toFixed(6), ((240 * usual) / (48 + usual)).toFixed(6));
});

test("last season's minutes count at no more than a player's most minutes in a game this season", () => {
  const at = (season: string, month: string, n: number) => Array.from({ length: n }, (_, i) => ({ ...game(`${season}${i + 1}`, 10 + i), t: `${month}-${10 + i}T23:00Z` }));
  const before = at("w", "2025-10", 2), now = at("x", "2026-10", 4);
  const seasons = [
    { data: { season: "w", teams: { A: team("A"), B: team("B") }, games: before }, box: { season: "w", games: Object.fromEntries(before.map((g, i) => [g.id, { A: [line(9, 30)], B: [line(4, 30)] }])) } },
    { data: { season: "x", teams: { A: team("A"), B: team("B") }, games: now }, box: { season: "x", games: Object.fromEntries(now.map((g, i) => [g.id, { A: [line(5, 24), line(6, 24), ...(i ? [line(4, 4)] : [])], B: [line(9, 30)] }])) } },
  ];
  const lineup = usualRotations(seasons).get("x")!.get("2026-10-13")!.A!;
  let den = 0, s4 = 0;
  for (let i = 0; i < 4; i++) {
    den = USUAL_DECAY * den + 1;
    const a = 1 / den;
    if (i === 1) s4 = a * 4;
    else if (i > 1) s4 = s4 + a * (4 - s4);
  }
  const usual = (s4 * den + 0.75 * 4) / (den + 0.75);
  assert.equal((lineup.find((p) => p.athlete === 4)!.share * 48).toFixed(6), ((240 * usual) / (48 + usual)).toFixed(6));
});

test("a season's box ratings list its players by first appearance, day by day, whatever order the box file holds its games in", () => {
  // The later game has the smaller id, and a file's numeric keys read back in ascending order.
  const data: SeasonData = { season: "x", teams: { A: team("A"), B: team("B") }, games: [game("9", 20), game("5", 22)] };
  const box: SeasonBox = { season: "x", games: { 5: { A: [line(3, 30), line(1, 30)] }, 9: { A: [line(1, 30), line(2, 30)] } } };
  assert.deepEqual(boxRatings([{ data, box }], 365).get("x")?.athletes, [1, 2, 3]);
});
