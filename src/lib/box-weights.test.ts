import { test } from "node:test";
import assert from "node:assert/strict";
import { deserialize, serialize } from "node:v8";
import { plusMinus, posFromShares, roleFromShares, V7_BOX, V8_BOX, v7BoxRatings, v7BoxRatingsContinue, v7BoxRatingsPrefix, type WeightSeason } from "./box-weights.ts";
import { yearsSinceDraft, type DraftFile } from "./draft.ts";
import type { Game } from "./elo.ts";
import { onCourtRatings, onCourtWalk, type OnCourtRule } from "./on-court.ts";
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

test("yearsSinceDraft returns seasons elapsed for drafted players and null for undrafted or unknown players", () => {
  const draft: DraftFile = { 1: [2025, 1, 5], 2: [2012, 1, 10], 3: 0 };
  assert.equal(yearsSinceDraft(draft, 1, "2025-26"), 0);
  assert.equal(yearsSinceDraft(draft, 2, "2025-26"), 13);
  assert.equal(yearsSinceDraft(draft, 3, "2025-26"), null);
  assert.equal(yearsSinceDraft(draft, 999, "2025-26"), null);
});

test("V8_BOX career-age curve fits strictly from earlier stints, shifts rookies and 10+ yr vets, centers to zero, and preserves prefix/continue parity", () => {
  const abbrs = ["A", "B", "C", "D"] as const;
  let seed = 7;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  // Give Teams A and B identical box-score profiles (high stats), and Teams C and D identical box-score profiles (lower stats),
  // so box weights learn the A/B vs C/D stat gap (positive slope beta[1] > 0.2), while rookies (Team B) and 10+ yr vets (Team C)
  // underperform their box profiles in actual stints.
  const baseProfiles = Array.from({ length: 10 }, (_, i) => {
    const hi = i < 5;
    const fgm = (hi ? 7 : 3) + Math.floor(rand() * 4);
    const fga = fgm + 4 + Math.floor(rand() * 4);
    const ftm = (hi ? 4 : 1) + Math.floor(rand() * 3);
    const fta = ftm + Math.floor(rand() * 2);
    const pts = 2 * fgm + ftm + Math.floor(rand() * 3);
    const oreb = Math.floor(rand() * 4);
    const dreb = (hi ? 5 : 2) + Math.floor(rand() * 4);
    const ast = (hi ? 5 : 1) + Math.floor(rand() * 4);
    const stl = Math.floor(rand() * 3);
    const blk = Math.floor(rand() * 3);
    const tov = 1 + Math.floor(rand() * 3);
    const pf = 1 + Math.floor(rand() * 3);
    return [pts, fgm, fga, ftm, fta, oreb, dreb, ast, stl, blk, tov, pf];
  });
  // Team A (1..5) and Team B (6..10) share high-box profiles; Team C (11..15) and Team D (16..20) share lower-box profiles.
  const profiles = Array.from({ length: 20 }, (_, i) => ({
    id: i + 1,
    stats: baseProfiles[i < 10 ? i % 5 : 5 + (i % 5)],
  }));

  // Draft map:
  // - Players 1..5 (Team A): prime players drafted 2020 (yr=4 in 2024-25, yr=5 in 2025-26)
  // - Players 6..10 (Team B): rookies in 2024-25 (drafted 2024)
  // - Players 11..15 (Team C): older veterans drafted 2010 (yr=14 in 2024-25, yr=15 in 2025-26)
  // - Players 16..18 (Team D): rookies in 2025-26 (drafted 2025); Players 19..20 (Team D): undrafted (0)
  const draft: DraftFile = {
    1: [2020, 1, 10], 2: [2020, 1, 11], 3: [2020, 1, 12], 4: [2020, 1, 13], 5: [2020, 1, 14],
    6: [2024, 1, 10], 7: [2024, 1, 11], 8: [2024, 1, 12], 9: [2024, 1, 13], 10: [2024, 1, 14],
    11: [2010, 1, 10], 12: [2010, 1, 11], 13: [2010, 1, 12], 14: [2010, 1, 13], 15: [2010, 1, 14],
    16: [2025, 1, 10], 17: [2025, 1, 11], 18: [2025, 1, 12], 19: 0, 20: 0,
  };

  // Season 1 scores: high-box prime A (118) > lower-box D (106), while high-box rookies B (104) and lower-box vets C (92)
  // each trail their box-identical peers by 14 points.
  const makeSeason = (season: string, year: number, scoresByTeam: Record<typeof abbrs[number], number>): WeightSeason => {
    const games: Game[] = [];
    const boxGames: SeasonBox["games"] = {};
    const stintGames: SeasonStints["games"] = {};
    const pairs: [typeof abbrs[number], typeof abbrs[number]][] = [["A", "B"], ["C", "D"], ["A", "C"], ["B", "D"], ["A", "D"], ["B", "C"]];
    for (let i = 0; i < 36; i++) {
      const [h, a] = pairs[i % pairs.length];
      const hi = abbrs.indexOf(h), ai = abbrs.indexOf(a);
      const id = `${season}-g${i + 1}`;
      const day = `${year}-11-${String(1 + Math.floor(i / 2)).padStart(2, "0")}`;
      const hs = scoresByTeam[h], as = scoresByTeam[a];
      games.push({ id, t: `${day}T23:00Z`, home: h, away: a, hs, as, final: true, neutral: false, note: null });
      const side = (ti: number): BoxLine[] =>
        profiles.slice(ti * 5, ti * 5 + 5).map((p) => [p.id, 48, ...p.stats] as BoxLine);
      boxGames[id] = { [h]: side(hi), [a]: side(ai) };
      stintGames[id] = [[profiles.slice(hi * 5, hi * 5 + 5).map((p) => p.id), profiles.slice(ai * 5, ai * 5 + 5).map((p) => p.id), 2880, hs, as, 30, 10, 30, 10]];
    }
    return {
      data: { season, teams: Object.fromEntries(abbrs.map((k) => [k, team(k)])), games },
      box: { season, games: boxGames },
      stints: { season, games: stintGames },
    };
  };

  const s1 = makeSeason("2024-25", 2024, { A: 118, B: 104, C: 92, D: 106 });
  const s2 = makeSeason("2025-26", 2025, { A: 110, B: 105, C: 100, D: 105 });
  const spec = { ...V8_BOX, ageCurve: { vetFrom: 9, ridge: 100 } }; // low ridge so small synthetic sample shows clear shifts

  const v7Out = v7BoxRatings([s1, s2], draft, V7_BOX);
  const v8Out = v7BoxRatings([s1, s2], draft, spec);

  // Season 1 has no earlier stints, so V8 matches V7 identically.
  assert.deepEqual(v8Out.get("2024-25")!.after.get("2024-11-18"), v7Out.get("2024-25")!.after.get("2024-11-18"), "first season has zero age shift");

  // Season 2: rookies (16..18, yr=0) and older vets (11..15, yr=15) shift downward vs prime (1..5) and undrafted (19..20).
  const r2v7 = v7Out.get("2025-26")!;
  const r2v8 = v8Out.get("2025-26")!;
  const dLast = "2025-11-18";
  const delta = (id: number) => {
    const j = r2v8.athletes.indexOf(id);
    return r2v8.after.get(dLast)![j] - r2v7.after.get(dLast)![j];
  };
  assert.ok(delta(16) < delta(1), `rookie 16 (${delta(16)}) should shift down relative to prime 1 (${delta(1)})`);
  assert.ok(delta(11) < delta(1), `vet 11 (${delta(11)}) should shift down relative to prime 1 (${delta(1)})`);
  assert.ok(Math.abs(delta(19) - delta(1)) < 1e-9, `undrafted 19 (${delta(19)}) and prime 1 (${delta(1)}) share 0 raw age shift`);

  // Minutes-weighted mean stays 0 on every day.
  const lastVec = r2v8.after.get(dLast)!;
  const mean = lastVec.reduce((s, x) => s + x, 0) / lastVec.length;
  assert.ok(Math.abs(mean) < 1e-6, `expected mean ~0, got ${mean}`);

  // Prefix + continue matches full v7BoxRatings bit-for-bit with ageCurve enabled.
  const prefix = v7BoxRatingsPrefix([s1], draft, spec);
  assert.ok(prefix.nextAgeCoefs[0] < 0 && prefix.nextAgeCoefs[1] < 0, `expected negative rookie & vet coefs, got ${prefix.nextAgeCoefs}`);
  const cont = v7BoxRatingsContinue(prefix, s2, undefined, draft, spec);
  assert.deepEqual(cont.start, r2v8.start, "V8 continue start matches full bit-for-bit");
  assert.deepEqual(cont.after.get(dLast), lastVec, "V8 continue final day matches full bit-for-bit");

  // All-neutral prior season (M[0][0] === 0 before home ridge) still fits non-zero career-age coefficients and preserves prefix/continue parity.
  const s1Neutral: WeightSeason = { ...s1, data: { ...s1.data, games: s1.data.games.map((g) => ({ ...g, neutral: true })) } };
  const neutralPrefix = v7BoxRatingsPrefix([s1Neutral], draft, spec);
  assert.ok(neutralPrefix.nextAgeCoefs.every((x) => Number.isFinite(x)), `expected finite coefs, got ${neutralPrefix.nextAgeCoefs}`);
  assert.ok(
    neutralPrefix.nextAgeCoefs[0] < -0.5 && neutralPrefix.nextAgeCoefs[1] < -0.1,
    `all-neutral season must fit non-zero negative rookie & vet coefs, got ${neutralPrefix.nextAgeCoefs}`,
  );
  const neutralFull = v7BoxRatings([s1Neutral, s2], draft, spec).get("2025-26")!;
  const neutralCont = v7BoxRatingsContinue(neutralPrefix, s2, undefined, draft, spec);
  assert.deepEqual(neutralCont.start, neutralFull.start, "all-neutral continue start matches full bit-for-bit");
  assert.deepEqual(neutralCont.after.get(dLast), neutralFull.after.get(dLast), "all-neutral continue final day matches full bit-for-bit");
});

