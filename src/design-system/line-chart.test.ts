import { test } from "node:test";
import assert from "node:assert/strict";
import { leaderPath, multiSeasonTicks, seasonDateTicks, spreadLabels } from "./line-chart.ts";

test("spreadLabels separates overlapping labels by at least pitch while staying within plot bounds", () => {
  assert.deepEqual(spreadLabels([300, 100, 105], 20, 420), [300, 92.5, 112.5]);
  const nearBottom = spreadLabels([296, 298], 20, 300, 10);
  assert.ok(nearBottom[0] <= nearBottom[1] - 20 + 1e-6);
  assert.ok(nearBottom[1] <= 290 + 1e-6);
  const nearTop = spreadLabels([2, 4], 20, 300, 10);
  assert.ok(nearTop[0] >= 10 - 1e-6);
  assert.ok(nearTop[1] >= nearTop[0] + 20 - 1e-6);
});

test("seasonDateTicks produces MMM D dates ending on the last day for short seasons", () => {
  const days: string[] = [];
  for (let d = 20; d <= 31; d++) days.push(`2026-10-${String(d).padStart(2, "0")}`);
  for (let d = 1; d <= 30; d++) days.push(`2026-11-${String(d).padStart(2, "0")}`);
  for (let d = 1; d <= 16; d++) days.push(`2026-12-${String(d).padStart(2, "0")}`);
  const ticks = seasonDateTicks(days, 0.08);
  assert.ok(ticks.length >= 2 && ticks.length <= 5);
  assert.equal(ticks.at(-1)?.label, "Dec 16");
  assert.equal(ticks.at(-1)?.anchor, "end");
});

test("seasonDateTicks switches to month abbreviations on full seasons (> 60 days)", () => {
  const days = [
    "2025-10-21", "2025-11-01", "2025-12-01", "2026-01-01",
    "2026-02-01", "2026-03-01", "2026-04-01", "2026-05-01", "2026-06-15",
  ];
  const ticks = seasonDateTicks(days, 0.08);
  assert.ok(ticks.every((t) => /^[A-Z][a-z]{2}$/.test(t.label)), `expected short month labels, got ${ticks.map((t) => t.label)}`);
  assert.ok(ticks.length >= 3 && ticks.length <= 6);
});

test("multiSeasonTicks formats apostrophe years with 4px tick marks and steps at an even stride when crowded", () => {
  const ticks = multiSeasonTicks([
    { label: "2021–22", xPct: 0 },
    { label: "2022–23", xPct: 10 },
    { label: "2023–24", xPct: 20 },
    { label: "2024–25", xPct: 30 },
    { label: "2025–26", xPct: 40 },
    { label: "2026–27", xPct: 98 },
  ], 15);
  assert.deepEqual(
    ticks.map((t) => [t.label, t.tickMark]),
    [["’21", true], ["’23", true], ["’25", true]],
  );
});

test("leaderPath emits a flat horizontal line when unshifted and an elbow when shifted", () => {
  assert.equal(leaderPath(100, 100.3, 18), "M0,100.0H18");
  assert.equal(leaderPath(100, 120, 18), "M0,100.0L5,100.0L13,120.0L18,120.0");
});
