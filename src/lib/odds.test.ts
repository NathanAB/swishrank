import { test } from "node:test";
import assert from "node:assert/strict";
import {
  conferenceCuts,
  gameStakes,
  matchupOdds,
  oddsDay,
  parseHistory,
  teamOdds,
  toHistoryFile,
} from "./odds.ts";
import { simulate, type Setup } from "./project.ts";
import { CONFERENCES } from "./teams.ts";

const abbrs = [...CONFERENCES.East, ...CONFERENCES.West];
const ratings = Object.fromEntries(abbrs.map((a, i) => [a, 900 + 7 * i]));
const fixtures = abbrs.flatMap((h, i) =>
  abbrs
    .filter((_, j) => j !== i && (i + j) % 3 === 0)
    .map((a, k) => ({
      id: `${h}-${a}-${k}`,
      day: "2026-12-01",
      home: h,
      away: a,
      edge: 45,
    })),
);
const setup: Setup = {
  abbrs,
  played: [],
  home: 45,
  format: "play-in",
  today: "2026-11-01",
  drift: { tau: 60, walk: 20, playoff: 0.5 },
  outlook: Object.fromEntries(
    abbrs.map((a) => [a, [{ day: "2026-11-01", rating: ratings[a] }]]),
  ),
  fixtures,
};
const watch = fixtures.slice(0, 3).map((f) => f.id);
const p = simulate(setup, 2000, 3, watch);

test("a projection's odds add up: sixteen playoff teams, eight in round 2, four in conference finals, two in the Finals, one champion, four top-4 picks", () => {
  const odds = teamOdds(p);
  const sum = (f: (o: (typeof odds)[string]) => number) =>
    abbrs.reduce((s, a) => s + f(odds[a]), 0);
  assert.ok(Math.abs(sum((o) => o.playoffs) - 1600) < 2);
  assert.ok(Math.abs(sum((o) => o.round2) - 800) < 2);
  assert.ok(Math.abs(sum((o) => o.confFinals) - 400) < 2);
  assert.ok(Math.abs(sum((o) => o.finals) - 200) < 2);
  assert.ok(Math.abs(sum((o) => o.title) - 100) < 1);
  assert.ok(Math.abs(sum((o) => o.firstPick) - 100) < 1);
  assert.ok(Math.abs(sum((o) => o.top4Pick) - 400) < 2);
  for (const a of abbrs) {
    assert.ok(Math.abs(odds[a].seed.reduce((s, x) => s + x, 0) - 100) < 1, a);
    assert.ok(
      odds[a].winsLow <= odds[a].wins && odds[a].wins <= odds[a].winsHigh,
      a,
    );
  }
});

test("matchups, cutoffs and game stakes are well-formed", () => {
  const m = matchupOdds(p, ratings, 45);
  assert.ok(
    m.finals.length > 0 &&
      m.firstRound.East.length > 0 &&
      m.firstRound.West.length > 0,
  );
  assert.ok(m.finals[0].chance >= m.finals[m.finals.length - 1].chance);
  assert.ok(m.finals.every((x) => x.series > 0 && x.series < 100));
  const cuts = conferenceCuts(p);
  for (const c of ["East", "West"] as const) {
    assert.ok(
      cuts[c].top6.p25 <= cuts[c].top6.p50 &&
        cuts[c].top6.p50 <= cuts[c].top6.p75,
    );
    assert.ok(cuts[c].top6.p50 >= cuts[c].playIn.p50);
  }
  const st = gameStakes(p, abbrs, fixtures.slice(0, 3));
  assert.equal(Object.keys(st).length, 3);
  for (const s of Object.values(st)) {
    assert.ok(s.maxSwing >= 0);
    assert.ok(s.home.playoffsIfWin >= 0 && s.home.playoffsIfWin <= 100);
  }
});

test("a title race survives its file", () => {
  const days = [oddsDay("2026-10-31", p), oddsDay("2026-11-01", p)];
  const file = JSON.parse(JSON.stringify(toHistoryFile("2026-27", 2000, days)));
  assert.deepEqual(parseHistory(file, "2026-27"), days);
  assert.equal(parseHistory(undefined, "2026-27"), undefined);
  assert.throws(() =>
    parseHistory({ ...file, title: { BOS: [1] } }, "2026-27"),
  );
});
