import assert from "node:assert/strict";
import { test } from "node:test";
import { compute, counted, EARLY, earlyWiden, ELO_PER_SIGMA, type Fit, fitSeason, fitSeasonSteps, fitSeasonStepsAll, type Game, PARAMS, phi, played, playedPair, playerPart, ranksOf, type SeasonData, type SeasonInputs, type SeedDropRule, seasonRule, slotWorth, winProb } from "./elo.ts";
import type { BoxLine, BoxRatings, Lineup, SeasonBox } from "./players.ts";

const team = (name: string) => ({ name, short: name, color: "000000", alternateColor: "ffffff" });
const teams = (...abbrs: string[]) => Object.fromEntries(abbrs.map((a) => [a, team(a)]));
const game = (id: string, t: string, home: string, away: string, hs: number | null, as: number | null, neutral = false): Game => ({
  id, t, home, away, hs, as, final: hs !== null, neutral, note: null,
});
const near = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual - expected) < 1e-9, `${what}: ${actual}, expected ${expected}`);

test("a two-team toy season fits the least-squares answer, day by day", () => {
  // A wins by 10 at home, then B wins by 4 at home. With n0 = 1 and a home prior of weight 1 at 0, by symmetry
  // A = -B = x. Day one minimises (10 - 2x - h)^2 + 2x^2 + h^2, so x = h = 2.5. Day two adds (4 + 2x - h)^2,
  // so x = 1.2 and h = 14/3.
  const data: SeasonData = {
    season: "x", teams: teams("A", "B"),
    games: [game("1", "2026-10-20T23:00Z", "A", "B", 110, 100), game("2", "2026-10-21T23:00Z", "B", "A", 104, 100)],
  };
  const [one, two] = fitSeason(data, { n0: 1, margin: { kind: "raw" }, home: { kind: "fitted", centre: 0, weight: 1 } });
  near(one.after.r.A, 2.5, "A after day one");
  near(one.after.r.B, -2.5, "B after day one");
  near(one.after.home, 2.5, "home edge after day one");
  assert.deepEqual(two.before, one.after, "day two is predicted from day one's fit");
  near(two.after.r.A, 1.2, "A after day two");
  near(two.after.r.B, -1.2, "B after day two");
  near(two.after.home, 14 / 3, "home edge after day two");
});

test("a team that does not play keeps its rating, and a past opponent's later results never reach it", () => {
  // A beats B, then B beats or loses to C while A rests, then A beats D. D has a game to come, so nothing is held.
  const world = (bWins: boolean): SeasonData => ({
    season: "x", teams: teams("A", "B", "C", "D"),
    games: [
      game("1", "2026-10-20T23:00Z", "A", "B", 110, 100, true), game("2", "2026-10-21T23:00Z", "B", "C", bWins ? 110 : 100, bWins ? 100 : 110, true),
      game("3", "2026-10-23T23:00Z", "A", "D", 105, 100, true), game("4", "2026-10-25T23:00Z", "D", "C", null, null),
    ],
  });
  const on = (d: SeasonData, day: string) => compute(d).series.find((x) => x.day === day)!.r.A;
  const [up, down] = [world(true), world(false)];
  assert.equal(on(up, "2026-10-21"), on(up, "2026-10-20"), "A keeps its rating on the day it rests");
  assert.equal(on(up, "2026-10-23"), on(down, "2026-10-23"), "on A's next game day, whatever B did since");
  // Without fixed opponents, as version 3's plan defines the fit, B's later win makes A's win over B count for more.
  const joint = (d: SeasonData) => fitSeason(d, { ...PARAMS, opponents: undefined })[2].after.r.A;
  assert.ok(joint(up) > joint(down), "the joint fit lets B's later result reach A");
});

