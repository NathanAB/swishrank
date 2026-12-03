import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";

// The odds read the data through import.meta.glob, so they load through Vite, as the dev server loads them.
const server = await createServer({ root: new URL("../..", import.meta.url).pathname, configFile: false, logLevel: "error", server: { middlewareMode: true, hmr: false, watch: null }, appType: "custom", optimizeDeps: { noDiscovery: true, include: [] } });
after(() => server.close());
const { allSeasons, currentSeason } = (await server.ssrLoadModule("/src/lib/season.ts")) as typeof import("./season.ts");
const { currentOdds, oddsHistory } = (await server.ssrLoadModule("/src/lib/season-odds.ts")) as typeof import("./season-odds.ts");

test("the season in progress has odds for every team, after its latest day, its title race ending on them", async () => {
  const season = currentSeason();
  const odds = currentOdds();
  assert.ok(odds);
  assert.deepEqual(Object.keys(odds.teams).sort(), [...season.model.abbrs].sort());
  const total = Object.values(odds.teams).reduce((s, o) => s + o.playoffs, 0);
  assert.ok(Math.abs(total - 1600) < 2, `playoff places ${total}`);
  const last = odds.history[odds.history.length - 1];
  assert.equal(last.day, odds.day);
  for (const [a, o] of Object.entries(odds.teams)) assert.equal(last.title[a], o.title);
  assert.ok(odds.history.every((d, i) => i === 0 || d.day > odds.history[i - 1].day));
  assert.ok(odds.matchups.finals.length > 0 && odds.matchups.firstRound.East.length > 0 && odds.matchups.firstRound.West.length > 0);
  assert.ok(odds.cuts.East.top6.p50 >= odds.cuts.East.playIn.p50);
  assert.ok(odds.cuts.West.top6.p50 >= odds.cuts.West.playIn.p50);

  // Verify pre-game matchup anatomy matches model.gaps on upcoming games without starting a second Vite server.
  const { seasonInputs } = (await server.ssrLoadModule("/src/lib/season.ts")) as typeof import("./season.ts");
  const { matchupPreview } = (await server.ssrLoadModule("/src/lib/matchup.ts")) as typeof import("./matchup.ts");
  const inputs = seasonInputs(season.id);
  for (const game of season.model.upcoming.slice(0, 6)) {
    const p = matchupPreview(season.model, inputs, undefined, game, { nameOf: (id) => `P${id}`, linkOf: () => undefined });
    assert.ok(p && Math.abs(p.result.totalGap - season.model.gaps[game.id]) < 0.6, `gap agrees for ${game.id}`);
  }
});

test("every finished season has its title race on file, through its regular season", () => {
  for (const season of allSeasons().filter((s) => !s.current)) {
    const race = oddsHistory(season);
    assert.ok(race && race.length > 100, `${season.id} has no title race in src/data/odds/ (npm run odds -- ${season.id})`);
    assert.deepEqual(Object.keys(race[0].title).sort(), [...season.model.abbrs].sort(), season.id);
  }
});

test("the odds bring a player out for weeks back on his return date, though it is within 21 days", async () => {
  const { seasonInputs } = (await server.ssrLoadModule("/src/lib/season.ts")) as typeof import("./season.ts");
  const { fitModel, shownLineups } = (await server.ssrLoadModule("/src/lib/elo.ts")) as typeof import("./elo.ts");
  const { longAbsences } = (await server.ssrLoadModule("/src/lib/inputs.ts")) as typeof import("./inputs.ts");
  const { parseArchive } = (await server.ssrLoadModule("/src/lib/injuries.ts")) as typeof import("./injuries.ts");
  const { parseBox } = (await server.ssrLoadModule("/src/lib/players.ts")) as typeof import("./players.ts");
  const { returnsOutlook } = (await server.ssrLoadModule("/src/lib/returns.ts")) as typeof import("./returns.ts");
  const { readFileSync } = await import("node:fs");
  const read = (path: string) => JSON.parse(readFileSync(new URL(`../data/${path}`, import.meta.url), "utf8"));
  const m = allSeasons().find((s) => s.id === "2026-27")!.model;
  const inputs = seasonInputs("2026-27")!;
  const box = parseBox(read("box/2026-27.json"), "2026-27");
  const away = longAbsences(m.data, box, parseArchive(read("injuries/2026-27.json"), "2026-27"));
  // Ja Morant, out from Oct 30 with a return date of Dec 1: on Nov 11 that date is 20 days away.
  const outlook = returnsOutlook({ model: m, fits: fitModel(m.data, inputs), usual: shownLineups(m.data, inputs.players!.rotation), away, minutes: () => 30, end: "2027-04-11" }, "2026-11-11");
  assert.ok(outlook.POR.some((s) => s.day === "2026-12-01"), `Portland's steps: ${outlook.POR.map((s) => s.day).join(", ")}`);
});

