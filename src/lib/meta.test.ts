import { test } from "node:test";
import assert from "node:assert/strict";
import { compute, type Game } from "./elo.ts";
import { rating } from "./format.ts";
import { gameView } from "./game.ts";
import {
  gameTitle,
  homeHeading,
  homeTitle,
  structuredData,
  teamDescription,
  teamTitle,
} from "./meta.ts";
import { routePath, type Route } from "./routes.ts";

test("a season home's document title names power rankings for the league or one conference", () => {
  assert.equal(homeTitle({ label: "2026–27" }), "NBA power rankings 2026–27");
  assert.equal(
    homeTitle({ label: "2026–27" }, "East"),
    "2026–27 East power rankings",
  );
});

test("a season home's heading names NBA power rankings for the league, and the conference for one conference", () => {
  assert.equal(homeHeading({ label: "2026–27" }), "2026–27 NBA power rankings");
  assert.equal(
    homeHeading({ label: "2026–27" }, "East"),
    "2026–27 · Eastern Conference",
  );
});

test("a team page's description gives the team's rank of every team, a shared rank as tied, and its record, as the table has them", () => {
  const team = (short: string) => ({
    name: short,
    short,
    color: "000000",
    alternateColor: "ffffff",
  });
  const final = (id: string, away: string): Game => ({
    id,
    t: "2026-10-25T23:00Z",
    home: "OKC",
    away,
    hs: 110,
    as: 100,
    final: true,
    neutral: false,
    note: null,
  });
  // The Thunder beat the Celtics and the Knicks by the same score at home, so those two are level behind them.
  const model = compute({
    season: "2026-27",
    teams: { OKC: team("Thunder"), BOS: team("Celtics"), NY: team("Knicks") },
    games: [final("1", "BOS"), final("2", "NY")],
  });
  const season = { model, current: true };
  assert.equal(
    teamDescription(season, "OKC"),
    `The Thunder are 1st of 3 at ${rating(model.r.OKC)} with a 2–0 record. Top player ratings, playoff and championship odds, strength of schedule, rating chart and next games.`,
  );
  assert.equal(
    teamDescription(season, "BOS"),
    `The Celtics are tied 2nd of 3 at ${rating(model.r.BOS)} with a 0–1 record. Top player ratings, playoff and championship odds, strength of schedule, rating chart and next games.`,
  );
});

test("a team page's document title ends in the team's rank of every team, and has none before its first game", () => {
  const team = (name: string) => ({
    name,
    short: name,
    color: "000000",
    alternateColor: "ffffff",
  });
  const teams = {
    OKC: team("Oklahoma City Thunder"),
    BOS: team("Boston Celtics"),
    NY: team("New York Knicks"),
  };
  const final = (id: string, away: string): Game => ({
    id,
    t: "2026-10-25T23:00Z",
    home: "OKC",
    away,
    hs: 110,
    as: 100,
    final: true,
    neutral: false,
    note: null,
  });
  const played = {
    model: compute({
      season: "2026-27",
      teams,
      games: [final("1", "BOS"), final("2", "NY")],
    }),
    label: "2026–27",
  };
  assert.equal(
    teamTitle(played, "OKC"),
    "Oklahoma City Thunder power ranking 2026–27: 1st of 3",
  );
  assert.equal(
    teamTitle(played, "BOS"),
    "Boston Celtics power ranking 2026–27: tied 2nd of 3",
  );
  const unplayed = {
    model: compute({ season: "2026-27", teams, games: [] }),
    label: "2026–27",
  };
  assert.equal(
    teamTitle(unplayed, "OKC"),
    "Oklahoma City Thunder power ranking 2026–27",
  );
});

