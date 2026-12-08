// npm run expert-check: the players ranking beside expert judgments, as a sanity check (src/lib/expert-check.ts).
// For each finished season it ranks the players under the site's model on the regular season's last day and sets
// them beside that season's All-NBA and MVP votes; for each of The Ringer's Top 100 snapshots it ranks them on the
// snapshot's day. Both rankings are shown: the per-48 rating, and points a game over replacement, which the players
// page ranks by and which this reads off the same ledger as the page (src/lib/player-total.ts). It prints the players the two sides rank far apart, and one rank correlation per list for scale.
// The expert data are in scripts/expert-lists/, with their sources in SOURCES.md. About two minutes.
//
//   npm run expert-check
import { existsSync, readFileSync } from "node:fs";
import type { DraftFile } from "../src/lib/draft.ts";
import {
  dayKey,
  ELO_PER_SIGMA,
  fitModel,
  PARAMS,
  type SeasonData,
} from "../src/lib/elo.ts";
import {
  awardFlags,
  awardGames,
  listFlags,
  matchNames,
  ranks,
  spearman,
  type Basis,
  type Flag,
  type Rated,
  type Votes,
} from "../src/lib/expert-check.ts";
import { siteInputs } from "../src/lib/inputs.ts";
import { ledger, type Played } from "../src/lib/player-total.ts";
import type { Athlete } from "../src/lib/players.ts";
import { stage } from "../src/lib/teams.ts";

const read = (path: string): unknown => {
  const url = new URL(path, import.meta.url);
  return existsSync(url) ? JSON.parse(readFileSync(url, "utf8")) : undefined;
};
const data = (path: string) => read(`../src/data/${path}`);
const list = data("seasons.json") as { id: string; end?: string }[];
const ids = list.map((s) => s.id).sort();
const files = ids.map((id) => ({
  data: data(`games/${id}.json`) as SeasonData,
  box: data(`box/${id}.json`),
  preseason: data(`preseason/${id}.json`),
  injuries: data(`injuries/${id}.json`),
  nbaReports: data(`nba-reports/${id}.json`),
}));
const names = data("players.json") as Record<string, string>;
const awards = read("./expert-lists/awards.json") as Record<string, Votes>;
const ringer = read("./expert-lists/ringer.json") as {
  date: string;
  players: string[];
}[];
const inputs = siteInputs(files, data("draft.json") as DraftFile);
const SCALE = ELO_PER_SIGMA / PARAMS.sigma;

type Box = { games: Record<string, Record<string, number[][]>> };
/** Each season's games with box lines, in date order, with their day and lines as the ledger reads them. */
const played = new Map(
  ids.map((id, k) => {
    const box = (files[k].box as Box | undefined)?.games ?? {};
    const games = [...files[k].data.games]
      .filter((g) => box[g.id])
      .sort((a, b) => a.t.localeCompare(b.t));
    return [
      id,
      games.map((g) => ({
        day: dayKey(g.t),
        lines: Object.entries(box[g.id]).flatMap(([abbr, ls]): Played[] =>
          ls.map((l) => ({ abbr, athlete: l[0], minutes: l[1] })),
        ),
      })),
    ] as const;
  }),
);
const fits = new Map<string, ReturnType<typeof fitModel>>();
const fitOf = (id: string) =>
  fits.get(id) ??
  fits.set(id, fitModel(files[ids.indexOf(id)].data, inputs.get(id)!)).get(id)!;

/**
 * The rated players of season `id` after the games of `day`, read as the timeline walk reads them: every box line to
 * that day through one ledger, and, on a day after the season's last game and before the next's first, each player on
 * the team he opens the next season with.
 */
function ratedOn(id: string, day: string): Rated[] {
  const fit = fitOf(id)
    .filter((d) => d.day <= day)
    .at(-1)?.after;
  if (!fit) return [];
  const book = ledger();
  for (const s of ids.slice(0, ids.indexOf(id) + 1)) {
    book.season();
    for (const g of played.get(s)!) if (g.day <= day) book.game(g.day, g.lines);
  }
  const next = played.get(ids[ids.indexOf(id) + 1] ?? "");
  // Only a day after the season's last game, playoffs included, is the next season's preseason.
  if (
    next?.length &&
    day > (played.get(id)!.at(-1)?.day ?? "") &&
    next[0].day > day
  ) {
    book.season();
    for (const g of [...next].reverse())
      for (const l of g.lines) book.join(l.athlete, l.abbr);
  }
  const rates = new Map([...fit.v].map(([a, v]) => [a, v * SCALE]));
  const games = new Map<Athlete, number>();
  for (const g of played.get(id)!)
    if (g.day <= day)
      for (const l of g.lines)
        games.set(l.athlete, (games.get(l.athlete) ?? 0) + 1);
  return [...book.totals(rates)].map(([a, total]) => ({
    id: a,
    name: names[a] ?? `Player ${a}`,
    rate: rates.get(a)!,
    total,
    games: games.get(a) ?? 0,
  }));
}

