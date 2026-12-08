import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clearOfMark,
  dateTicks,
  leagueLinesTransform,
  PLOT,
  ratingScale,
  ratingTicks,
  runAndTrail,
  seasonPlot,
} from "./chart.ts";
import { compute, type Game, type SeasonData } from "./elo.ts";
import { ratingRange } from "./facts.ts";
import { runEnds } from "./teams.ts";

function syntheticSeason(): SeasonData {
  const abbrs = Array.from({ length: 18 }, (_, i) =>
    String.fromCharCode(65 + i),
  );
  const teams = Object.fromEntries(
    abbrs.map((a) => [
      a,
      { name: a, short: a, color: "000000", alternateColor: "ffffff" },
    ]),
  );
  const games: Game[] = [
    ...abbrs.map((a, i): Game => ({
      id: `r${i}`,
      t: "2026-04-10T23:00Z",
      home: a,
      away: abbrs[(i + 1) % 18],
      hs: 112 + (i % 5),
      as: 100,
      final: true,
      neutral: false,
      note: null,
    })),
    ...Array.from({ length: 8 }, (_, i): Game => ({
      id: `p${i}`,
      t: "2026-04-18T23:00Z",
      home: abbrs[2 * i],
      away: abbrs[2 * i + 1],
      hs: 110,
      as: 95,
      final: true,
      neutral: false,
      note: "East 1st Round - Game 1",
    })),
  ];
  return { season: "2025-26", teams, games };
}

test("a date label under the season-end label is dropped, and those clear of it on either side stay", () => {
  // 101 days, so day i sits at i% across. The label covers 60% to 80%, ending at the marker on day 80.
  const ticks = [10, 58, 70, 79, 83, 95].map((i) => ({ i, text: `d${i}` }));
  const kept = clearOfMark(ticks, 101, { i: 80 }, { mark: 0.2, tick: 0.06 });
  assert.deepEqual(
    kept.map((t) => t.i),
    [10, 95],
  );
  assert.deepEqual(
    clearOfMark(ticks, 101, null, { mark: 0.2, tick: 0.06 }),
    ticks,
  );
});

test("day labels end on the last day, at least two label widths apart on a plot too narrow for more", () => {
  const week = [
    "2026-10-19",
    "2026-10-20",
    "2026-10-21",
    "2026-10-22",
    "2026-10-23",
    "2026-10-24",
    "2026-10-25",
  ];
  // Wide: a label is 5% of the plot, so the six days between the first and last get labels two days apart.
  assert.deepEqual(
    dateTicks(week, 0.05).map((t) => t.text),
    ["Oct 21", "Oct 23", "Oct 25"],
  );
  // Narrow: a label is a quarter of the plot, so labels sit at least half the plot, three days, apart.
  assert.deepEqual(
    dateTicks(week, 0.25).map((t) => t.text),
    ["Oct 22", "Oct 25"],
  );
});

test("a rating axis takes the finest round step with at most six ticks, so the lines fill most of its height", () => {
  // The 2026-27 opening week ran from 917 to 1106: steps of 50 fit, where 100 would leave 1100 to 1200 empty.
  assert.deepEqual(ratingTicks(917, 1106), {
    lo: 900,
    hi: 1150,
    ticks: [900, 950, 1000, 1050, 1100, 1150],
  });
  assert.deepEqual(ratingTicks(757, 1268), {
    lo: 700,
    hi: 1300,
    ticks: [700, 850, 1000, 1150, 1300],
  });
});

test("a season's rating axis hugs its ratings with a twentieth of their range to spare, labelled by the round ticks inside", () => {
  // 900 to 1100: 10 points to spare each side, where whole ticks would run 900 to 1150 and leave a band empty.
  assert.deepEqual(ratingScale(900, 1100), {
    lo: 890,
    hi: 1110,
    ticks: [900, 950, 1000, 1050, 1100],
  });
});

test("a season's plot spans the size it is given; a flush one puts the season's top and bottom ratings on its padded edges", () => {
  const model = compute(syntheticSeason());
  const { lo, hi } = ratingRange(model);
  const table = seasonPlot(model, { h: 780, pad: 13, flush: true });
  assert.equal(table.x(model.series.length - 1), 1000);
  assert.deepEqual([table.y(hi), table.y(lo)], [13, 767]);
  const chart = seasonPlot(model, { w: 600, h: 780 });
  assert.equal(chart.x(model.series.length - 1), 600);
  assert.ok(chart.y(hi) > 13 && chart.y(lo) < 767);
});

test("a team's line is solid through its last game and dotted after, the two meeting on that day; active teams have no trail", () => {
  const model = compute(syntheticSeason());
  const ends = runEnds(model);
  const pts = model.series.map((_, i) => `${i},0`);
  const split = runAndTrail(model);
  const out = model.abbrs.find((a) => ends[a] !== null)!;
  const end = model.series.findIndex((d) => d.day === ends[out]);
  const { run, trail } = split(out, pts);
  assert.equal(run, pts.slice(0, end + 1).join(" "));
  assert.equal(trail, pts.slice(end).join(" "));
  assert.equal(
    split(
      model.abbrs.find((a) => ends[a] === null)!,
      pts,
    ).trail,
    null,
  );
});

test("leagueLinesTransform maps the default league-lines height onto any custom RatingChart height", () => {
  assert.equal(leagueLinesTransform(PLOT.h), undefined);
  const model = compute(syntheticSeason());
  const base = seasonPlot(model);
  const tall = seasonPlot(model, { h: 328 });
  const tf = leagueLinesTransform(328)!;
  const match = /^translate\(0 ([-0-9.]+)\) scale\(1 ([-0-9.]+)\)$/.exec(tf);
  assert.ok(match, `unexpected transform: ${tf}`);
  const shift = Number(match[1]);
  const scale = Number(match[2]);
  for (const v of [base.lo, (base.lo + base.hi) / 2, base.hi, ...base.ticks]) {
    assert.ok(
      Math.abs(scale * base.y(v) + shift - tall.y(v)) < 1e-3,
      `mismatch at rating ${v}`,
    );
  }
});
