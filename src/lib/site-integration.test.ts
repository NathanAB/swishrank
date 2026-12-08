import { test } from "node:test";
import assert from "node:assert/strict";
import players from "../data/players.json" with { type: "json" };
import { counted, EARLY, phi, PARAMS } from "./elo.ts";
import { ledger, minuteRows, seasonLedgers, walk } from "./ledger.ts";
import { matchupPreview } from "./matchup.ts";
import {
  allSeasons,
  currentSeason,
  seasonInputs,
  type SeasonView,
} from "./season.ts";
import { currentOdds, oddsHistory } from "./season-odds.ts";

// Consolidated integration test sharing one in-process allSeasons() computation across
// current-season odds, finished-season odds files, matchup previews, and team rating ledgers.

/** Names ESPN gives more than one athlete id, which can rightly show twice in a walk. */
const SHARED = new Set(
  Object.values(players).filter((n, i, all) => all.indexOf(n) !== i),
);

test("the season in progress has odds for every team, title race ending on today, and matchup gaps matching the model", () => {
  const season = currentSeason();
  const odds = currentOdds({ runs: 500, historyRuns: 100 });
  assert.ok(odds);
  assert.deepEqual(
    Object.keys(odds.teams).sort(),
    [...season.model.abbrs].sort(),
  );
  const total = Object.values(odds.teams).reduce((s, o) => s + o.playoffs, 0);
  assert.ok(Math.abs(total - 1600) < 4, `playoff places ${total}`);
  const last = odds.history[odds.history.length - 1];
  assert.equal(last.day, odds.day);
  for (const [a, o] of Object.entries(odds.teams))
    assert.equal(last.title[a], o.title);
  assert.ok(
    odds.history.every((d, i) => i === 0 || d.day > odds.history[i - 1].day),
  );
  assert.ok(
    odds.matchups.finals.length > 0 &&
      odds.matchups.firstRound.East.length > 0 &&
      odds.matchups.firstRound.West.length > 0,
  );
  assert.ok(odds.cuts.East.top6.p50 >= odds.cuts.East.playIn.p50);
  assert.ok(odds.cuts.West.top6.p50 >= odds.cuts.West.playIn.p50);

  const inputs = seasonInputs(season.id);
  for (const game of season.model.upcoming.slice(0, 6)) {
    const p = matchupPreview(season.model, inputs, undefined, game, {
      nameOf: (id) => `P${id}`,
      linkOf: () => undefined,
    });
    assert.ok(
      p && Math.abs(p.result.totalGap - season.model.gaps[game.id]) < 0.6,
      `gap agrees for ${game.id}`,
    );
  }
});

test("every finished season has its title race on file, through its regular season", () => {
  for (const season of allSeasons().filter((s) => !s.current)) {
    const race = oddsHistory(season);
    assert.ok(
      race && race.length > 100,
      `${season.id} has no title race in src/data/odds/ (npm run odds -- ${season.id})`,
    );
    assert.deepEqual(
      Object.keys(race[0].title).sort(),
      [...season.model.abbrs].sort(),
      season.id,
    );
  }
});

const expectedMargin = (p: number, widen: number) => {
  let lo = -20,
    hi = 20;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    if (phi(mid) < p) lo = mid;
    else hi = mid;
  }
  return ((lo + hi) / 2) * PARAMS.sigma * widen;
};

function surprises(season: SeasonView) {
  const played: Record<string, number> = Object.fromEntries(
    season.model.abbrs.map((a) => [a, 0]),
  );
  const out = new Map<string, { home: string; p: number; surprise: number }>();
  for (const { game, p } of season.model.results) {
    const widen =
      Math.min(played[game.home], played[game.away]) < EARLY.games
        ? EARLY.widen
        : 1;
    out.set(game.id, {
      home: game.home,
      p,
      surprise:
        counted(game.hs! - game.as!, PARAMS.margin) - expectedMargin(p, widen),
    });
    played[game.home]++;
    played[game.away]++;
  }
  return out;
}

