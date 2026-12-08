import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canonicalRoute,
  guessPath,
  routePath,
  shareImage,
  sharePath,
  switchTarget,
  type Route,
} from "./routes.ts";

const now = { id: "2026-27", current: true };
const past = { id: "2025-26", current: false };
const anyTeam = () => true;

test("the current season lives at the root and a past season under its id", () => {
  assert.equal(routePath({ kind: "home", season: now }), "/");
  assert.equal(
    routePath({ kind: "team", season: now, abbr: "OKC" }),
    "/teams/okc/",
  );
  assert.equal(
    routePath({ kind: "team", season: past, abbr: "OKC" }),
    "/2025-26/teams/okc/",
  );
  assert.equal(routePath({ kind: "games", season: now }), "/games/");
  assert.equal(routePath({ kind: "games", season: past }), "/2025-26/games/");
});

test("a conference's table lives under its name in either season", () => {
  assert.equal(
    routePath({ kind: "home", season: now, conference: "East" }),
    "/east/",
  );
  assert.equal(
    routePath({ kind: "home", season: past, conference: "West" }),
    "/2025-26/west/",
  );
});

test("the seasons list, the season menu's fallback, lives at /seasons/", () => {
  assert.equal(routePath({ kind: "seasons" }), "/seasons/");
});

test("a team page shares its team's picture, a season's pages that season's, and a page without one the current season's", () => {
  const shared = (route?: Route) => sharePath(shareImage(route, now));
  assert.equal(
    shared({ kind: "team", season: past, abbr: "OKC" }),
    "/share/2025-26-okc.png",
  );
  assert.equal(
    shared({ kind: "home", season: past, conference: "West" }),
    "/share/2025-26.png",
  );
  assert.equal(
    shared({ kind: "games", season: past, month: "2026-03" }),
    "/share/2025-26.png",
  );
  assert.equal(shared({ kind: "seasons" }), "/share/2026-27.png");
  assert.equal(shared({ kind: "about" }), "/share/2026-27.png");
  assert.equal(shared(undefined), "/share/2026-27.png");
});

test("the season switch keeps the conference", () => {
  assert.deepEqual(
    switchTarget(
      { kind: "home", season: now, conference: "East" },
      past,
      anyTeam,
    ),
    { kind: "home", season: past, conference: "East" },
  );
});

test("the season switch keeps the page but not a month, and a team the other season lacks goes to its home", () => {
  assert.deepEqual(
    switchTarget({ kind: "team", season: now, abbr: "OKC" }, past, anyTeam),
    { kind: "team", season: past, abbr: "OKC" },
  );
  assert.deepEqual(
    switchTarget(
      { kind: "games", season: past, month: "2026-06" },
      now,
      anyTeam,
    ),
    { kind: "games", season: now },
  );
  assert.deepEqual(
    switchTarget({ kind: "team", season: now, abbr: "SEA" }, past, () => false),
    { kind: "home", season: past },
  );
});

test("the players page lives at /players/, shares its bespoke picture, and picking a season from it goes to that season's home", () => {
  assert.equal(routePath({ kind: "players" }), "/players/");
  assert.equal(
    sharePath(shareImage({ kind: "players" }, now)),
    "/share/players.png",
  );
  assert.deepEqual(switchTarget({ kind: "players" }, past, anyTeam), {
    kind: "home",
    season: past,
  });
});

test("a player's page lives under /players/ at his name and id, shares a dedicated card when top-ranked else players.png", () => {
  assert.equal(
    routePath({ kind: "player", id: 4278073, name: "Shai Gilgeous-Alexander" }),
    "/players/shai-gilgeous-alexander-4278073/",
  );
  assert.equal(
    routePath({ kind: "player", id: 1, name: "Nikola Jokić" }),
    "/players/nikola-jokic-1/",
  );
  assert.equal(
    sharePath(shareImage({ kind: "player", id: 1, name: "Nikola Jokić" }, now)),
    "/share/players.png",
  );
  assert.equal(
    sharePath(
      shareImage({ kind: "player", id: 1, name: "Nikola Jokić" }, now, {
        topPlayers: new Set([1]),
      }),
    ),
    "/share/player-nikola-jokic-1.png",
  );
  assert.deepEqual(
    switchTarget({ kind: "player", id: 1, name: "A" }, past, anyTeam),
    { kind: "home", season: past },
  );
});

