import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compute, type Game, type SeasonData } from "./elo.ts";
import { siteInputs } from "./inputs.ts";

const read = (path: string) =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

test("siteInputs and compute handle a brand-new season with no box scores, preseason totals, injuries, or stints yet", () => {
  // Real finished prior season + a brand-new next season that has only games (no box/preseason/injuries/stints yet).
  const priorData = read("../data/games/2025-26.json") as SeasonData;
  const priorBox = read("../data/box/2025-26.json");
  const priorPre = read("../data/preseason/2025-26.json");
  const draft = read("../data/draft.json");
  const abbrs = Object.keys(priorData.teams);
  const newGames: Game[] = [
    {
      id: "new-1",
      t: "2027-10-20T23:00Z",
      home: abbrs[0],
      away: abbrs[1],
      hs: 108,
      as: 101,
      final: true,
      neutral: false,
      note: null,
    },
    {
      id: "new-2",
      t: "2027-10-22T23:00Z",
      home: abbrs[2],
      away: abbrs[0],
      hs: null,
      as: null,
      final: false,
      neutral: false,
      note: null,
    },
  ];
  const current: SeasonData = {
    season: "2027-28",
    teams: priorData.teams,
    games: newGames,
  };
  const inputs = siteInputs(
    [
      { data: priorData, box: priorBox, preseason: priorPre },
      {
        data: current,
        box: undefined,
        preseason: undefined,
        stints: undefined,
      },
    ],
    draft,
  );
  const model = compute(current, inputs.get("2027-28"));
  assert.equal(model.results.length, 1);
  assert.equal(model.upcoming.length, 1);
  for (const a of model.abbrs) {
    assert.ok(Number.isFinite(model.r[a]), `${a} rating is finite`);
    assert.deepEqual(
      model.players[a],
      [],
      `${a} counts no players without box scores`,
    );
  }
  assert.ok(
    Number.isFinite(model.gaps["new-2"]),
    "upcoming game gap is finite",
  );
});