test("2025-26 full-league ledgers keep walks exact, seed fading bounded, and on-court updates on game days", () => {
  const season = allSeasons().find((s) => s.id === "2025-26")!;
  const all = seasonLedgers(season);
  const gamesById = surprises(season);
  const add = (xs: { points: number }[]) =>
    xs.reduce((s, x) => s + x.points, 0);
  const FADING = 4;
  const AGAINST = 5;

  let rows = 0,
    games = 0,
    moved = 0,
    updates = 0;
  for (const [abbr, teamRows] of all) {
    const checkWalks = abbr === "OKC" || abbr === "LAL" || abbr === "BOS";
    for (const row of teamRows) {
      const at = `2025-26 ${abbr} ${row.day}`;
      assert.ok(Math.abs(row.seed) < FADING, `${at}: seed line is ${row.seed}`);
      if (!row.game) {
        assert.ok(
          Math.abs(row.court) < 1e-9,
          `${at}: on-court update ${row.court} on a day off`,
        );
      } else {
        games++;
        if (Math.abs(row.court) >= 0.5) moved++;
      }
      if (!checkWalks) continue;
      const w = walk(season, row);
      rows++;
      if (row.courtBy.length && w.parts.some((p) => p.key === "players"))
        updates++;
      const items = w.parts
        .filter((p) => p.key === "players")
        .flatMap((p) =>
          p.lines.flatMap((l) =>
            l.kind === "group"
              ? [
                  ...l.items,
                  {
                    kind: "unlisted",
                    points:
                      l.points - l.items.reduce((s, x) => s + x.points, 0),
                  },
                ]
              : [l],
          ),
        );
      const listed =
        add(row.box) + add(row.former) + add(row.players) + row.court;
      assert.ok(
        Math.abs(
          items.reduce((s, x) => s + x.points, 0) -
            (w.parts.some((p) => p.key === "players") ? listed : 0),
        ) < 1e-6,
        `${at}: players lines carry total`,
      );
      assert.equal(
        w.whole.result + w.whole.players,
        row.change,
        `${at}: parts add up`,
      );
      for (const part of w.parts)
        assert.equal(
          part.lines.reduce((s, l) => s + l.whole, 0),
          part.whole,
          `${at}: ${part.label}`,
        );
      const groups = w.parts.flatMap((p) =>
        p.lines.flatMap((l) => (l.kind === "group" ? l.items : [])),
      );
      assert.deepEqual(
        groups.filter((x) => Math.abs(x.points) >= 0.95).map((x) => x.name),
        [],
        `${at}: nothing under a point reads 1.0+`,
      );
      const names = w.parts
        .flatMap((p) =>
          p.lines.flatMap((l) => (l.kind === "group" ? l.items : [l])),
        )
        .filter((x) => x.kind === "player")
        .map((x) => x.name);
      assert.deepEqual(
        names.filter((n, i) => names.indexOf(n) !== i && !SHARED.has(n)),
        [],
        `${at}: no duplicate player`,
      );
      if (row.game) {
        const { home, p, surprise } = gamesById.get(row.game.id)!;
        const sign = home === abbr ? 1 : -1;
        const sideSurprise = sign * surprise;
        const chance = home === abbr ? p : 1 - p;
        const result = w.parts[0];
        assert.equal(result?.key, "result", `${at}: opens on Result`);
        const { phrase } = result.lines[0] as { phrase: string };
        const won = row.game.won;
        const fits = phrase.endsWith("despite being favored")
          ? !won && chance > 0.5
          : phrase.endsWith("despite being the underdog")
            ? won && chance < 0.5
            : phrase.includes("and by more than expected")
              ? won
                ? sideSurprise > 0
                : sideSurprise < 0
              : phrase.includes("but by less than expected")
                ? won
                  ? sideSurprise < 0
                  : sideSurprise > 0
                : false;
        assert.ok(fits, `${at}: "${phrase}"`);
        assert.ok(
          sideSurprise > 0
            ? w.whole.result >= -AGAINST
            : w.whole.result <= AGAINST,
          `${at}: Result ${w.whole.result}`,
        );
      }
    }
  }
  assert.ok(rows > 250 && updates > 20 && games > 2600 && moved > games / 2);

  // Also verify current-season ledger walks add up cleanly on one team.
  const cur = currentSeason();
  for (const row of ledger(cur, cur.model.abbrs[0])) {
    const w = walk(cur, row);
    assert.equal(w.whole.result + w.whole.players, row.change);
  }
});

test("minutes that change hands are credited to whoever caused the trade, a sitter never gains, and the rows still add up", () => {
  const m = (
    athlete: number,
    before: number,
    after: number,
    value: number,
    sat = false,
  ) => ({
    athlete,
    before: before / 48,
    after: after / 48,
    value,
    gap: 0,
    sat,
  });
  const changes = [
    m(1, 20, 10, -40, true),
    m(2, 10, 18, -60),
    m(3, 30, 32, 20),
    m(4, 30, 27, 10),
    m(5, 0, 3, -50),
  ];
  const rows = minuteRows(changes);
  const total = changes.reduce((s, c) => s + (c.after - c.before) * c.value, 0);
  assert.ok(
    Math.abs([...rows.values()].reduce((s, r) => s + r.points, 0) - total) <
      1e-9,
    "the rows add up to the rotation's change",
  );
  const ones =
    (10 / 48) * (8 / 13) * (-60 + 40) + (10 / 48) * (3 / 13) * (-50 + 40);
  assert.ok(Math.abs(rows.get(1)!.points - ones) < 1e-9);
  assert.ok(
    Math.abs(
      rows.get(3)!.points -
        ((10 / 48) * (2 / 13) * 60 + (3 / 48) * (2 / 13) * 10 * 0.5),
    ) < 1e-9,
  );
  const low = minuteRows([m(1, 20, 10, -60, true), m(2, 20, 30, 0)]);
  assert.equal(low.get(1)!.points, 0);
  assert.ok(Math.abs(low.get(2)!.points - (10 / 48) * 60) < 1e-9);
  const leaving = minuteRows([
    { athlete: 9, before: 0.5, after: 0, value: 30, gap: -10, sat: false },
    { athlete: 1, before: 4.5, after: 5, value: 0, gap: 0, sat: false },
  ]);
  assert.equal(leaving.get(9)!.backups, -10);
  const fading = minuteRows([
    { athlete: 9, before: 0, after: 0, value: 30, gap: 2, sat: false },
    { athlete: 1, before: 4, after: 4.5, value: 0, gap: 0, sat: false },
    { athlete: 2, before: 1, after: 0.5, value: 0, gap: 0, sat: false },
  ]);
  assert.equal(fading.get(9)!.points, 0);
  assert.equal(fading.get(1)!.points, 2);
});