test("the track record lives at /record/ for all seasons and /record/<id>/ for one season, and switching seasons stays on track record", () => {
  assert.equal(routePath({ kind: "record" }), "/record/");
  assert.equal(routePath({ kind: "record", season: now }), "/record/2026-27/");
  assert.equal(routePath({ kind: "record", season: past }), "/record/2025-26/");
  assert.equal(
    sharePath(shareImage({ kind: "record" }, now)),
    "/share/record.png",
  );
  assert.equal(
    sharePath(shareImage({ kind: "record", season: past }, now)),
    "/share/2025-26.png",
  );
  assert.deepEqual(switchTarget({ kind: "record" }, past, anyTeam), {
    kind: "record",
    season: past,
  });
  assert.deepEqual(
    switchTarget({ kind: "record", season: past }, now, anyTeam),
    { kind: "record", season: now },
  );
});

test("the injury report page lives at /injury-report/, shares its bespoke picture, and picking a season from it goes to that season's home", () => {
  assert.equal(routePath({ kind: "injury-report" }), "/injury-report/");
  assert.equal(
    sharePath(shareImage({ kind: "injury-report" }, now)),
    "/share/injury-report.png",
  );
  assert.deepEqual(switchTarget({ kind: "injury-report" }, past, anyTeam), {
    kind: "home",
    season: past,
  });
});

test("the growth tool routes resolve cleanly with bespoke share cards and helpful shortcuts", () => {
  assert.equal(routePath({ kind: "today" }), "/today/");
  assert.equal(routePath({ kind: "lottery" }), "/lottery/");
  assert.equal(routePath({ kind: "schedule" }), "/schedule/");
  assert.equal(routePath({ kind: "compare" }), "/players/compare/");
  assert.equal(routePath({ kind: "data" }), "/data/");
  assert.equal(
    sharePath(shareImage({ kind: "today" }, now)),
    "/share/today.png",
  );
  assert.equal(
    sharePath(shareImage({ kind: "lottery" }, now)),
    "/share/lottery.png",
  );
  assert.equal(
    sharePath(shareImage({ kind: "schedule" }, now)),
    "/share/schedule.png",
  );
  assert.equal(
    sharePath(shareImage({ kind: "compare" }, now)),
    "/share/compare.png",
  );
  assert.equal(
    guessPath("/predictions/", { current: now.id, aliases: {}, months: {} }),
    "/today/",
  );
  assert.equal(
    guessPath("/sos/", { current: now.id, aliases: {}, months: {} }),
    "/schedule/",
  );
  assert.equal(
    guessPath("/compare/", { current: now.id, aliases: {}, months: {} }),
    "/players/compare/",
  );
  assert.equal(
    guessPath("/tankathon/", { current: now.id, aliases: {}, months: {} }),
    "/lottery/",
  );
});

test("a mistyped path leads to the page it meant: any case, the current season by its id, a team by its name", () => {
  const aliases = {
    ny: "ny",
    knicks: "ny",
    "new-york-knicks": "ny",
    "trail-blazers": "por",
  };
  const guess = (path: string) =>
    guessPath(path, { current: now.id, aliases, months: {} });
  assert.equal(guess("/teams/NY/"), "/teams/ny/");
  assert.equal(guess("/East/"), "/east/");
  assert.equal(guess("/2026-27/"), "/");
  assert.equal(guess("/2026-27/teams/knicks/"), "/teams/ny/");
  assert.equal(
    guess("/2025-26/teams/New%20York%20Knicks"),
    "/2025-26/teams/ny/",
  );
  assert.equal(guess("/teams/Trail%20Blazers/"), "/teams/por/");
  assert.equal(guess("/2025%E2%80%9326/"), "/2025-26/");
});

test("a month of games goes under the season it belongs to, from any season's address", () => {
  const guess = (path: string) =>
    guessPath(path, {
      current: now.id,
      aliases: {},
      months: { "2025-11": "2025-26", "2026-10": "2026-27" },
    });
  assert.equal(guess("/games/2025-11/"), "/2025-26/games/2025-11/");
  assert.equal(guess("/2024-25/games/2025-11/"), "/2025-26/games/2025-11/");
  assert.equal(guess("/2025-26/games/2026-10/"), "/games/2026-10/");
});