const BASES: Basis[] = ["rate", "total"];
const LABEL: Record<Basis, string> = {
  rate: "per-48 rating",
  total: "points a game over replacement",
};
const show = (f: Flag) =>
  `${f.name} (ours ${f.ours ?? "-"}, theirs ${f.theirs ?? "-"}: ${f.why})`;
const tally = new Map<string, Map<Basis, number>>();
const count = (basis: Basis, flags: Flag[]) => {
  for (const f of flags) {
    const t = tally.get(f.name) ?? new Map();
    t.set(basis, (t.get(basis) ?? 0) + 1);
    tally.set(f.name, t);
  }
};
const summary: string[] = [];

for (const id of ids) {
  const votes = awards[id];
  if (!votes) continue;
  const regular = files[ids.indexOf(id)].data.games
    .filter((g) => g.final && stage(g.note).phase === "regular")
    .map((g) => dayKey(g.t))
    .sort()
    .at(-1)!;
  const rows = ratedOn(id, regular);
  const { ids: matched, unmatched } = matchNames(
    votes.allNba.map((v) => v.name),
    rows,
  );
  console.log(
    `\n## ${id} awards, ranked after ${regular}${unmatched.length ? ` (unmatched: ${unmatched.join(", ")})` : ""}`,
  );
  for (const basis of BASES) {
    const ours = ranks(rows, basis);
    const pairs = votes.allNba.flatMap((v) => {
      const o = matched.has(v.name)
        ? ours.get(matched.get(v.name)!)
        : undefined;
      return o === undefined ? [] : [[-v.points, o] as const];
    });
    const flags = awardFlags(votes, rows, ours, awardGames(id));
    count(basis, flags);
    const rho = spearman(pairs);
    summary.push(`${id} All-NBA\t${basis}\t${rho.toFixed(2)}\t${flags.length}`);
    console.log(
      `${LABEL[basis]}: All-NBA points against our rank, Spearman ${rho.toFixed(2)} over ${pairs.length}; ${flags.length} flagged`,
    );
    for (const f of flags) console.log(`  ${show(f)}`);
  }
}

for (const snap of ringer) {
  // A list from before a season's first game is set beside the season before, as it ended.
  const id = [...ids]
    .reverse()
    .find((s) =>
      files[ids.indexOf(s)].data.games.some((g) => dayKey(g.t) <= snap.date),
    );
  if (!id) continue;
  const rows = ratedOn(id, snap.date);
  const { ids: matched, unmatched } = matchNames(snap.players, rows);
  console.log(
    `\n## The Ringer, ${snap.date} (${id})${unmatched.length ? ` (unmatched: ${unmatched.join(", ")})` : ""}`,
  );
  for (const basis of BASES) {
    const ours = ranks(rows, basis);
    const pairs = snap.players.flatMap((n, i) => {
      const o = matched.has(n) ? ours.get(matched.get(n)!) : undefined;
      return o === undefined ? [] : [[i + 1, o] as const];
    });
    const flags = listFlags(snap.players, rows, ours);
    count(basis, flags);
    const rho = spearman(pairs);
    summary.push(
      `Ringer ${snap.date}\t${basis}\t${rho.toFixed(2)}\t${flags.length}`,
    );
    console.log(
      `${LABEL[basis]}: Spearman ${rho.toFixed(2)} over ${pairs.length}; ${flags.length} flagged`,
    );
    for (const f of flags) console.log(`  ${show(f)}`);
  }
}

console.log(
  "\n## Summary: list, basis, Spearman, players flagged\n" + summary.join("\n"),
);
console.log(
  "\n## Flagged most often (per-48 rating / points a game over replacement)",
);
for (const [name, t] of [...tally]
  .sort((a, b) => Math.max(...b[1].values()) - Math.max(...a[1].values()))
  .slice(0, 25))
  console.log(`${name}: ${t.get("rate") ?? 0} / ${t.get("total") ?? 0}`);