test("on a fixed past day, short/medium absences, partially-decayed long absences, and recently-returned players all step back", async () => {
  const { seasonInputs } = (await server.ssrLoadModule("/src/lib/season.ts")) as typeof import("./season.ts");
  const { fitModel, shownLineups } = (await server.ssrLoadModule("/src/lib/elo.ts")) as typeof import("./elo.ts");
  const { longAbsences } = (await server.ssrLoadModule("/src/lib/inputs.ts")) as typeof import("./inputs.ts");
  const { parseArchive } = (await server.ssrLoadModule("/src/lib/injuries.ts")) as typeof import("./injuries.ts");
  const { parseBox, usualRotations } = (await server.ssrLoadModule("/src/lib/players.ts")) as typeof import("./players.ts");
  const { absenceContext, minutesTable, returnsOutlook } = (await server.ssrLoadModule("/src/lib/returns.ts")) as typeof import("./returns.ts");
  const { readFileSync } = await import("node:fs");
  const read = (path: string) => JSON.parse(readFileSync(new URL(`../data/${path}`, import.meta.url), "utf8"));
  const m = allSeasons().find((s) => s.id === "2026-27")!.model;
  const prev = allSeasons().find((s) => s.id === "2025-26")!.model;
  const inputs = seasonInputs("2026-27")!;
  const box = parseBox(read("box/2026-27.json"), "2026-27");
  const prevBox = parseBox(read("box/2025-26.json"), "2025-26");
  const archive = parseArchive(read("injuries/2026-27.json"), "2026-27");
  const usual = shownLineups(m.data, usualRotations([{ data: prev.data, box: prevBox }, { data: m.data, box }]).get("2026-27"));
  const outlook = returnsOutlook(
    {
      model: m,
      fits: fitModel(m.data, inputs),
      usual,
      away: longAbsences(m.data, box, archive),
      context: absenceContext(m.data, box, archive),
      minutes: minutesTable(box, prevBox, m.data),
      end: "2027-04-12",
    },
    "2026-12-02",
  );
  // Evan Mobley (CLE): Out with returnDate 2026-12-10, never triggered > 21-day longAbsences.
  assert.ok(outlook.CLE.some((s) => s.day === "2026-12-10"), `Cleveland steps: ${outlook.CLE.map((s) => s.day).join(", ")}`);
  // Stephen Curry (GS): in longAbsences with a 6-minute game still inside the last-10 window; Dec 7 return should lift GS substantially.
  const gsDec7 = outlook.GS.find((s) => s.day === "2026-12-07");
  assert.ok(gsDec7 && gsDec7.rating > outlook.GS[0].rating + 15, `GS steps: ${outlook.GS.map((s) => `${s.day}:${s.rating.toFixed(1)}`).join(", ")}`);
  // Ja Morant (POR): just returned from injury, still diluted in last-10 window; steps back next day.
  assert.ok(outlook.POR.some((s) => s.day === "2026-12-03"), `Portland steps: ${outlook.POR.map((s) => s.day).join(", ")}`);
});