test("v7BoxRatings + onCourtWalk seal stint-before-box look-ahead for rookies, top-3 picks, and veterans with zero diff and v8.serialize prefix parity", () => {
  const abbrs = ["A", "B", "C", "D"] as const;
  let seed = 19;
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
  // Extra players who only get a box score on the LAST day of s2 (after playing stints on day 1 of s2):
  // - 21: regular rookie (drafted 2025, pick 15)
  // - 22: top-3 draft pick rookie (drafted 2025, pick 2)
  // - 20: veteran from s1 (drafted 2010, yr=15 > vetFrom) omitted from s2 box scores until day 15
  const draft: DraftFile = {
    1: [2020, 1, 10], 2: [2020, 1, 11], 3: [2020, 1, 12], 4: [2020, 1, 13], 5: [2020, 1, 14],
    6: [2024, 1, 10], 7: [2024, 1, 11], 8: [2024, 1, 12], 9: [2024, 1, 13], 10: [2024, 1, 14],
    11: [2010, 1, 10], 12: [2010, 1, 11], 13: [2010, 1, 12], 14: [2010, 1, 13], 15: [2010, 1, 14],
    20: [2010, 1, 8],
    21: [2025, 1, 15],
    22: [2025, 1, 2],
  };

  const pairs: [typeof abbrs[number], typeof abbrs[number]][] = [["A", "B"], ["C", "D"], ["A", "C"], ["B", "D"], ["A", "D"], ["B", "C"]];
  const buildSeason = (season: string, year: number, hideLateBox: boolean): WeightSeason => {
    const games: Game[] = [];
    const boxGames: SeasonBox["games"] = {};
    const stintGames: SeasonStints["games"] = {};
    for (let i = 0; i < 30; i++) {
      const [h, a] = pairs[i % pairs.length];
      const hi = abbrs.indexOf(h), ai = abbrs.indexOf(a);
      const id = `${season}-g${i + 1}`;
      const day = `${year}-11-${String(1 + Math.floor(i / 2)).padStart(2, "0")}`;
      const hs = 100 + (3 - hi) * 4, as = 100 + (3 - ai) * 4;
      games.push({ id, t: `${day}T23:00Z`, home: h, away: a, hs, as, final: true, neutral: false, note: null });
      const side = (ti: number): BoxLine[] => {
        const base = profiles.slice(ti * 5, ti * 5 + 5)
          // In s2, veteran 20 (on Team D, ti === 3, whose last game is i === 28 on day 15) only logs a box score on day 15 when !hideLateBox.
          .filter((p) => !(season === "2025-26" && p.id === 20 && (i < 28 || hideLateBox)))
          .map((p) => [p.id, 48, ...p.stats] as BoxLine);
        if (season === "2025-26" && i === 29 && !hideLateBox && ti === 1) {
          base.push([21, 12, ...profiles[0].stats] as BoxLine, [22, 12, ...profiles[1].stats] as BoxLine);
        }
        return base;
      };
      boxGames[id] = { [h]: side(hi), [a]: side(ai) };
      const hp = profiles.slice(hi * 5, hi * 5 + 5).map((p) => p.id);
      const ap = profiles.slice(ai * 5, ai * 5 + 5).map((p) => p.id);
      stintGames[id] = [[hp, ap, 2880, hs, as, 30, 10, 30, 10]];
      // On day 1 of s2 (g1), rookie 21, top-3 pick 22, and veteran 20 all play stints before any s2 box score.
      if (season === "2025-26" && i === 0) {
        stintGames[id].push(
          [[21, 2, 3, 4, 5], ap, 576, 20, 22, 5, 2, 5, 2],
          [[22, 2, 3, 4, 5], ap, 576, 24, 18, 5, 2, 5, 2],
          [[20, 2, 3, 4, 5], ap, 576, 19, 21, 5, 2, 5, 2],
        );
      }
    }
    return {
      data: { season, teams: Object.fromEntries(abbrs.map((k) => [k, team(k)])), games },
      box: { season, games: boxGames },
      stints: { season, games: stintGames },
    };
  };

  const s1 = buildSeason("2024-25", 2024, false);
  const s2Full = buildSeason("2025-26", 2025, false);
  const s2Cut = buildSeason("2025-26", 2025, true);
  const spec = { ...V8_BOX, ageCurve: { vetFrom: 9, ridge: 100 } };
  const rule: OnCourtRule = { ridge: 300, halfLife: 365, boxPrior: 1.5, refitEvery: 1 };

  const boxFull = v7BoxRatings([s1, s2Full], draft, spec);
  const boxCut = v7BoxRatings([s1, s2Cut], draft, spec);
  const ocFull = onCourtRatings([s1, s2Full], boxFull, rule).get("2025-26")!;
  const ocCut = onCourtRatings([s1, s2Cut], boxCut, rule).get("2025-26")!;

  assert.ok(boxFull.get("2025-26")!.athletes.includes(20) && boxFull.get("2025-26")!.athletes.includes(21) && boxFull.get("2025-26")!.athletes.includes(22));
  assert.ok(!boxCut.get("2025-26")!.athletes.includes(20) && !boxCut.get("2025-26")!.athletes.includes(21) && !boxCut.get("2025-26")!.athletes.includes(22));

  // Every day strictly before day 15 must match bit-for-bit across all 19 common box athletes.
  const common = boxCut.get("2025-26")!.athletes;
  const fullIdx = new Map(boxFull.get("2025-26")!.athletes.map((a, i) => [a, i]));
  for (const [day, cutVec] of ocCut.after) {
    if (day >= "2025-11-15") continue;
    const fullVec = ocFull.after.get(day)!;
    let maxDiff = 0;
    for (let j = 0; j < common.length; j++) {
      maxDiff = Math.max(maxDiff, Math.abs(cutVec[j] - fullVec[fullIdx.get(common[j])!]));
    }
    assert.equal(maxDiff, 0, `${day}: truncated and full on-court residuals must match bit-for-bit`);
  }

  // Prefix + v8.serialize/deserialize round-trip + continue must match full recomputation with maxAbsDiff === 0.
  const prefix = v7BoxRatingsPrefix([s1], draft, spec);
  const walk = onCourtWalk(rule);
  walk.next(s1, prefix.ratings.get("2024-25")!);
  const restored = deserialize(serialize({ prefix, state: walk.snapshot() })) as { prefix: typeof prefix; state: ReturnType<typeof walk.snapshot> };
  const contBox = v7BoxRatingsContinue(restored.prefix, s2Cut, undefined, draft, spec);
  const contOc = onCourtWalk(rule, restored.state).next(s2Cut, contBox);
  assert.deepEqual(contBox.start, boxCut.get("2025-26")!.start);
  assert.deepEqual(contOc.start, ocCut.start);
  for (const [day, v] of ocCut.after) {
    assert.deepEqual(contBox.after.get(day), boxCut.get("2025-26")!.after.get(day), `box ${day}`);
    assert.deepEqual(contOc.after.get(day), v, `onCourt ${day}`);
  }
});

