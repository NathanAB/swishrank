// npm run odds -- [--all | season ...]: a finished season's championship odds history, each team's title and
// playoff chances on every day of the full season including playoffs (src/lib/odds.ts), written to
// src/data/odds/<season>.json for its home page. A finished season never changes, so this runs once when a season
// ends, and again for every season when the model or the simulation changes: `--all` writes every finished season
// again. Without seasons it writes every finished season that has no file yet.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { DraftFile } from "../src/lib/draft.ts";
import { compute, fitModel, type SeasonData } from "../src/lib/elo.ts";
import { siteInputs } from "../src/lib/inputs.ts";
import { daySeed, HISTORY_RUNS, oddsDay, toHistoryFile } from "../src/lib/odds.ts";
import { parseBox } from "../src/lib/players.ts";
import { DRIFT, setupAt, simulate } from "../src/lib/project.ts";
import { absenceContext, minutesTable, playoffRatings } from "../src/lib/returns.ts";
import { regularSeasonEnd } from "../src/lib/teams.ts";

const read = (path: string): unknown => {
  const url = new URL(`../src/data/${path}`, import.meta.url);
  return existsSync(url) ? JSON.parse(readFileSync(url, "utf8")) : undefined;
};
const list = read("seasons.json") as { id: string; end?: string }[];
const ids = list.map((s) => s.id).sort();
const finished = list.filter((s) => s.end).map((s) => s.id).sort();
const all = process.argv.includes("--all");
const asked = process.argv.slice(2).filter((a) => a !== "--all");
for (const id of asked) if (!finished.includes(id)) throw new Error(`${id} is not a finished season in src/data/seasons.json`);
const targets = all ? finished : asked.length ? asked : finished.filter((id) => !existsSync(new URL(`../src/data/odds/${id}.json`, import.meta.url)));

const files = ids.map((id) => ({ data: read(`games/${id}.json`) as SeasonData, box: read(`box/${id}.json`), preseason: read(`preseason/${id}.json`), injuries: read(`injuries/${id}.json`), nbaReports: read(`nba-reports/${id}.json`) }));
const inputs = siteInputs(files, read("draft.json") as DraftFile);
mkdirSync(new URL("../src/data/odds/", import.meta.url), { recursive: true });
for (const id of targets) {
  const t0 = Date.now();
  const file = files.find((f) => f.data.season === id)!;
  const inp = inputs.get(id);
  const model = compute(file.data, inp);
  const end = regularSeasonEnd(model) ?? model.series.at(-1)!.day;
  const box = file.box === undefined ? { season: id, games: {} } : parseBox(file.box, id);
  const prev = files.find((f) => f.data.season === ids[ids.indexOf(id) - 1]);
  const prevBox = prev?.box === undefined ? undefined : parseBox(prev.box, prev.data.season);
  const ret = {
    model,
    fits: inp ? fitModel(file.data, inp) : [],
    away: undefined,
    context: absenceContext(file.data, box),
    minutes: minutesTable(box, prevBox, file.data),
    end,
  };
  const days = model.series.map((s) => s.day);
  const history = days.map((day) =>
    oddsDay(day, simulate(setupAt(model, day, DRIFT, { playoffRatings: playoffRatings(ret, day) }), HISTORY_RUNS, daySeed(day))),
  );
  writeFileSync(new URL(`../src/data/odds/${id}.json`, import.meta.url), JSON.stringify(toHistoryFile(id, HISTORY_RUNS, history)) + "\n");
  console.log(`${id}: ${days.length} days in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
