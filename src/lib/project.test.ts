import { test } from "node:test";
import assert from "node:assert/strict";
import { CONFERENCES } from "./teams.ts";
import { DIVISIONS, generator, LOTTERY, meanWins, seriesChance, simulate, winsAt, type Played, type Setup } from "./project.ts";

const abbrs = [...CONFERENCES.East, ...CONFERENCES.West];
const flat = (rating = 1000) => Object.fromEntries(abbrs.map((a) => [a, [{ day: "2026-11-01", rating }]]));
const setup = (over: Partial<Setup> = {}): Setup => ({
  abbrs, played: [], fixtures: [], outlook: flat(), home: 45, format: "play-in", today: "2026-11-01", drift: { tau: 0, walk: 0 }, ...over,
});

test("the divisions hold every team once, five to a division, inside one conference", () => {
  const all = Object.values(DIVISIONS).flat();
  assert.equal(new Set(all).size, 30);
  assert.deepEqual([...all].sort(), [...abbrs].sort());
  for (const members of Object.values(DIVISIONS)) {
    assert.equal(members.length, 5);
    assert.ok(members.every((a) => CONFERENCES.East.includes(a)) || members.every((a) => CONFERENCES.West.includes(a)));
  }
});

test("a series between level teams on neutral ground is even, and home court is worth something", () => {
  assert.ok(Math.abs(seriesChance(1000, 1000, 0) - 0.5) < 1e-9);
  const withHome = seriesChance(1000, 1000, 45);
  assert.ok(withHome > 0.5 && withHome < 0.56, `home court in a series: ${withHome}`);
  assert.ok(seriesChance(1100, 1000, 45) > seriesChance(1050, 1000, 45));
});

test("the generator repeats itself from a seed and its normals have mean 0 and spread 1", () => {
  const a = generator(7), b = generator(7);
  for (let i = 0; i < 5; i++) assert.equal(a.next(), b.next());
  const g = generator(11);
  let s = 0, s2 = 0;
  const n = 200_000;
  for (let i = 0; i < n; i++) { const z = g.normal(); s += z; s2 += z * z; }
  assert.ok(Math.abs(s / n) < 0.01);
  assert.ok(Math.abs(s2 / n - 1) < 0.01);
});

test("a finished season seeds by record and sends the 14 teams left out to the lottery", () => {
  // Inside each conference every team plays every other once, and the team earlier in the list wins.
  const east = [...CONFERENCES.East];
  const played: Played[] = [];
  for (let i = 0; i < east.length; i++) for (let j = i + 1; j < east.length; j++) played.push({ home: east[i], away: east[j], homeWon: true });
  const west = [...CONFERENCES.West];
  for (let i = 0; i < west.length; i++) for (let j = i + 1; j < west.length; j++) played.push({ home: west[i], away: west[j], homeWon: true });
  const p = simulate(setup({ played }), 200);
  for (const [k, a] of east.entries()) assert.equal(p.teams[a].seed[k], 200, `${a} seed ${k + 1}`);
  for (const a of abbrs) {
    const odds = p.teams[a];
    const left = odds.pick.reduce((s, x) => s + x, 0);
    assert.equal(left + odds.playoffs, 200, `${a} is either in the playoffs or in the lottery`);
  }
  // The last team in the East shares the worst record with the last in the West, so it holds the lottery's first
  // or second slot and picks no lower than 6th.
  const worst = p.teams[east.at(-1)!];
  assert.equal(worst.pick.slice(6).reduce((s, x) => s + x, 0), 0);
});

test("the lottery's combinations add up to 1000", () => {
  assert.equal(LOTTERY.reduce((s, x) => s + x, 0), 1000);
});

test("level teams split their chances, and a far better team nearly always wins the title", () => {
  const fixtures = abbrs.flatMap((h, i) => abbrs.filter((_, j) => j !== i && (i + j) % 3 === 0).map((a, k) => ({ id: `${h}-${a}-${k}`, day: "2026-12-01", home: h, away: a, edge: 45 })));
  const even = simulate(setup({ fixtures }), 3000);
  const titles = abbrs.map((a) => even.teams[a].title / even.runs);
  assert.ok(Math.max(...titles) < 0.08, `no level team should stand out: ${Math.max(...titles)}`);
  const outlook = { ...flat(), BOS: [{ day: "2026-11-01", rating: 1400 }] };
  const tilted = simulate(setup({ fixtures, outlook }), 2000);
  assert.ok(tilted.teams.BOS.title / tilted.runs > 0.9);
  assert.ok(winsAt(tilted.teams.BOS.wins, 0.5) > meanWins(tilted.teams.BKN.wins));
});

