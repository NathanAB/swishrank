// npm run expert-check: the players ranking beside expert judgments, as a sanity check (src/lib/expert-check.ts).
// For each finished season it ranks the players under the site's model on the regular season's last day and sets
// them beside that season's All-NBA and MVP votes; for each of The Ringer's Top 100 snapshots it ranks them on the
// snapshot's day. Both rankings a players page could use are shown: the per-48 rating and points a game over
// replacement. It prints the players the two sides rank far apart, and one rank correlation per list for scale.
// The expert data are in scripts/expert-lists/, with their sources in SOURCES.md. About two minutes.
//
//   npm run expert-check
import { existsSync, readFileSync } from "node:fs";
import type { DraftFile } from "../src/lib/draft.ts";
import { dayKey, ELO_PER_SIGMA, fitModel, PARAMS, type SeasonData } from "../src/lib/elo.ts";
import { awardFlags, listFlags, matchNames, ranks, spearman, type Basis, type Flag, type Rated, type Votes } from "../src/lib/expert-check.ts";
import { siteInputs } from "../src/lib/inputs.ts";
import { MIN_MINUTES } from "../src/lib/player-timeline.ts";
import type { Athlete } from "../src/lib/players.ts";
import { stage } from "../src/lib/teams.ts";

const read = (path: string): unknown => {
  const url = new URL(path, import.meta.url);
  return existsSync(url) ? JSON.parse(readFileSync(url, "utf8")) : undefined;
};
const data = (path: string) => read(`../src/data/${path}`);
const list = data("seasons.json") as { id: string; end?: string }[];
const ids = list.map((s) => s.id).sort();
const files = ids.map((id) => ({ data: data(`games/${id}.json`) as SeasonData, box: data(`box/${id}.json`), preseason: data(`preseason/${id}.json`), injuries: data(`injuries/${id}.json`), nbaReports: data(`nba-reports/${id}.json`) }));
const names = data("players.json") as Record<string, string>;
const awards = read("./expert-lists/awards.json") as Record<string, Votes>;
const ringer = read("./expert-lists/ringer.json") as { date: string; players: string[] }[];
const inputs = siteInputs(files, data("draft.json") as DraftFile);
const SCALE = ELO_PER_SIGMA / PARAMS.sigma;

type Box = { games: Record<string, Record<string, number[][]>> };
const dayOf = new Map(files.flatMap((f) => f.data.games.map((g) => [g.id, dayKey(g.t)] as const)));
/** Every box line by season, with its game's day: [athlete, minutes, day]. */
const lines = new Map(ids.map((id, k) => [id, Object.entries((files[k].box as Box | undefined)?.games ?? {}).flatMap(([game, sides]) => Object.values(sides).flatMap((ls) => ls.map((l) => [l[0], l[1], dayOf.get(game) ?? ""] as const)))]));
const fits = new Map<string, ReturnType<typeof fitModel>>();
const fitOf = (id: string) => fits.get(id) ?? fits.set(id, fitModel(files[ids.indexOf(id)].data, inputs.get(id)!)).get(id)!;

/** The rated players of season `id` after the games of `day`: the site's rule, MIN_MINUTES career minutes by then. */
function ratedOn(id: string, day: string): Rated[] {
  const fit = fitOf(id).filter((d) => d.day <= day).at(-1)?.after;
  if (!fit) return [];
  const career = new Map<Athlete, number>(), season = new Map<Athlete, { min: number; games: number }>();
  for (const s of ids.slice(0, ids.indexOf(id) + 1)) for (const [a, min, d] of lines.get(s)!) {
    if (s === id && d > day) continue;
    career.set(a, (career.get(a) ?? 0) + min);
    if (s === id) { const t = season.get(a) ?? { min: 0, games: 0 }; t.min += min; t.games++; season.set(a, t); }
  }
  return [...fit.v].filter(([a]) => (career.get(a) ?? 0) >= MIN_MINUTES).map(([a, v]) => {
    const s = season.get(a) ?? { min: 0, games: 0 };
    return { id: a, name: names[a] ?? `Player ${a}`, rate: v * SCALE, mpg: s.games ? s.min / s.games : 0, games: s.games };
  });
}

