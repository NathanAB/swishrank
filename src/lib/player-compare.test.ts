import { test } from "node:test";
import assert from "node:assert/strict";
import {
  resolveCompared,
  searchComparePlayers,
  type CompareDataset,
  type ComparePlayer,
} from "./player-compare.ts";

const mk = (
  id: number,
  name: string,
  team: string,
  rank: number | null,
): ComparePlayer => ({
  id,
  slug: `${name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")}-${id}`,
  name,
  link: `/players/${id}/`,
  team,
  teamShort: team,
  tint: "#f08c3a",
  out: false,
  rank,
  of: 300,
  total: rank ? 100 - rank * 5 : null,
  peakTotal: 99,
  peakTotalDay: "2026-11-01",
  base: 30,
  box: 40,
  onCourt: 20,
  games: 5,
  minutes: 36,
  teamDrop: 40,
  pts: [[0, 80]],
});

const dataset: CompareDataset = {
  days: ["2026-11-01"],
  seasons: [{ id: "2026-27", label: "2026–27", from: 0, to: 0 }],
  players: [
    mk(3112335, "Nikola Jokić", "DEN", 1),
    mk(4278073, "Shai Gilgeous-Alexander", "OKC", 2),
    mk(3032977, "Giannis Antetokounmpo", "MIL", 3),
    mk(1966, "LeBron James", "LAL", null),
  ],
  featured: [
    {
      label: "#1 vs #2",
      slugs: ["nikola-jokic-3112335", "shai-gilgeous-alexander-4278073"],
    },
  ],
};

test("resolveCompared accepts slugs, numeric ids, and falls back to featured matchup when empty", () => {
  assert.deepEqual(
    resolveCompared(dataset, []).map((p) => p.id),
    [3112335, 4278073],
  );
  assert.deepEqual(
    resolveCompared(dataset, [
      "3032977",
      "nikola-jokic-3112335",
      "3032977",
    ]).map((p) => p.id),
    [3032977, 3112335],
  );
});

test("searchComparePlayers matches accent-insensitively and excludes already-chosen players", () => {
  const hits = searchComparePlayers(dataset.players, "jokic");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, 3112335);

  const filtered = searchComparePlayers(
    dataset.players,
    "",
    new Set([3112335]),
    2,
  );
  assert.deepEqual(
    filtered.map((p) => p.id),
    [4278073, 3032977],
  );
});
