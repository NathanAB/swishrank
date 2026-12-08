import { test } from "node:test";
import assert from "node:assert/strict";
import {
  drawLottery,
  exactPickMatrix,
  LOTTERY_WEIGHTS,
  slotOdds,
} from "./lottery.ts";
import { generator } from "./project.ts";

test("exactPickMatrix reproduces official NBA lottery probabilities and forms a doubly stochastic matrix", () => {
  const m = exactPickMatrix(LOTTERY_WEIGHTS);
  assert.equal(m.length, 14);
  for (let i = 0; i < 14; i++) {
    const rowSum = m[i].reduce((s, p) => s + p, 0);
    const colSum = m.reduce((s, row) => s + row[i], 0);
    assert.ok(Math.abs(rowSum - 1) < 1e-9, `row ${i} sum ${rowSum}`);
    assert.ok(Math.abs(colSum - 1) < 1e-9, `col ${i} sum ${colSum}`);
  }
  const odds = slotOdds(LOTTERY_WEIGHTS);
  // Seed 1: 14.0% #1, 52.1% Top 4, 47.9% #5, 0% #6+
  assert.equal(odds[0].first, 14.0);
  assert.equal(odds[0].top4, 52.1);
  assert.ok(Math.abs(m[0][4] * 100 - 47.9) < 0.1);
  assert.equal(m[0][5], 0);
  // Seed 14: 0.5% #1, 2.4% Top 4, 97.6% #14
  assert.equal(odds[13].first, 0.5);
  assert.equal(odds[13].top4, 2.4);
  assert.ok(Math.abs(m[13][13] * 100 - 97.6) < 0.1);
});

test("drawLottery produces a valid 14-team permutation with exact delta and post-pick-4 seed ordering", () => {
  const seeds = Array.from({ length: 14 }, (_, i) => ({
    seed: i + 1,
    abbr: `T${i + 1}`,
  }));
  const rng = generator(42);
  const res = drawLottery(seeds, rng.next);
  assert.equal(res.length, 14);
  assert.equal(new Set(res.map((r) => r.entry.abbr)).size, 14);
  assert.equal(res.filter((r) => r.drawn).length, 4);
  // Picks 5..14 must be in strictly ascending pre-lottery seed order
  for (let i = 4; i < 13; i++) {
    assert.ok(res[i].entry.seed < res[i + 1].entry.seed);
  }
  for (const r of res) {
    assert.equal(r.delta, r.entry.seed - r.pick);
  }
});