test("a game's ratings before and after are the team's ratings at the end of the day before and of its day", () => {
  // B and D have a game to come, so neither season is over and nothing holds a rating.
  const m = compute({
    season: "x", teams: teams("A", "B", "C", "D"),
    games: [game("1", "2026-10-20T23:00Z", "A", "B", 120, 100), game("2", "2026-10-21T23:00Z", "C", "A", 101, 100), game("3", "2026-10-23T23:00Z", "D", "B", null, null)],
  });
  const second = m.results[1];
  const [, dayOne, dayTwo] = m.series;
  assert.deepEqual(second.pre, { h: dayOne.r.C, a: dayOne.r.A });
  assert.deepEqual(second.post, { h: dayTwo.r.C, a: dayTwo.r.A });
});

test("home court makes the home side the favourite between level teams, and a neutral site gives no edge", () => {
  const m = compute({
    season: "x", teams: teams("A", "B", "C", "D"),
    games: [game("1", "2026-10-20T23:00Z", "A", "B", 110, 100), game("2", "2026-10-20T23:30Z", "C", "D", 110, 100, true)],
  });
  const [home, neutral] = m.results;
  assert.ok(home.p > 0.5, `home side's chance ${home.p}`);
  assert.equal(neutral.p, 0.5);
});

test("the win chance shown for a rating gap is the model's own chance for that game", () => {
  const data: SeasonData = {
    season: "x", teams: teams("A", "B", "C"),
    games: [game("1", "2026-10-20T23:00Z", "A", "B", 130, 100), game("2", "2026-10-21T23:00Z", "B", "C", 98, 100), game("next", "2026-10-22T23:00Z", "A", "C", null, null)],
  };
  const m = compute(data);
  const fit = fitSeason(data, PARAMS).at(-1)!.after;
  const next = m.upcoming[0];
  // C plays on the 21st, so the 22nd is its second night.
  near(winProb(m.gaps[next.id]), phi((fit.r.A - fit.r.C + fit.home + PARAMS.b2b) / PARAMS.sigma), "A's chance against C");
});

/**
 * A toy season of four teams in which one player's on-court part rises by 40 on the 21st, and player 2 carries one of
 * 7 all along, which is no update: A's shown on-court update each game day, what the rise alone does to A's shown
 * rating on the 23rd, from two whole fits that differ only in it, and the steps before the update with and without it.
 */