test("plusMinus omits the home-court intercept on neutral-site stints", () => {
  // Non-neutral game establishes +100 pts/100 home court; neutral game pits G3 (designated home) vs G4 with +100 margin.
  // With neutral home column = 0, G3 gets +5 and G4 gets -5 (at w=10, ridge=100), untouched by the +100 home intercept.
  const g1 = [1, 2, 3, 4, 5], g2 = [6, 7, 8, 9, 10], g3 = [11, 12, 13, 14, 15], g4 = [16, 17, 18, 19, 20];
  const games: Game[] = [
    { id: "h", t: "2024-11-01T23:00Z", home: "A", away: "B", hs: 114, as: 100, final: true, neutral: false, note: null },
    { id: "n", t: "2024-11-02T23:00Z", home: "A", away: "B", hs: 110, as: 100, final: true, neutral: true, note: null },
  ];
  const season: WeightSeason = {
    data: { season: "2024-25", teams: { A: team("A"), B: team("B") }, games },
    box: { season: "2024-25", games: {} },
    stints: {
      season: "2024-25",
      games: {
        h: [[g1, g2, 288, 34, 20, 0, 0, 0, 0], [g2, g1, 288, 26, 20, 0, 0, 0, 0]],
        n: [[g3, g4, 288, 30, 20, 0, 0, 0, 0]],
      },
    },
  };
  const pm = plusMinus([season], 100);
  for (const a of g1) assert.ok(Math.abs(pm.get(a)!.value - 8 / 3) < 1e-6, `g1 player ${a}: ${pm.get(a)!.value}`);
  for (const a of g3) assert.ok(Math.abs(pm.get(a)!.value - 5) < 1e-6, `neutral g3 player ${a}: ${pm.get(a)!.value}`);
  for (const a of g4) assert.ok(Math.abs(pm.get(a)!.value - -5) < 1e-6, `neutral g4 player ${a}: ${pm.get(a)!.value}`);
});