test("a path with no better guess, or one that is already its own guess, gets none, so the not-found page never loops", () => {
  const guess = (path: string) =>
    guessPath(path, {
      current: now.id,
      aliases: { knicks: "ny" },
      months: { "2025-11": "2025-26" },
    });
  assert.equal(guess("/teams/nyk/"), null);
  assert.equal(guess("/north/"), null);
  assert.equal(guess("/teams/%E0%A4%A/"), null);
  assert.equal(guess("/teams/a%2Fb/"), null);
  assert.equal(guess("/2025-26/games/2025-11/"), null);
  assert.equal(guess("/games/2026-13/"), null);
});

test("a game lives under its season's games at its day and its two teams, vs at a neutral site", () => {
  const game = {
    t: "2026-01-23T23:00Z",
    home: "OKC",
    away: "IND",
    neutral: false,
  };
  assert.equal(
    routePath({ kind: "game", season: past, game }),
    "/2025-26/games/2026-01-23/ind-at-okc/",
  );
  assert.equal(
    routePath({ kind: "game", season: now, game: { ...game, neutral: true } }),
    "/games/2026-01-23/ind-vs-okc/",
  );
});

test("a game's page shares a bespoke matchup card when active, and its season's picture otherwise", () => {
  const game = {
    t: "2026-01-24T01:00Z",
    home: "OKC",
    away: "IND",
    neutral: false,
  };
  assert.equal(
    sharePath(shareImage({ kind: "game", season: past, game }, now)),
    "/share/2025-26.png",
  );
  assert.equal(
    sharePath(
      shareImage({ kind: "game", season: now, game }, now, {
        activeGames: new Set(["2026-01-23-ind-at-okc"]),
      }),
    ),
    "/share/game-2026-01-23-ind-at-okc.png",
  );
});

test("a game's link from its season at the root finds it under that season once the next one starts", () => {
  const guess = (path: string) =>
    guessPath(path, {
      current: now.id,
      aliases: {},
      months: { "2026-01": "2025-26" },
    });
  assert.equal(
    guess("/games/2026-01-23/ind-at-okc/"),
    "/2025-26/games/2026-01-23/ind-at-okc/",
  );
});

test("the odds live at /odds/, a conference's under it, and a finished season's menu entry leads to its home", () => {
  assert.equal(routePath({ kind: "odds", season: now }), "/odds/");
  assert.equal(
    routePath({ kind: "odds", season: now, conference: "East" }),
    "/odds/east/",
  );
  assert.equal(
    sharePath(shareImage({ kind: "odds", season: now }, now)),
    "/share/odds.png",
  );
  assert.deepEqual(
    switchTarget(
      { kind: "odds", season: now, conference: "West" },
      past,
      anyTeam,
    ),
    { kind: "home", season: past, conference: "West" },
  );
  assert.deepEqual(switchTarget({ kind: "odds", season: now }, now, anyTeam), {
    kind: "odds",
    season: now,
  });
});

test("a conference's cut of the home or the odds is filed under the whole league's page, and every other page under itself", () => {
  assert.deepEqual(
    canonicalRoute({ kind: "home", season: now, conference: "East" }),
    { kind: "home", season: now },
  );
  assert.deepEqual(
    canonicalRoute({ kind: "home", season: past, conference: "West" }),
    { kind: "home", season: past },
  );
  assert.deepEqual(
    canonicalRoute({ kind: "odds", season: now, conference: "East" }),
    { kind: "odds", season: now },
  );
  assert.deepEqual(canonicalRoute({ kind: "home", season: past }), {
    kind: "home",
    season: past,
  });
  assert.deepEqual(
    canonicalRoute({ kind: "team", season: past, abbr: "OKC" }),
    { kind: "team", season: past, abbr: "OKC" },
  );
  assert.deepEqual(
    canonicalRoute({ kind: "games", season: now, month: "2026-11" }),
    { kind: "games", season: now, month: "2026-11" },
  );
});