test("a page's structured data names the site on the current home, and gives a team, game or player page the pages above it", () => {
  const url = (route: Route) => `https://swishrank.com${routePath(route)}`;
  const now = { id: "2026-27", current: true };
  const then = { id: "2015-16", current: false };
  const item = (position: number, name: string, item: string) => ({
    "@type": "ListItem",
    position,
    name,
    item,
  });
  const trail = (...itemListElement: object[]) => [
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement,
    },
  ];

  assert.deepEqual(
    structuredData(
      { kind: "home", season: now },
      { label: "2026–27" },
      "2026–27 NBA power rankings",
      url,
    ),
    [
      {
        "@context": "https://schema.org",
        "@type": "WebSite",
        name: "SwishRank",
        url: "https://swishrank.com/",
      },
    ],
  );
  assert.deepEqual(
    structuredData(
      { kind: "home", season: now, conference: "East" },
      { label: "2026–27" },
      "East",
      url,
    ),
    [],
  );
  assert.deepEqual(
    structuredData(
      { kind: "home", season: then },
      { label: "2015–16" },
      "2015–16 NBA power rankings",
      url,
    ),
    [],
  );
  assert.deepEqual(
    structuredData(
      { kind: "about" },
      { label: "2026–27" },
      "How the ratings work",
      url,
    ),
    [],
  );
  assert.deepEqual(
    structuredData(undefined, { label: "2026–27" }, "Not found", url),
    [],
  );

  assert.deepEqual(
    structuredData(
      { kind: "team", season: then, abbr: "ATL" },
      { label: "2015–16" },
      "Atlanta Hawks",
      url,
    ),
    trail(
      item(1, "2015–16 NBA power rankings", "https://swishrank.com/2015-16/"),
      item(2, "Atlanta Hawks", "https://swishrank.com/2015-16/teams/atl/"),
    ),
  );
  assert.deepEqual(
    structuredData(
      {
        kind: "game",
        season: now,
        game: {
          t: "2026-11-02T00:00Z",
          home: "CHI",
          away: "CLE",
          neutral: false,
        },
      },
      { label: "2026–27" },
      "Cavaliers at Bulls",
      url,
    ),
    trail(
      item(1, "2026–27 NBA power rankings", "https://swishrank.com/"),
      item(2, "Games", "https://swishrank.com/games/"),
      item(
        3,
        "Cavaliers at Bulls",
        "https://swishrank.com/games/2026-11-01/cle-at-chi/",
      ),
    ),
  );
  assert.deepEqual(
    structuredData(
      { kind: "player", id: 4067017, name: "A.J. Lawson" },
      { label: "2026–27" },
      "A.J. Lawson",
      url,
    ),
    trail(
      item(1, "Players", "https://swishrank.com/players/"),
      item(
        2,
        "A.J. Lawson",
        "https://swishrank.com/players/a-j-lawson-4067017/",
      ),
    ),
  );
  assert.deepEqual(
    structuredData(
      { kind: "record", season: then },
      { label: "2015–16" },
      "2015–16 track record",
      url,
    ),
    trail(
      item(1, "Track record", "https://swishrank.com/record/"),
      item(2, "2015–16 track record", "https://swishrank.com/record/2015-16/"),
    ),
  );
  assert.deepEqual(
    structuredData(
      { kind: "record" },
      { label: "2026–27" },
      "Track record",
      url,
    ),
    [],
  );
});

test("a game page's document title gives the score once it is played, away team first, and before that says it is a prediction", () => {
  const team = (short: string) => ({
    name: short,
    short,
    color: "000000",
    alternateColor: "ffffff",
  });
  const played: Game = {
    id: "1",
    t: "2015-10-28T00:00Z",
    home: "CHI",
    away: "CLE",
    hs: 97,
    as: 95,
    final: true,
    neutral: false,
    note: null,
  };
  const ahead: Game = {
    id: "2",
    t: "2015-12-03T01:00Z",
    home: "CHI",
    away: "CLE",
    hs: null,
    as: null,
    final: false,
    neutral: false,
    note: null,
  };
  const model = compute({
    season: "2015-16",
    teams: { CHI: team("Bulls"), CLE: team("Cavaliers") },
    games: [played, ahead],
  });
  assert.equal(
    gameTitle({ model }, gameView(model, played)),
    "Cavaliers 95, Bulls 97, Oct 27, 2015",
  );
  assert.equal(
    gameTitle({ model }, gameView(model, ahead)),
    "Cavaliers vs Bulls prediction and win probability, Dec 2, 2015",
  );
});