test("drift widens a team's spread of final wins without moving its middle", () => {
  const fixtures = abbrs.flatMap((h, i) => abbrs.filter((_, j) => j !== i && (i + j) % 2 === 0).map((a, k) => ({ id: `${h}-${a}-${k}`, day: "2027-02-01", home: h, away: a, edge: 0 })));
  const still = simulate(setup({ fixtures }), 3000, 1);
  const moving = simulate(setup({ fixtures, drift: { tau: 60, walk: 20 } }), 3000, 1);
  const spread = (w: number[]) => winsAt(w, 0.9) - winsAt(w, 0.1);
  assert.ok(spread(moving.teams.NY.wins) > spread(still.teams.NY.wins));
  assert.ok(Math.abs(meanWins(moving.teams.NY.wins) - meanWins(still.teams.NY.wins)) < 1);
});

test("cross-division tiebreakers put head-to-head first in two-team ties and division leader first in three-team ties", () => {
  // Divisions in East: Atlantic (BOS, BKN, NY, PHI, TOR), Central (CHI, CLE, DET, IND, MIL), Southeast (ATL, CHA, MIA, ORL, WSH).
  // Give BOS (Atlantic) and CLE (Central) top records so TOR is NOT Atlantic leader, while ATL leads Southeast.
  const win = (home: string, away: string, n = 1): Played[] =>
    Array.from({ length: n }, () => ({ home, away, homeWon: true }));
  // BOS (Atlantic) and CLE (Central) go undefeated (1.000) so TOR is NOT Atlantic leader, while ATL leads Southeast.
  // Every other East team finishes <= 0.500, so TOR & ATL (4-2 = 0.667) tie strictly for seeds #3 and #4.
  const twoTeamH2h: Played[] = [
    ...win("BOS", "BKN", 4),
    ...win("BOS", "TOR", 2),
    ...win("CLE", "DET", 6),
    ...win("TOR", "ATL", 2),
    ...win("TOR", "CHI", 2),
    ...win("ATL", "CHA", 4),
  ];
  const p2 = simulate(setup({ played: twoTeamH2h }), 50, 1);
  assert.equal(p2.teams.TOR.seed[2], 50, "2-team cross-division tie: TOR (2-0 H2H) seeds 3rd over Southeast leader ATL");
  assert.equal(p2.teams.ATL.seed[3], 50, "2-team cross-division tie: ATL seeds 4th");

  // When 2-team H2H is split (1-1), division leader ATL seeds ahead of non-leader TOR.
  const twoTeamSplit: Played[] = [
    ...win("BOS", "BKN", 4),
    ...win("BOS", "TOR", 1),
    ...win("CLE", "DET", 5),
    ...win("CLE", "ATL", 1),
    ...win("TOR", "ATL", 1),
    ...win("ATL", "TOR", 1),
    ...win("TOR", "CHI", 3),
    ...win("ATL", "CHA", 3),
  ];
  const pSplit = simulate(setup({ played: twoTeamSplit }), 50, 1);
  assert.equal(pSplit.teams.ATL.seed[2], 50, "2-team split H2H: Southeast leader ATL seeds 3rd over TOR");
  assert.equal(pSplit.teams.TOR.seed[3], 50, "2-team split H2H: TOR seeds 4th");

  // 3-team cross-division tie (ATL leads Southeast; TOR & PHI are non-leaders in Atlantic, all 4-2 = 0.667).
  // Even though ATL went 0-2 against TOR and PHI (0-1 vs each), NBA 3-team rules put division leader ATL #3 first.
  const threeTeam: Played[] = [
    ...win("BOS", "BKN", 4),
    ...win("BOS", "TOR", 2),
    ...win("CLE", "DET", 5),
    ...win("CLE", "PHI", 1),
    ...win("TOR", "ATL", 1),
    ...win("PHI", "ATL", 1),
    ...win("TOR", "PHI", 1),
    ...win("TOR", "CHI", 2),
    ...win("PHI", "CHI", 3),
    ...win("ATL", "CHA", 4),
  ];
  const p3 = simulate(setup({ played: threeTeam }), 50, 1);
  assert.equal(p3.teams.ATL.seed[2], 50, "3-team tie: Southeast leader ATL seeds 3rd despite 0-2 H2H");
  assert.equal(p3.teams.TOR.seed[3], 50, "3-team tie remaining 2 teams: TOR (1-0 H2H vs PHI) seeds 4th");
  assert.equal(p3.teams.PHI.seed[4], 50, "3-team tie remaining 2 teams: PHI seeds 5th");
});

