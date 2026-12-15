import { test } from "node:test";
import assert from "node:assert/strict";
import { posFromShares, roleFromShares, V7_BOX, v7BoxRatings, v7BoxRatingsContinue, v7BoxRatingsPrefix, type WeightSeason } from "./box-weights.ts";
import type { Game } from "./elo.ts";
import type { BoxLine, SeasonBox } from "./players.ts";
import type { SeasonStints } from "./stints.ts";

const team = (name: string) => ({ name, short: name, color: "000000", alternateColor: "ffffff" });

test("posFromShares maps guard and center stat shares cleanly into [0, 1]", () => {
  const pg = posFromShares(0.08, 0.25, 0.15, 0.42, 0.03);
  const c = posFromShares(0.34, 0.08, 0.24, 0.08, 0.45);
  assert.ok(pg >= 0 && pg < 0.2, `PG proxy should be near 0, got ${pg}`);
  assert.ok(c > 0.8 && c <= 1, `C proxy should be near 1, got ${c}`);
});

test("roleFromShares distinguishes primary creators from off-ball finishers in [0, 1]", () => {
  const creator = roleFromShares(0.38, 0.30);
  const finisher = roleFromShares(0.06, 0.14);
  assert.ok(creator > 0.8 && creator <= 1, `creator should be near 1, got ${creator}`);
  assert.ok(finisher >= 0 && finisher < 0.15, `finisher should be near 0, got ${finisher}`);
});

test("v7BoxRatings fits per-100 era-centered weights cleanly and uses zero look-ahead", () => {
  // Four teams (20 players, >13 unregularized features) with linearly independent stat profiles and 15 games each (720 min >= 500).
  const abbrs = ["A", "B", "C", "D"] as const;
  let seed = 42;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const profiles = Array.from({ length: 20 }, (_, i) => {
    const fgm = 3 + Math.floor(rand() * 8);
    const fga = fgm + 3 + Math.floor(rand() * 8);
    const ftm = 1 + Math.floor(rand() * 6);
    const fta = ftm + Math.floor(rand() * 3);
    const pts = 2 * fgm + ftm + Math.floor(rand() * 4);
    const oreb = Math.floor(rand() * 4);
    const dreb = 2 + Math.floor(rand() * 8);
    const ast = 1 + Math.floor(rand() * 8);
    const stl = Math.floor(rand() * 3);
    const blk = Math.floor(rand() * 3);
    const tov = 1 + Math.floor(rand() * 4);
    const pf = 1 + Math.floor(rand() * 4);
    return { id: i + 1, stats: [pts, fgm, fga, ftm, fta, oreb, dreb, ast, stl, blk, tov, pf] };
  });

  const makeSeason = (season: string, year: number, ptsBoost: number): WeightSeason => {
    const games: Game[] = [];
    const boxGames: SeasonBox["games"] = {};
    const stintGames: SeasonStints["games"] = {};
    const pairs: [typeof abbrs[number], typeof abbrs[number]][] = [["A", "B"], ["C", "D"], ["A", "C"], ["B", "D"], ["A", "D"], ["B", "C"]];
    for (let i = 0; i < 30; i++) {
      const [h, a] = pairs[i % pairs.length];
      const hi = abbrs.indexOf(h), ai = abbrs.indexOf(a);
      const id = `${season}-g${i + 1}`;
      const day = `${year}-11-${String(1 + Math.floor(i / 2)).padStart(2, "0")}`;
      const hs = 100 + (3 - hi) * 4, as = 100 + (3 - ai) * 4;
      games.push({ id, t: `${day}T23:00Z`, home: h, away: a, hs, as, final: true, neutral: false, note: null });
      const side = (ti: number): BoxLine[] =>
        profiles.slice(ti * 5, ti * 5 + 5).map((p) => [p.id, 48, p.stats[0] + ptsBoost, ...p.stats.slice(1)] as BoxLine);
      boxGames[id] = { [h]: side(hi), [a]: side(ai) };
      const hp = profiles.slice(hi * 5, hi * 5 + 5).map((p) => p.id);
      const ap = profiles.slice(ai * 5, ai * 5 + 5).map((p) => p.id);
      stintGames[id] = [[hp, ap, 2880, hs, as, 30, 10, 30, 10]];
    }
    return {
      data: { season, teams: Object.fromEntries(abbrs.map((k) => [k, team(k)])), games },
      box: { season, games: boxGames },
      stints: { season, games: stintGames },
    };
  };

  const s1 = makeSeason("2024-25", 2024, 0);
  const s2 = makeSeason("2025-26", 2025, 4);
  const out = v7BoxRatings([s1, s2], {}, V7_BOX);
  const r2 = out.get("2025-26")!;
  assert.equal(r2.athletes.length, 20);
  const last = r2.after.get("2025-11-15")!;
  const mean = last.reduce((s, x) => s + x, 0) / last.length;
  assert.ok(Math.abs(mean) < 1e-6, `expected minutes-weighted mean ~0, got ${mean}`);
  assert.ok(last.every((x) => Number.isFinite(x)), "every rating is finite");

  // Zero look-ahead: changing the last game of s2 must not change day 1's snapshot.
  const lastId = "2025-26-g30";
  const s2Mod: WeightSeason = {
    ...s2,
    box: {
      ...s2.box,
      games: {
        ...s2.box.games,
        [lastId]: {
          ...s2.box.games[lastId],
          B: [[6, 48, 80, 30, 35, 10, 10, 5, 10, 15, 5, 5, 0, 0], ...s2.box.games[lastId].B!.slice(1)],
        },
      },
    },
  };
  const outMod = v7BoxRatings([s1, s2Mod], {}, V7_BOX).get("2025-26")!;
  assert.deepEqual(outMod.after.get("2025-11-01"), r2.after.get("2025-11-01"), "later game must not affect earlier day");

  // Prefix + continue matches full v7BoxRatings bit-for-bit with V7_BOX (240d half-life, 500 pseudo-minutes).
  const prefix = v7BoxRatingsPrefix([s1], {}, V7_BOX);
  const cont = v7BoxRatingsContinue(prefix, s2, undefined, {}, V7_BOX);
  assert.deepEqual(cont.start, r2.start, "continue start matches full");
  assert.deepEqual(cont.after.get("2025-11-15"), last, "continue final day matches full");

  // Spec overrides (halfLife and pseudoMinutes) change ratings as expected.
  const slow = v7BoxRatings([s1, s2], {}, { ...V7_BOX, halfLife: 365, pseudoMinutes: 400 }).get("2025-26")!.after.get("2025-11-15")!;
  assert.notDeepEqual(slow, last, "different halfLife/pseudoMinutes produces distinct ratings");
});
