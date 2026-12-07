import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPlayerRankCard, rankScale } from "./player-rank.ts";

test("rankScale keeps bounds >= 1 and produces clean ascending ticks", () => {
  const topStar = rankScale([6, 4, 2, 1]);
  assert.equal(topStar.top, 1);
  assert.ok(topStar.ticks.includes(1));

  const climber = rankScale([79, 81, 65, 52, 40]);
  assert.ok(climber.top <= 40 && climber.bot >= 81);
  assert.ok(climber.ticks.length >= 2);
  for (let i = 1; i < climber.ticks.length; i++) {
    assert.ok(climber.ticks[i] > climber.ticks[i - 1]);
  }
});

test("buildPlayerRankCard builds 1200x675 chart for rising and falling trajectories", () => {
  const rise = buildPlayerRankCard({
    name: "Cam Spencer",
    seasonLabel: "2026–27",
    lineColor: "#7783b4",
    series: [
      { day: "2026-10-19", rank: 79, pool: 384 },
      { day: "2026-11-15", rank: 63, pool: 390 },
      { day: "2026-12-05", rank: 40, pool: 395 },
    ],
  });
  assert.equal(rise.width, 1200);
  assert.equal(rise.height, 675);

  assert.throws(() =>
    buildPlayerRankCard({
      name: "One Point",
      seasonLabel: "2026–27",
      lineColor: "#ff5c1a",
      series: [{ day: "2026-12-05", rank: 40, pool: 395 }],
    }),
  );
});
