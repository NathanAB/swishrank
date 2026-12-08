import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normQuery,
  searchItems,
  type SearchIndex,
} from "./player-directory.ts";

const index: SearchIndex = {
  teams: [
    {
      a: "BOS",
      n: "Boston Celtics",
      s: "Celtics",
      t: "#008348",
      r: 1080,
      k: 2,
      u: "/teams/bos/",
    },
    {
      a: "DEN",
      n: "Denver Nuggets",
      s: "Nuggets",
      t: "#fec524",
      r: 1090,
      k: 1,
      u: "/teams/den/",
    },
    {
      a: "SA",
      n: "San Antonio Spurs",
      s: "Spurs",
      t: "#c4ced4",
      r: 1070,
      k: 3,
      u: "/teams/sa/",
    },
  ],
  games: [
    {
      l: "Celtics at Nuggets",
      d: "Dec 2",
      p: "Nuggets 58%",
      u: "/games/2026-12-02/bos-at-den/",
    },
  ],
  players: [
    {
      n: "Nikola Jokić",
      a: "DEN",
      s: "Nuggets",
      t: "#fec524",
      v: 120,
      k: 1,
      u: "/players/nikola-jokic-3112335/",
    },
    {
      n: "Victor Wembanyama",
      a: "SA",
      s: "Spurs",
      t: "#c4ced4",
      v: 118,
      k: 2,
      u: "/players/victor-wembanyama-5104157/",
    },
    {
      n: "Luka Dončić",
      a: "LAL",
      s: "Lakers",
      t: "#fdb927",
      v: 98,
      k: 4,
      u: "/players/luka-doncic-3945274/",
    },
    {
      n: "Retired Legend",
      a: "BOS",
      s: "Celtics",
      t: "#008348",
      v: null,
      k: null,
      u: "/players/retired-1/",
    },
  ],
};

test("searchItems handles accents, multi-word queries, team abbreviations and prioritizes ranked players", () => {
  assert.equal(normQuery("Nikola Jokić"), "nikola jokic");
  assert.equal(searchItems(index, "jokic").players[0]?.n, "Nikola Jokić");
  assert.equal(searchItems(index, "doncic").players[0]?.n, "Luka Dončić");
  assert.equal(searchItems(index, "BOS").teams[0]?.a, "BOS");
  assert.equal(searchItems(index, "nuggets").games[0]?.l, "Celtics at Nuggets");
  assert.equal(searchItems(index, "celtics").players[0]?.n, "Retired Legend");
  assert.equal(searchItems(index, "").teams.length, 3);
  assert.equal(searchItems(index, "zzzzz").players.length, 0);
});
