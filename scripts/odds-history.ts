// npm run odds -- [--all | season ...]: a finished season's championship odds history, each team's title and
// playoff chances on every day of the full season including playoffs (src/lib/odds.ts), written to
// src/data/odds/<season>.json for its home page. A finished season never changes, so this runs once when a season
// ends, and again for every season when the model or the simulation changes: `--all` writes every finished season
// again. Without seasons it writes every finished season that has no file yet.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { DraftFile } from "../src/lib/draft.ts";
import { compute, fitModel, shownLineups, type FitDay, type SeasonData } from "../src/lib/elo.ts";
import { parseArchive } from "../src/lib/injuries.ts";
import { longAbsences, siteInputs } from "../src/lib/inputs.ts";
import { daySeed, HISTORY_RUNS, oddsDay, toHistoryFile } from "../src/lib/odds.ts";
import { parseBox, usualRotations, type Athlete } from "../src/lib/players.ts";
import { DRIFT, setupAt, simulate } from "../src/lib/project.ts";
import { absenceContext, minutesTable, playoffRatings, returnsOutlook } from "../src/lib/returns.ts";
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
const boxed = files.map((f) => ({ data: f.data, box: f.box === undefined ? { season: f.data.season, games: {} } : parseBox(f.box, f.data.season) }));
const rotations = usualRotations(boxed);
const fitsBySeason = new Map<string, FitDay[]>();
const fitsOf = (sid: string): FitDay[] => {
  let f = fitsBySeason.get(sid);
  if (!f) {
    const file = files.find((x) => x.data.season === sid)!;
    const inp = inputs.get(sid);
    f = inp ? fitModel(file.data, inp) : [];
    fitsBySeason.set(sid, f);
  }
  return f;
};
mkdirSync(new URL("../src/data/odds/", import.meta.url), { recursive: true });
for (const id of targets) {
  const t0 = Date.now();
  const idx = ids.indexOf(id);
  const file = files[idx];
  const inp = inputs.get(id);
  const model = compute(file.data, inp);
  const regEnd = regularSeasonEnd(model) ?? model.series.at(-1)!.day;
  const box = boxed[idx].box;
  const prevBox = idx > 0 ? boxed[idx - 1].box : undefined;
  const archive = file.injuries === undefined ? undefined : parseArchive(file.injuries, id);
  const fallbackValues = new Map<Athlete, number>();
  for (let i = 0; i < idx; i++) {
    const lastFit = fitsOf(ids[i]).at(-1)?.after;
    if (lastFit) for (const [athlete, value] of lastFit.v) fallbackValues.set(athlete, value);
  }
  const ret = {
    model,
    fits: fitsOf(id),
    usual: shownLineups(file.data, rotations.get(id)),
    away: archive === undefined ? undefined : longAbsences(file.data, box, archive),
    context: absenceContext(file.data, box, archive),
    minutes: minutesTable(box, prevBox, file.data),
    fallbackValues,
    end: regEnd,
  };
  const days = model.series.map((s) => s.day);
  const history = days.map((day) => {
    const dayEnd = day > regEnd ? day : regEnd;
    const outlook = returnsOutlook({ ...ret, end: dayEnd }, day);
    return oddsDay(day, simulate(setupAt(model, day, DRIFT, { outlook, playoffRatings: playoffRatings(ret, day, outlook) }), HISTORY_RUNS, daySeed(day)));
  });
  writeFileSync(new URL(`../src/data/odds/${id}.json`, import.meta.url), JSON.stringify(toHistoryFile(id, HISTORY_RUNS, history)) + "\n");
  console.log(`${id}: ${days.length} days in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