test("a per-season track record description handles played seasons with Vegas, without Vegas, and young seasons with no games", async () => {
  const { seasonRecordTitle, seasonRecordDescription } =
    await import("./meta.ts");
  assert.equal(
    seasonRecordTitle({ label: "2025–26" }),
    "2025–26 NBA prediction accuracy and track record",
  );
  assert.equal(
    seasonRecordDescription("2025–26", "1,322", "66.5%", {
      model: "0.6010",
      vegas: "0.5940",
    }),
    "How SwishRank's pre-game win chances scored on 1,322 NBA games in 2025–26: the favorite won 66.5%. On the games Vegas priced, the model's log loss is 0.6010 and Vegas's 0.5940, where lower is better.",
  );
  assert.equal(
    seasonRecordDescription("2026–27", "15", "60.0%"),
    "How SwishRank's pre-game win chances scored on 15 NBA games in 2026–27: the favorite won 60.0%.",
  );
  assert.equal(
    seasonRecordDescription("2026–27", "0"),
    "How SwishRank's pre-game win chances score in the 2026–27 NBA season.",
  );
});

test("structuredData emits SportsEvent, SportsTeam, Person, and compare breadcrumb when entity details are supplied", () => {
  const url = (route: Route) => `https://swishrank.com${routePath(route)}`;
  const now = { id: "2026-27", current: true };
  const game = {
    t: "2026-12-03T00:00Z",
    home: "PHI",
    away: "DEN",
    neutral: false,
  };
  const gameLd = structuredData(
    { kind: "game", season: now, game },
    { label: "2026–27" },
    "Nuggets at 76ers",
    url,
    {
      game: {
        awayName: "Denver Nuggets",
        homeName: "Philadelphia 76ers",
        startDate: game.t,
        final: false,
        awayScore: null,
        homeScore: null,
      },
    },
  );
  assert.equal(gameLd.length, 2);
  const ev = gameLd[1] as Record<string, unknown>;
  assert.equal(ev["@type"], "SportsEvent");
  assert.equal(ev.startDate, game.t);
  assert.equal(
    (ev.homeTeam as Record<string, unknown>).name,
    "Philadelphia 76ers",
  );
  assert.equal((ev.awayTeam as Record<string, unknown>).name, "Denver Nuggets");

  const teamLd = structuredData(
    { kind: "team", season: now, abbr: "OKC" },
    { label: "2026–27" },
    "Oklahoma City Thunder",
    url,
    {
      team: { name: "Oklahoma City Thunder" },
    },
  );
  assert.equal(teamLd.length, 2);
  assert.equal((teamLd[1] as Record<string, unknown>)["@type"], "SportsTeam");
  assert.equal(
    (teamLd[1] as Record<string, unknown>).name,
    "Oklahoma City Thunder",
  );

  const playerLd = structuredData(
    { kind: "player", id: 3112335, name: "Nikola Jokić" },
    { label: "2026–27" },
    "Nikola Jokić",
    url,
    {
      player: { name: "Nikola Jokić", teamName: "Denver Nuggets" },
    },
  );
  assert.equal(playerLd.length, 2);
  assert.equal((playerLd[1] as Record<string, unknown>)["@type"], "Person");
  assert.equal((playerLd[1] as Record<string, unknown>).name, "Nikola Jokić");

  const compareLd = structuredData(
    { kind: "compare" },
    { label: "2026–27" },
    "Compare NBA players",
    url,
  );
  assert.equal(compareLd.length, 1);
  assert.equal(
    (compareLd[0] as { "@type": string })["@type"],
    "BreadcrumbList",
  );
});
