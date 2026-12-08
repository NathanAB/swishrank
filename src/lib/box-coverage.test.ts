import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseBox } from "./players.ts";

// The finished seasons' final games that lack a team's box lines, and which teams: the refresh fetches only seasons in
// progress, so a gap left in a finished one stays unless this test names it. A side ESPN left blank is rebuilt from
// the play-by-play (playsBox in stints.ts), so each of these is a game ESPN cannot serve either way.
const LACKING: Record<string, string[]> = {
  // 2015-16: the play-by-play lacks so many made shots that one side's rebuilt points miss its final score by 12 to 16.
  "400827889": ["CLE"],
  "400827890": ["GS"],
  "400827922": ["NO"],
  "400827999": ["NO"],
  "400828018": ["NO"],
  "400828206": ["BOS"],
  "400828394": ["CHI"],
  "400828445": ["LAC"],
  "400828474": ["CHI"],
  "400828505": ["MEM"],
  "400828533": ["CHI"],
  // 2015-16: ESPN's box score is blank and its summary has no play-by-play.
  "400828893": ["CHI", "WSH"],
  // 2017-18: ESPN's box score is blank and its play-by-play stops before the end of the game.
  "400974444": ["GS", "NO"],
  "400975026": ["NO", "PHX"],
  // 2025-26 playoffs: ESPN's summary for the game is not found (HTTP 404).
  "401869402": ["DEN", "MIN"],
  "401871334": ["CLE", "DET"],
  "401871337": ["CLE", "DET"],
  "401873343": ["NY", "CLE"],
};

const read = (path: string): unknown =>
  JSON.parse(readFileSync(new URL(`../data/${path}`, import.meta.url), "utf8"));

test("every final game of a finished season has both teams' box lines, but for the games ESPN cannot serve", () => {
  const seasons = read("seasons.json") as { id: string; end?: string }[];
  const lacking: Record<string, string[]> = {};
  for (const { id } of seasons.filter((s) => s.end)) {
    const { games } = read(`games/${id}.json`) as {
      games: { id: string; home: string; away: string; final: boolean }[];
    };
    const box = parseBox(read(`box/${id}.json`), id);
    for (const g of games.filter((g) => g.final)) {
      const teams = [g.away, g.home].filter(
        (team) => !box.games[g.id]?.[team]?.length,
      );
      if (teams.length) lacking[g.id] = teams;
    }
  }
  assert.deepEqual(lacking, LACKING);
});