function onCourtSplit(games: Game[], box: SeasonBox, risen: number) {
  const data: SeasonData = { season: "x", teams: teams("A", "B", "C", "D"), games };
  const athletes = [1, 2, 3, 5, 6];
  const boxed = (values: number[]) => Float64Array.from(values);
  const boxRatings: BoxRatings = {
    athletes, start: boxed([8, -3, 1, 0, 2]),
    after: new Map([["2026-10-20", boxed([10, -5, 3, 0, 2])], ["2026-10-21", boxed([10, -5, 3, 1, 1])], ["2026-10-23", boxed([11, -4, 3, 2, 1])]]),
  };
  const plus = (rise: number): BoxRatings => {
    const onCourt = (day: string) => athletes.map((a) => (a === 2 ? 7 : 0) + (a === risen && day >= "2026-10-21" ? rise : 0));
    return { athletes, start: boxRatings.start.map((x, j) => x + onCourt("")[j]), after: new Map([...boxRatings.after].map(([day, b]) => [day, b.map((x, j) => x + onCourt(day)[j])])) };
  };
  const inputs = (rise: number): SeasonInputs => ({ players: { box, ratings: plus(rise), boxRatings, lineups: new Map() } });
  const lineup: Lineup = [{ athlete: 1, share: 0.75 }, { athlete: 2, share: 0.625 }];
  const shown = (fit: Fit) => fit.r.A + playerPart(fit, lineup);
  const steps = fitSeasonSteps(data, PARAMS, inputs(40), "A");
  return {
    update: steps.map((s) => shown(s.after) - shown(s.unrefit)),
    want: shown(fitSeason(data, PARAMS, inputs(40)).at(-1)!.after) - shown(fitSeason(data, PARAMS, inputs(0)).at(-1)!.after),
    steps: (["priors", "others", "unrefit"] as const).map((k) => [k, shown(steps.at(-1)![k]), shown(fitSeasonSteps(data, PARAMS, inputs(0), "A").at(-1)![k])] as const),
  };
}
const line = (athlete: number, minutes: number): BoxLine => [athlete, minutes, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

test("the on-court update a refit makes while a team rests lands on its next game day, apart from every other step", () => {
  // A plays on the 20th and 23rd; its player 1 rises on the 21st, while only C and D play.
  const { update, want, steps } = onCourtSplit(
    [game("1", "2026-10-20T23:00Z", "A", "B", 110, 100), game("2", "2026-10-21T23:00Z", "C", "D", 105, 100), game("3", "2026-10-23T23:00Z", "A", "C", 100, 104)],
    { season: "x", games: { 1: { A: [line(1, 36), line(2, 30)], B: [line(3, 36)] }, 2: { C: [line(5, 36)], D: [line(6, 36)] }, 3: { A: [line(1, 34), line(2, 32)], C: [line(5, 30)] } } },
    1,
  );
  assert.ok(Math.abs(want) > 0.1, `the rise moves A by ${want}`);
  assert.deepEqual(update.slice(0, 2), [0, 0], "nothing on the day before the refit, nor on the refit day A rests");
  near(update[2], want, "A's on-court update on its next game day");
  for (const [k, risen, flat] of steps) near(risen, flat, `${k} on the 23rd reads as the season without the rise`);
});

test("the on-court update of a player who sits out his team's game on a refit day lands on his next game", () => {
  // A plays on the 20th, 21st and 23rd; its player 2 sits on the 21st, the day he rises.
  const { update, want, steps } = onCourtSplit(
    [game("1", "2026-10-20T23:00Z", "A", "B", 110, 100), game("2", "2026-10-21T23:00Z", "A", "D", 105, 100), game("3", "2026-10-23T23:00Z", "A", "C", 100, 104)],
    { season: "x", games: { 1: { A: [line(1, 36), line(2, 30)], B: [line(3, 36)] }, 2: { A: [line(1, 38)], D: [line(6, 36)] }, 3: { A: [line(1, 34), line(2, 32)], C: [line(5, 30)] } } },
    2,
  );
  assert.ok(Math.abs(want) > 0.1, `the rise moves A by ${want}`);
  near(update[1], 0, "nothing on the refit day he sits");
  near(update[2], want, "A's on-court update on his next game");
  for (const [k, risen, flat] of steps) near(risen, flat, `${k} on the 23rd reads as the season without the rise`);
});

test("a 43-point win counts at most four times a 1-point win, and a loss counts as the same win negated", () => {
  const ratio = counted(43, PARAMS.margin) / counted(1, PARAMS.margin);
  assert.ok(ratio > 1 && ratio <= 4, `43 vs 1 counts ${ratio}x`);
  assert.equal(counted(-43, PARAMS.margin), -counted(43, PARAMS.margin));
});

test("equal displayed ratings share a rank and the next rank skips", () => {
  assert.deepEqual(ranksOf({ A: 1023.4, B: 1022.6, C: 1010, D: 1030 }), { D: 1, A: 2, B: 2, C: 4 });
});

test("a slot is worth the drop when it turns into his gap slot, and a slot already out is worth nothing", () => {
  const fit: Fit = { r: {}, home: 0, v: new Map([[1, 1], [2, -0.5]]) };
  // Both in: 0.5 * 1 + 0.5 * -0.5 = 0.25. Player 1 out: player 2 scales up to take his minutes (share 1.0) and
  // player 1's gap is -0.3 below rest (-0.5), so 1.0 * -0.5 + 0.5 * -0.3 = -0.65 -> drop 0.9 * 10 = 9.
  // Player 2 out: player 1 scales up to share 1.0 and player 2's gap is -0.5 - 1 = -1.5, so 1.0 * 1 + 0.5 * -1.5 = 0.25 -> drop 0.
  const worth = slotWorth(fit, [{ athlete: 1, share: 0.5 }, { athlete: 2, share: 0.5 }], 10);
  near(worth[0], 9, "player 1");
  near(worth[1], 0, "player 2");
  // Player 2 already out: 0.5 * 1 + 0.5 * -1.5 = -0.25; player 1 out as well (no healthy teammates left): 0.5 * -0.5 + 0.5 * -0.3 = -0.4.
  const out = slotWorth(fit, [{ athlete: 1, share: 0.5 }, { athlete: -2, share: 0.5 }], 10);
  near(out[0], 1.5, "player 1 beside an absent player 2");
  assert.equal(out[1], 0);
});

test("slotWorth rescales remaining healthy shares like withoutLongAbsent and never yields negative worth on bad teams", () => {
  const scale = 100;
  // Bad team where every player is below league average (rest < 0); previously omitting share rescaling gave negative worth.
  const badFit: Fit = { r: {}, home: 0, v: new Map([[1, -0.8], [2, -0.5], [3, -0.4], [4, -0.3], [5, -0.2]]) };
  const badLineup: Lineup = [
    { athlete: 1, share: 1.0 },
    { athlete: 2, share: 1.0 },
    { athlete: 3, share: 1.0 },
    { athlete: 4, share: 1.0 },
    { athlete: 5, share: 1.0 },
  ];
  const withoutLongAbsent = (lineup: Lineup, gone: ReadonlySet<number>): Lineup => {
    const kept = lineup.filter((p) => p.athlete > 0 && !gone.has(p.athlete));
    const left = kept.reduce((s, p) => s + p.share, 0);
    const total = lineup.reduce((s, p) => (p.athlete > 0 ? s + p.share : s), 0);
    const existingGaps = lineup.filter((p) => p.athlete < 0);
    return [
      ...(left > 0 ? kept.map((p) => ({ athlete: p.athlete, share: (p.share * total) / left })) : []),
      ...existingGaps,
      ...lineup.filter((p) => p.athlete > 0 && gone.has(p.athlete)).map((p) => ({ athlete: -p.athlete, share: p.share })),
    ];
  };
  const badWorth = slotWorth(badFit, badLineup, scale);
  const badWhole = playerPart(badFit, badLineup);
  badLineup.forEach((p, i) => {
    const expected = (badWhole - playerPart(badFit, withoutLongAbsent(badLineup, new Set([p.athlete])))) * scale;
    near(badWorth[i], expected, `bad team player ${p.athlete} matches withoutLongAbsent`);
    assert.ok(badWorth[i] >= 0, `bad team player ${p.athlete} worth ${badWorth[i]} must be non-negative`);
  });
  // Player 1 (-0.8) is 0.45 below rest (-0.35), more than BACKUP_GAP (0.3), so gapValue caps loss at 0.
  near(badWorth[0], 0, "weakest player on bad team has 0 worth, never negative");
  // Player 5 (-0.2) is 0.3 above rest (-0.5), so drop is 1.0 * (0.3 + 0.3) * 100 = 60.
  near(badWorth[4], 60, "best player on bad team");

  // Team with an existing long-absent gap slot: rescaling preserves existing gap share and rescales only healthy slots to posTotal.
  const mixedFit: Fit = { r: {}, home: 0, v: new Map([[1, 0.8], [2, -0.6], [3, -0.2], [4, -0.9], [9, 0.5]]) };
  const mixedLineup: Lineup = [
    { athlete: 1, share: 1.5 },
    { athlete: 2, share: 1.5 },
    { athlete: 3, share: 1.2 },
    { athlete: 4, share: 0.8 },
    { athlete: -9, share: 0.7 },
  ];
  const mixedWorth = slotWorth(mixedFit, mixedLineup, scale);
  const mixedWhole = playerPart(mixedFit, mixedLineup);
  mixedLineup.forEach((p, i) => {
    if (p.athlete < 0) {
      assert.equal(mixedWorth[i], 0, "existing gap slot worth 0");
      return;
    }
    const expected = (mixedWhole - playerPart(mixedFit, withoutLongAbsent(mixedLineup, new Set([p.athlete])))) * scale;
    near(mixedWorth[i], expected, `mixed lineup player ${p.athlete}`);
    assert.ok(mixedWorth[i] >= 0, `mixed lineup player ${p.athlete} worth ${mixedWorth[i]} must be non-negative`);
  });
});

test("rookieTeamSoft moves a rookie-heavy team's rating faster without distorting its rookie's value", () => {
  // Team A (loaded with rookie 1) loses 10 straight by 15 to veteran team B (player 2), both starting at centre 0.
  const games = Array.from({ length: 10 }, (_, i) => game(String(i + 1), `2026-10-${String(10 + i).padStart(2, "0")}T23:00Z`, "A", "B", 90, 105));
  const data: SeasonData = { season: "x", teams: { A: team("A"), B: team("B") }, games };
  const box: SeasonBox = { season: "x", games: Object.fromEntries(games.map((g) => [g.id, { A: [line(1, 240)], B: [line(2, 240)] }])) };
  const ratings: BoxRatings = { athletes: [1, 2], start: new Float64Array([0, 0]), after: new Map(games.map((g) => [g.t.slice(0, 10), new Float64Array([0, 0])])) };
  const inputs: SeasonInputs = { centres: { A: 0, B: 0 }, players: { box, ratings, lineups: new Map(), rookies: new Set([1]) } };
  const v6Fit = fitSeason(data, { ...PARAMS, players: { ...PARAMS.players, rookieNp: 40 } }, inputs).at(-1)!.after;
  const v7Fit = fitSeason(data, { ...PARAMS, players: { ...PARAMS.players, rookieNp: 320, rookieTeamSoft: 6 } }, inputs).at(-1)!.after;
  // Under V7, rookie 1 absorbs far less team-loss blame, while team A's team part moves much further down.
  assert.ok(Math.abs(v7Fit.v.get(1)!) < Math.abs(v6Fit.v.get(1)!) * 0.35, `v7 rookie=${v7Fit.v.get(1)} vs v6=${v6Fit.v.get(1)}`);
  assert.ok(v7Fit.r.A < v6Fit.r.A - 0.5, `v7 teamPart=${v7Fit.r.A} should move further down than v6=${v6Fit.r.A}`);
});

test("seasonRule applies version rookie and seedDrop settings only when inputs carry them", () => {
  const drop: SeedDropRule = { open: 3, window: 5, threshold: 0.6, shift: 0.7, soft: 2 };
  assert.equal(seasonRule({}).players?.rookieNp, 40);
  assert.equal(seasonRule({}).players?.rookieTeamSoft, undefined);
  assert.equal(seasonRule({}).seedDrop, undefined);
  assert.deepEqual(seasonRule({ rookie: { rookieNp: 320, rookieTeamSoft: 6 } }).players, { ...PARAMS.players, rookieNp: 320, rookieTeamSoft: 6 });
  assert.deepEqual(seasonRule({ seedDrop: drop }).seedDrop, drop);
});

test("seedDrop waits for open games and threshold, lowers centre and softens D on sustained loss, and restores on return", () => {
  const dayIso = (d: number) => `2026-10-${String(10 + d).padStart(2, "0")}T23:00Z`;
  const dayStr = (d: number) => dayIso(d).slice(0, 10);
  const games: Game[] = Array.from({ length: 13 }, (_, d) =>
    game(String(d + 1), dayIso(d), "A", "B", d >= 3 && d < 8 ? 90 : 100, d >= 3 && d < 8 ? 110 : 100, true),
  );
  const data: SeasonData = { season: "x", teams: teams("A", "B"), games };
  // Athlete 1 (A star) has start=4 => 5*a*4=1.60 m.u.; athlete 3 (backup) and 2 (B) have start=0.
  const lineA = (d: number): Lineup => [{ athlete: d < 3 || d >= 8 ? 1 : 3, share: 5 }];
  const boxGames: SeasonBox["games"] = Object.fromEntries(
    games.map((g, d) => [g.id, { A: [line(d < 3 || d >= 8 ? 1 : 3, 240)], B: [line(2, 240)] }]),
  );
  const lineups = new Map(games.map((g, d) => [g.id, { home: lineA(d), away: [{ athlete: 2, share: 5 }] }]));
  const start = new Float64Array([4, 0, 0]);
  const ratings: BoxRatings = { athletes: [1, 2, 3], start, after: new Map(games.map((_, d) => [dayStr(d), start])) };
  const inputs: SeasonInputs = { centres: { A: 1.5, B: 0 }, players: { box: { season: "x", games: boxGames }, ratings, lineups } };
  const drop: SeedDropRule = { open: 3, window: 5, threshold: 0.3, shift: 0.7, soft: 2 };
  const full = fitSeason(data, { ...PARAMS, seedDrop: drop }, inputs);
  const base = fitSeason(data, PARAMS, inputs);
  const softOnly = fitSeason(data, { ...PARAMS, seedDrop: { ...drop, shift: 0 } }, inputs);
  const shiftOnly = fitSeason(data, { ...PARAMS, seedDrop: { ...drop, soft: 0 } }, inputs);

  // Days 0..2 (open = 3): seedDrop does not fire yet, matching baseline bit-for-bit.
  for (let d = 0; d < 3; d++) near(full[d].after.r.A, base[d].after.r.A, `day ${d} before open+1`);
  // Day 7 (after 5 games without star 1): both centre shift and D softening pull A lower than baseline.
  assert.ok(shiftOnly[7].after.r.A < base[7].after.r.A - 0.1, `shift lowers r.A: ${shiftOnly[7].after.r.A} vs ${base[7].after.r.A}`);
  assert.ok(softOnly[7].after.r.A < base[7].after.r.A - 0.05, `soft lowers r.A on losses: ${softOnly[7].after.r.A} vs ${base[7].after.r.A}`);
  assert.ok(full[7].after.r.A < shiftOnly[7].after.r.A && full[7].after.r.A < softOnly[7].after.r.A, "shift and soft combine cleanly");
  // Days 8..12 (star 1 returns): full trailing window recovers and gap to baseline shrinks sharply.
  assert.ok(base[12].after.r.A - full[12].after.r.A < (base[7].after.r.A - full[7].after.r.A) * 0.25, "r.A restores once starter returns");

  // Minor dip below threshold (replace star 1 with player 3 at start=3.5 => 0.12 drop < 0.3): identical to baseline.
  const startMinor = new Float64Array([4, 0, 3.5]);
  const inputsMinor: SeasonInputs = {
    centres: { A: 1.5, B: 0 },
    players: { box: { season: "x", games: boxGames }, ratings: { athletes: [1, 2, 3], start: startMinor, after: new Map(games.map((_, d) => [dayStr(d), startMinor])) }, lineups },
  };
  const minorDrop = fitSeason(data, { ...PARAMS, seedDrop: drop }, inputsMinor);
  const minorBase = fitSeason(data, PARAMS, inputsMinor);
  for (let d = 0; d < games.length; d++) near(minorDrop[d].after.r.A, minorBase[d].after.r.A, `minor dip day ${d}`);

  // Without seed (rule.seed undefined) or centres, seedDrop is a strict no-op.
  const noSeedDrop = fitSeason(data, { ...PARAMS, seed: undefined, seedDrop: drop }, { ...inputs, centres: undefined });
  const noSeedBase = fitSeason(data, { ...PARAMS, seed: undefined }, { ...inputs, centres: undefined });
  for (let d = 0; d < games.length; d++) near(noSeedDrop[d].after.r.A, noSeedBase[d].after.r.A, `no-seed day ${d}`);

  // fitSeasonSteps and fitSeasonStepsAll (which uses checkpoint/rollback on every day) match fitSeason across all 13 days,
  // and split the seedDrop move into own.seeded only on days where excess changes.
  const steps = fitSeasonSteps(data, { ...PARAMS, seedDrop: drop }, inputs, "A");
  const allSteps = fitSeasonStepsAll(data, { ...PARAMS, seedDrop: drop }, inputs);
  assert.equal(steps[2].own?.seeded, undefined, "no seeded step before open+1");
  assert.ok(steps[3].own?.seeded && steps[3].own.seeded.r.A < steps[3].priors.r.A, "seeded step captures seedDrop onset on day 3");
  for (let d = 0; d < games.length; d++) {
    near(steps[d].after.r.A, full[d].after.r.A, `fitSeasonSteps day ${d} r.A`);
    near(allSteps.get("A")![d].after.r.A, full[d].after.r.A, `fitSeasonStepsAll A day ${d} r.A`);
    near(allSteps.get("B")![d].after.r.B, full[d].after.r.B, `fitSeasonStepsAll B day ${d} r.B`);
    near(allSteps.get("A")![d].after.v.get(1) ?? 0, full[d].after.v.get(1) ?? 0, `fitSeasonStepsAll A day ${d} v[1]`);
  }
});

test("earlyWiden applies optional widen0 only when both sides are at 0, widen on early/asymmetric games, and 1 once both reach games", () => {
  const pooled = { games: 5, widen: 1.23 };
  assert.equal(earlyWiden(0, pooled), 1.23);
  assert.equal(earlyWiden([0, 0], pooled), 1.23);
  assert.equal(earlyWiden([0, 1], pooled), 1.23);
  assert.equal(earlyWiden(1, pooled), 1.23);
  assert.equal(earlyWiden(4, pooled), 1.23);
  assert.equal(earlyWiden(5, pooled), 1);

  const split = { games: 5, widen: 1.33, widen0: 0.64 };
  assert.equal(earlyWiden(0, split), 0.64);
  assert.equal(earlyWiden([0, 0], split), 0.64, "both sides at 0 use widen0");
  assert.equal(earlyWiden([0, 1], split), 1.33, "asymmetric 0 vs 1 uses widen, not widen0");
  assert.equal(earlyWiden([1, 0], split), 1.33, "asymmetric 1 vs 0 uses widen, not widen0");
  assert.equal(earlyWiden([0, 5], split), 1.33, "asymmetric 0 vs 5 still uses widen");
  assert.equal(earlyWiden([1, 4], split), 1.33);
  assert.equal(earlyWiden([4, 10], split), 1.33);
  assert.equal(earlyWiden([5, 5], split), 1);
  assert.equal(earlyWiden(1, split), 1.33);
  assert.equal(earlyWiden(4, split), 1.33);
  assert.equal(earlyWiden(5, split), 1);

  const g = game("x", "2026-10-22T23:00Z", "A", "B", null, null);
  const log = { A: [null], B: [] };
  assert.equal(played(log, g), 0);
  assert.deepEqual(playedPair(log, g), [1, 0]);

  for (const k of [0, 1, 4, 5, 20]) {
    near(winProb(100, k), phi(100 / (ELO_PER_SIGMA * earlyWiden(k, EARLY))), `winProb at k=${k}`);
  }

  // End-to-end check through compute() with widen0 set: both0 game gets widen0, asymmetric 0 vs 1 gets widen.
  const prevWiden0 = EARLY.widen0;
  EARLY.widen0 = 0.65;
  try {
    near(winProb(100, [0, 0]), phi(100 / (ELO_PER_SIGMA * 0.65)), "winProb [0, 0] uses widen0");
    near(winProb(100, [1, 0]), phi(100 / (ELO_PER_SIGMA * EARLY.widen)), "winProb [1, 0] uses widen");
    const m = compute({
      season: "x",
      teams: teams("A", "B", "C"),
      games: [
        game("g1", "2026-10-20T23:00Z", "A", "B", 110, 100), // [0, 0] -> widen0
        game("g2", "2026-10-21T23:00Z", "A", "C", 110, 100), // [1, 0] -> widen (asymmetric)
      ],
    });
    const days = fitSeason(m.data, PARAMS);
    const e1 = days[0].before.r.A - days[0].before.r.B + days[0].before.home;
    const e2 = days[1].before.r.A - days[1].before.r.C + days[1].before.home - PARAMS.b2b;
    near(m.results[0].p, phi(e1 / (PARAMS.sigma * 0.65)), "both-0 opening game uses widen0");
    near(m.results[1].p, phi(e2 / (PARAMS.sigma * EARLY.widen)), "asymmetric 1-vs-0 game uses widen, not widen0");
  } finally {
    if (prevWiden0 === undefined) delete EARLY.widen0;
    else EARLY.widen0 = prevWiden0;
  }
});