const BASES: Basis[] = ["rate", "total"];
const LABEL: Record<Basis, string> = { rate: "per-48 rating", total: "points a game over replacement" };
const show = (f: Flag) => `${f.name} (ours ${f.ours ?? "-"}, theirs ${f.theirs ?? "-"}: ${f.why})`;
const tally = new Map<string, Map<Basis, number>>();
const count = (basis: Basis, flags: Flag[]) => { for (const f of flags) { const t = tally.get(f.name) ?? new Map(); t.set(basis, (t.get(basis) ?? 0) + 1); tally.set(f.name, t); } };
const summary: string[] = [];

for (const id of ids) {
  const votes = awards[id];
  if (!votes) continue;
  const regular = files[ids.indexOf(id)].data.games.filter((g) => g.final && stage(g.note).phase === "regular").map((g) => dayKey(g.t)).sort().at(-1)!;
  const rows = ratedOn(id, regular);
  const { ids: matched, unmatched } = matchNames(votes.allNba.map((v) => v.name), rows);
  console.log(`\n## ${id} awards, ranked after ${regular}${unmatched.length ? ` (unmatched: ${unmatched.join(", ")})` : ""}`);
  for (const basis of BASES) {
    const ours = ranks(rows, basis);
    const pairs = votes.allNba.flatMap((v) => { const o = matched.has(v.name) ? ours.get(matched.get(v.name)!) : undefined; return o === undefined ? [] : [[-v.points, o] as const]; });
    const flags = awardFlags(votes, rows, ours);
    count(basis, flags);
    const rho = spearman(pairs);
    summary.push(`${id} All-NBA\t${basis}\t${rho.toFixed(2)}\t${flags.length}`);
    console.log(`${LABEL[basis]}: All-NBA points against our rank, Spearman ${rho.toFixed(2)} over ${pairs.length}; ${flags.length} flagged`);
    for (const f of flags) console.log(`  ${show(f)}`);
  }
}

for (const snap of ringer) {
  // A list from before a season's first game is set beside the season before, as it ended.
  const id = [...ids].reverse().find((s) => files[ids.indexOf(s)].data.games.some((g) => dayKey(g.t) <= snap.date));
  if (!id) continue;
  const rows = ratedOn(id, snap.date);
  const { ids: matched, unmatched } = matchNames(snap.players, rows);
  console.log(`\n## The Ringer, ${snap.date} (${id})${unmatched.length ? ` (unmatched: ${unmatched.join(", ")})` : ""}`);
  for (const basis of BASES) {
    const ours = ranks(rows, basis);
    const pairs = snap.players.flatMap((n, i) => { const o = matched.has(n) ? ours.get(matched.get(n)!) : undefined; return o === undefined ? [] : [[i + 1, o] as const]; });
    const flags = listFlags(snap.players, rows, ours);
    count(basis, flags);
    const rho = spearman(pairs);
    summary.push(`Ringer ${snap.date}\t${basis}\t${rho.toFixed(2)}\t${flags.length}`);
    console.log(`${LABEL[basis]}: Spearman ${rho.toFixed(2)} over ${pairs.length}; ${flags.length} flagged`);
    for (const f of flags) console.log(`  ${show(f)}`);
  }
}

console.log("\n## Summary: list, basis, Spearman, players flagged\n" + summary.join("\n"));
console.log("\n## Flagged most often (per-48 rating / points a game over replacement)");
for (const [name, t] of [...tally].sort((a, b) => Math.max(...b[1].values()) - Math.max(...a[1].values())).slice(0, 25)) console.log(`${name}: ${t.get("rate") ?? 0} / ${t.get("total") ?? 0}`);