test("postseason state locks decided play-in games, carries partial series scores, and clinches the title at 4 Finals wins", () => {
  const east = [...CONFERENCES.East];
  const west = [...CONFERENCES.West];
  const played: Played[] = [];
  for (let i = 0; i < east.length; i++) for (let j = i + 1; j < east.length; j++) played.push({ home: east[i], away: east[j], homeWon: true });
  for (let i = 0; i < west.length; i++) for (let j = i + 1; j < west.length; j++) played.push({ home: west[i], away: west[j], homeWon: true });

  // Lock 7v8 so seed 8 beats seed 7, and 9v10 so seed 10 advances (seed 9 eliminated immediately).
  const pi = simulate(
    setup({
      played,
      postseason: {
        playIn: {
          East: { g78: { winner: east[7], loser: east[6] }, g910: { winner: east[9], loser: east[8] } },
          West: {},
        },
        series: { r1: {}, r2: {}, cf: {}, finals: {} },
      },
    }),
    200,
    7,
  );
  assert.equal(pi.teams[east[7]].playoffs, 200, "7v8 winner locks into playoffs");
  assert.equal(pi.teams[east[8]].playoffs, 0, "9v10 loser is eliminated");
  assert.equal(pi.teams[east[8]].title, 0);

  // Lock all East/West rounds up to Finals with east[0] leading west[0] 3-0 vs 4-0 clinch.
  const pair = (a: string, b: string) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  const sweep = (hi: string, lo: string) => [pair(hi, lo), { hi, wins: { [hi]: 4, [lo]: 0 } }] as const;
  const r1 = Object.fromEntries([
    sweep(east[0], east[7]), sweep(east[3], east[4]), sweep(east[1], east[6]), sweep(east[2], east[5]),
    sweep(west[0], west[7]), sweep(west[3], west[4]), sweep(west[1], west[6]), sweep(west[2], west[5]),
  ]);
  const r2 = Object.fromEntries([
    sweep(east[0], east[3]), sweep(east[1], east[2]),
    sweep(west[0], west[3]), sweep(west[1], west[2]),
  ]);
  const cf = Object.fromEntries([sweep(east[0], east[1]), sweep(west[0], west[1])]);
  const playIn = {
    East: { g78: { winner: east[6], loser: east[7] }, g910: { winner: east[8], loser: east[9] }, g8: { winner: east[7], loser: east[8] } },
    West: { g78: { winner: west[6], loser: west[7] }, g910: { winner: west[8], loser: west[9] }, g8: { winner: west[7], loser: west[8] } },
  };

  const up30 = simulate(
    setup({
      played,
      postseason: {
        playIn,
        series: { r1, r2, cf, finals: { [pair(east[0], west[0])]: { hi: east[0], wins: { [east[0]]: 3, [west[0]]: 0 } } } },
      },
    }),
    500,
    7,
  );
  assert.equal(up30.teams[east[0]].title + up30.teams[west[0]].title, 500, "only the two finalists can win");
  assert.ok(up30.teams[east[0]].title > 420, "3-0 Finals lead gives >84% title chance between level teams");

  const clinched = simulate(
    setup({
      played,
      postseason: {
        playIn,
        series: { r1, r2, cf, finals: { [pair(east[0], west[0])]: { hi: east[0], wins: { [east[0]]: 4, [west[0]]: 0 } } } },
      },
    }),
    200,
    7,
  );
  assert.equal(clinched.teams[east[0]].title, 200, "4 Finals wins clinches 100% title odds");
  assert.equal(clinched.teams[west[0]].title, 0, "Finals loser drops to 0%");
});

test("setup.playoffRatings overrides outlook ratings for play-in and playoff simulations", () => {
  const east = [...CONFERENCES.East];
  const west = [...CONFERENCES.West];
  const played: Played[] = [];
  for (let i = 0; i < east.length; i++) for (let j = i + 1; j < east.length; j++) played.push({ home: east[i], away: east[j], homeWon: true });
  for (let i = 0; i < west.length; i++) for (let j = i + 1; j < west.length; j++) played.push({ home: west[i], away: west[j], homeWon: true });
  // Outlook puts BOS (East #1 seed) at a rested 700, while playoffRatings restores BOS to 1400.
  const outlook = { ...flat(1000), BOS: [{ day: "2026-11-01", rating: 700 }] };
  const playoffRatings = Object.fromEntries(abbrs.map((a) => [a, a === "BOS" ? 1400 : 1000]));
  const without = simulate(setup({ played, outlook }), 500, 1);
  const withPr = simulate(setup({ played, outlook, playoffRatings }), 500, 1);
  assert.ok(without.teams.BOS.title / without.runs < 0.05, `rested outlook BOS should rarely win title: ${without.teams.BOS.title / without.runs}`);
  assert.ok(withPr.teams.BOS.title / withPr.runs > 0.85, `restored playoffRatings BOS should dominate title: ${withPr.teams.BOS.title / withPr.runs}`);
});
