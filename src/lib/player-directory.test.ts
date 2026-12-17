import { test } from "node:test";
import assert from "node:assert/strict";
import type { Game, PlayerPart, Season } from "./elo.ts";
import { buildDirectory, normQuery, searchItems, type SearchIndex } from "./player-directory.ts";
import { partsOf, type PlayerWorld } from "./player-page.ts";
import type { PlayerTimeline } from "./player-timeline.ts";
import type { BoxLine } from "./players.ts";

const index: SearchIndex = {
  teams: [
    { a: "BOS", n: "Boston Celtics", s: "Celtics", t: "#008348", r: 1080, k: 2, u: "/teams/bos/" },
    { a: "DEN", n: "Denver Nuggets", s: "Nuggets", t: "#fec524", r: 1090, k: 1, u: "/teams/den/" },
    { a: "SA", n: "San Antonio Spurs", s: "Spurs", t: "#c4ced4", r: 1070, k: 3, u: "/teams/sa/" },
  ],
  games: [
    { l: "Celtics at Nuggets", d: "Dec 2", p: "Nuggets 58%", u: "/games/2026-12-02/bos-at-den/" },
  ],
  players: [
    { n: "Nikola Jokić", a: "DEN", s: "Nuggets", t: "#fec524", v: 120, k: 1, u: "/players/nikola-jokic-3112335/" },
    { n: "Victor Wembanyama", a: "SA", s: "Spurs", t: "#c4ced4", v: 118, k: 2, u: "/players/victor-wembanyama-5104157/" },
    { n: "Luka Dončić", a: "LAL", s: "Lakers", t: "#fdb927", v: 98, k: 4, u: "/players/luka-doncic-3945274/" },
    { n: "Retired Legend", a: "BOS", s: "Celtics", t: "#008348", v: null, k: null, u: "/players/retired-1/" },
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

test("buildDirectory displays 20-game playing load for Min/g, falls back to rotation minutes, and pins idle breakdowns", () => {
  const days = ["2026-10-20", "2026-11-10", "2026-11-25"];
  const full: PlayerTimeline = {
    days,
    seasons: [{ id: "2026-27", label: "2026–27", from: 0, to: 2 }],
    latest: { repl: -40, loads: { 1: 35.6 } }, // Player 1 has 35.6 mpg load; Player 2 intentionally omitted to test fallback.
    players: [
      { id: 1, name: "Injured Star", v: [80, 80, 80], total: [90, 90, 90], stints: [[0, "LAC"]], out: [2] },
      { id: 2, name: "Active Wing", v: [40, 40, 40], total: [45, 45, 45], stints: [[0, "LAC"]] },
    ],
  };
  const g1: Game = { id: "g1", t: "2026-11-10T23:00Z", home: "LAC", away: "DEN", hs: 110, as: 100, final: true, neutral: false, note: null };
  const g2: Game = { id: "g2", t: "2026-11-25T23:00Z", home: "LAC", away: "DEN", hs: 105, as: 100, final: true, neutral: false, note: null };
  const line = (athlete: number, min: number): BoxLine => [athlete, min, 20, 8, 15, 2, 2, 1, 4, 5, 1, 0, 2, 2];
  // Player 1 sat out since Nov 10 (out of team's shown lineup or at 0 rotation min), while Player 2 played Nov 25.
  const box = { season: "2026-27", games: { g1: { LAC: [line(1, 36), line(2, 28)] }, g2: { LAC: [line(2, 28)] } } };
  const slot = (athlete: number, minutes: number, out = false): PlayerPart => ({ athlete, minutes, adds: 5, out, weekAgo: 0, worth: 10 });
  const model = {
    abbrs: ["LAC"],
    r: { LAC: 1050 },
    players: { LAC: [slot(1, 0, true), slot(2, 28.4, false)] },
    data: { season: "2026-27", teams: { LAC: { name: "LA Clippers", short: "Clippers", color: "000000", alternateColor: "ffffff" } }, games: [g1, g2] },
  } as unknown as Season;
  const ratings = {
    all: {
      athletes: [1, 2],
      start: Float64Array.of(2, 1),
      after: new Map([
        ["2026-11-10", Float64Array.of(3.0, 1.2)],
        ["2026-11-25", Float64Array.of(2.0, 1.2)],
      ]),
    },
    box: {
      athletes: [1, 2],
      start: Float64Array.of(1.8, 0.9),
      after: new Map([
        ["2026-11-10", Float64Array.of(2.5, 1.0)],
        ["2026-11-25", Float64Array.of(1.5, 1.0)],
      ]),
    },
  };
  const w: PlayerWorld = { full, kept: full, model, box, ratings };
  const rows = buildDirectory(w, { LAC: { short: "Clippers", tint: "#c8102e" } }, (id) => `/players/${id}/`);
  assert.equal(rows.length, 2);
  // Injured Star shows his 20-game playing load (36), NOT 0 from the shown rotation!
  assert.equal(rows[0].id, 1);
  assert.equal(rows[0].minutes, 36);
  // Active Wing falls back to rotation minutes (28) when latest.loads[2] is absent.
  assert.equal(rows[1].id, 2);
  assert.equal(rows[1].minutes, 28);
  // Injured Star's box/presence breakdown reads Nov 10 (lastActiveDay), not decayed Nov 25.
  const expected = partsOf(ratings, 1, 90, "2026-11-10", { load: 35.6, repl: -40, activeDay: "2026-11-10" })!;
  assert.equal(rows[0].box, expected.box);
  assert.equal(rows[0].presence, expected.presence);
  assert.equal(rows[0].boxShown! + rows[0].presenceShown!, Math.round(rows[0].total));
});
