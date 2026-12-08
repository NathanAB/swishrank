import { test } from "node:test";
import assert from "node:assert/strict";
import { careerTimeline, fitAxis, GAP_BREAK, nearestIndex, SUMMER_GAP, teamLabels } from "./player-plot.ts";
import { textWidth } from "./text-width.ts";

test("the rating axis fits his line closely, on round ticks", () => {
  // 115 to 126 with a point of room either side: 114 to 127, on fives.
  assert.deepEqual(fitAxis(115, 126), { lo: 110, hi: 130, step: 5, ticks: [110, 115, 120, 125, 130] });
  // A negative line keeps its own range rather than reaching up to zero.
  assert.deepEqual(fitAxis(-15.2, -10.4), { lo: -18, hi: -8, step: 2, ticks: [-18, -16, -14, -12, -10, -8] });
});

test("a team's name sits after its start, is left out where it would run into the last, and never runs past the plot", () => {
  const marks = [{ x: 34, text: "Pistons" }, { x: 40, text: "Clippers" }, { x: 300, text: "Cavaliers" }, { x: 990, text: "Knicks" }];
  const at = teamLabels(marks, 34, 1000, 11);
  assert.deepEqual(at.slice(0, 3), [34, null, 304]);
  assert.ok(Math.abs(at[3]! + textWidth("Knicks") * 11 - 1000) < 1e-9, "the last ends at the plot's right edge");
  assert.deepEqual(teamLabels([{ x: 34, text: "Pistons" }], 34, 60, 11), [null], "a name wider than the plot is left out");
});

test("careerTimeline scales seasons by calendar days and preserves missed seasons in between", () => {
  const seasons = [
    { label: "2023–24", from: "2023-10-20", to: "2024-06-16" }, // 240 days
    { label: "2024–25", from: "2024-10-20", to: "2025-06-17" }, // 240 days (missed)
    { label: "2025–26", from: "2025-10-20", to: "2025-12-08" }, // 49 days (current, daily)
  ];
  const tl = careerTimeline(
    ["2023-10-27", "2024-06-16", "2025-10-20", "2025-10-21", "2025-12-08"],
    seasons,
    "career",
  );
  // First sample sits 7 days into 2023–24, so lo starts at 7 (no dead space on the left).
  assert.equal(tl.lo, 7);
  // 2023–24 ends at 240, +10 summer = 250; 2024–25 runs 250..490, +10 summer = 500; 2025–26 runs 500..549.
  assert.deepEqual(tl.at, [7, 240, 500, 501, 549]);
  assert.equal(tl.span, 542);
  assert.ok(tl.at[2] - tl.at[1] > GAP_BREAK, "missing a full season exceeds the line-break threshold");
  assert.deepEqual(tl.seasons, [
    { label: "2023–24", from: 7, to: 250 },
    { label: "2024–25", from: 250, to: 500 },
    { label: "2025–26", from: 500, to: 549 },
  ]);
  // The 49-day current season takes 49/542 (~9%), even with daily samples, not 3/5 (60%).
  const currentShare = (tl.seasons[2].to - tl.seasons[2].from) / tl.span;
  assert.ok(currentShare < 0.1, `current 49-day season share should stay proportional (got ${currentShare})`);
  assert.equal(SUMMER_GAP, 10);
});

test("careerTimeline in season mode uses real days with no season bands, and nearestIndex snaps across gaps", () => {
  const seasons = [{ label: "2026–27", from: "2026-10-19", to: "2026-12-07" }];
  const tl = careerTimeline(["2026-10-19", "2026-10-21", "2026-10-28"], seasons, "season");
  assert.deepEqual(tl, { at: [0, 2, 9], lo: 0, span: 9, seasons: [] });
  assert.equal(nearestIndex([0, 240, 500, 549], 360), 1);
  assert.equal(nearestIndex([0, 240, 500, 549], 380), 2);
});
