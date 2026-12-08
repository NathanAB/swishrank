import { test } from "node:test";
import assert from "node:assert/strict";
import type { OddsDay } from "./odds.ts";
import {
  contenders,
  moveWords,
  oddsPct,
  RACE_LINES,
  raceLead,
  stakeCallout,
} from "./race.ts";

const day = (d: string, title: Record<string, number>): OddsDay => ({
  day: d,
  title,
  playoffs: Object.fromEntries(Object.keys(title).map((a) => [a, 50])),
});
const names: Record<string, string> = {
  A: "Aces",
  B: "Bears",
  C: "Cubs",
  D: "Dukes",
  E: "Eagles",
  F: "Foxes",
};

test("chances are written whole, with the ends kept apart from 0% and 100%", () => {
  assert.deepEqual([0, 0.2, 0.5, 13.4, 99.4, 99.6, 100].map(oddsPct), [
    "0%",
    "<1%",
    "1%",
    "13%",
    "99%",
    ">99%",
    ">99%",
  ]);
});

test("the race draws the teams that reached 8% on some day, at least three and at most six, and always a champion", () => {
  const h = [
    day("2026-10-20", { A: 30, B: 20, C: 9, D: 7, E: 5, F: 1 }),
    day("2026-10-21", { A: 25, B: 26, C: 3, D: 6, E: 2, F: 3 }),
  ];
  assert.deepEqual(contenders(h, null), ["B", "A", "C"]);
  assert.deepEqual(contenders(h, "F"), ["B", "A", "C", "F"]);
  const crowded = [
    day(
      "2026-10-20",
      Object.fromEntries("ABCDEFGHIJ".split("").map((a, i) => [a, 30 - 2 * i])),
    ),
  ];
  assert.equal(contenders(crowded, null).length, RACE_LINES);
  assert.equal(contenders(crowded, "J").length, RACE_LINES);
  assert.ok(contenders(crowded, "J").includes("J"));
});

test("a week's move compares with seven days before, or with opening night in the first week", () => {
  const h = Array.from({ length: 10 }, (_, i) =>
    day(`2026-10-${String(20 + i).padStart(2, "0")}`, { A: 10 + i, B: 20 - i }),
  );
  assert.deepEqual(moveWords(h, "A", "title"), {
    text: "+7% this week",
    sign: 1,
  });
  assert.deepEqual(moveWords(h.slice(0, 3), "B", "title"), {
    text: "−2% since opening night",
    sign: -1,
  });
});

test("the headline names the leader and the week's biggest moves, or how a champion's chances ran", () => {
  const h = Array.from({ length: 9 }, (_, i) =>
    day(`2026-10-${String(20 + i).padStart(2, "0")}`, {
      A: 10 + 2 * i,
      B: 30 - 2 * i,
    }),
  );
  assert.equal(
    raceLead(h, (a) => names[a], "2026–27", null),
    "The Aces have the best chance to win the championship, at 26%. This week the Aces rose the most, from 12% to 26%, and the Bears fell the most, from 28% to 14%.",
  );
  const done = raceLead(h, (a) => names[a], "2025–26", "A");
  assert.match(
    done,
    /^The Aces won the 2025–26 championship\. They started the season with a 10% chance and peaked at 26% in late October\./,
  );
});

test("stakeCallout names the team and win/loss odds in plain English, and stays silent on tiny shifts", () => {
  assert.equal(
    stakeCallout(
      {
        away: {
          playoffsIfWin: 52.2,
          playoffsIfLoss: 41.1,
          titleIfWin: 1,
          titleIfLoss: 0.5,
        },
        home: {
          playoffsIfWin: 60,
          playoffsIfLoss: 55,
          titleIfWin: 2,
          titleIfLoss: 1,
        },
        maxSwing: 11.1,
      },
      "Suns",
      "Kings",
    ),
    "Suns playoffs odds: 52% with win · 41% with loss",
  );
  assert.equal(
    stakeCallout(
      {
        away: {
          playoffsIfWin: 99,
          playoffsIfLoss: 98,
          titleIfWin: 18.4,
          titleIfLoss: 11.2,
        },
        home: {
          playoffsIfWin: 90,
          playoffsIfLoss: 86,
          titleIfWin: 6,
          titleIfLoss: 4,
        },
        maxSwing: 7.2,
      },
      "Celtics",
      "Knicks",
    ),
    "Celtics championship odds: 18% with win · 11% with loss",
  );
  assert.equal(
    stakeCallout(
      {
        away: {
          playoffsIfWin: 55,
          playoffsIfLoss: 48,
          titleIfWin: 2,
          titleIfLoss: 1,
        },
        home: {
          playoffsIfWin: 45,
          playoffsIfLoss: 40,
          titleIfWin: 1,
          titleIfLoss: 1,
        },
        maxSwing: 7,
      },
      "Magic",
      "Mavericks",
    ),
    null,
  );
});
