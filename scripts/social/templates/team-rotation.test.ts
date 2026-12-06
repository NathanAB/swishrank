import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildTeamRotationCard,
  divergingBounds,
  formatWinPctAdded,
  parseTeamRosterJson,
} from "./team-rotation.ts";

test("parseTeamRosterJson extracts minutes and signed win % added", () => {
  const parsed = parseTeamRosterJson([
    { name: "Cam Spencer", note: "28 min/g · +4.3% win % added / game" },
    { name: "Jahmai Mashack", note: "12 min/g · −2.3% win % added / game" },
    { name: "Scotty Pippen Jr.", note: "0 min/g · 0.0% win % added / game" },
  ]);
  assert.deepEqual(parsed, [
    { name: "Cam Spencer", mpg: 28, winPctAdded: 4.3 },
    { name: "Jahmai Mashack", mpg: 12, winPctAdded: -2.3 },
    { name: "Scotty Pippen Jr.", mpg: 0, winPctAdded: 0 },
  ]);
});

test("divergingBounds leaves label padding on both sides of 0%", () => {
  const b = divergingBounds([9.3, 2.1, -1.5]);
  assert.ok(b.min < -1.5);
  assert.ok(b.max > 10.5);

  const allPos = divergingBounds([4.0, 1.0]);
  assert.ok(allPos.min <= -1.2);
  assert.ok(allPos.max > 5.0);
});

test("formatWinPctAdded formats positive, negative, and zero cleanly", () => {
  assert.equal(formatWinPctAdded(4.3), "+4.3%");
  assert.equal(formatWinPctAdded(-2.3), "−2.3%");
  assert.equal(formatWinPctAdded(0), "0.0%");
});

test("buildTeamRotationCard builds symmetric 960px card and rejects empty list", () => {
  const card = buildTeamRotationCard({
    title: "Memphis Grizzlies",
    subtitle: "Win % added per game · 2026–27 rotation (10+ min/g)",
    teamTint: "#5d76a9",
    players: [
      { name: "Cam Spencer", mpg: 28, winPctAdded: 4.3, highlighted: true },
      { name: "Jahmai Mashack", mpg: 12, winPctAdded: -2.3 },
    ],
  });
  assert.equal(card.width, 960);
  assert.ok(card.height > 300);
  assert.throws(() =>
    buildTeamRotationCard({
      title: "Empty",
      subtitle: "",
      teamTint: "#5d76a9",
      players: [],
    }),
  );
});
