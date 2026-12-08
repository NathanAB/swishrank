// PROTOTYPE, throwaway. Question: what number should the players page rank by, so the list reads as "who are the best
// players"? The site's rating is the model's fitted player value: a per-48-minute rate whose on-court part (src/lib/
// on-court.ts) splits credit between teammates loosely, because game prediction barely sees that split. This tries two
// display-only changes, leaving the model and its predictions alone:
//   1. the on-court part refitted at a bigger ridge (more pull toward the box score), chosen by how well the display
//      rating predicts NEXT season's stint margins, a test that does see how credit is split between teammates;
//   2. ranking by impact, what the player's team loses without him (src/lib/elo.ts slotWorth), which counts minutes.
//
//   node scripts/prototype-display-rating.ts
import { existsSync, readFileSync } from "node:fs";
import type { DraftFile } from "../src/lib/draft.ts";
import {
  compute,
  ELO_PER_SIGMA,
  finalDays,
  fitModel,
  PARAMS,
  slotWorth,
  type Abbr,
  type Fit,
  type SeasonData,
} from "../src/lib/elo.ts";
import { siteInputs } from "../src/lib/inputs.ts";
import { onCourtRatings } from "../src/lib/on-court.ts";
import type { Athlete, BoxRatings, Lineup } from "../src/lib/players.ts";
import { parseStints, type SeasonStints } from "../src/lib/stints.ts";
import { V5 } from "../src/lib/v5.ts";

const RIDGES = [750, 1500, 3000, 6000, 12000, 25000, 50000, Infinity];
const WATCH: Record<string, Athlete> = { Queta: 4397424 };

const t0 = Date.now();
const lap = (what: string) =>
  console.error(`${((Date.now() - t0) / 1000).toFixed(0)}s ${what}`);
const read = (path: string): unknown => {
  const url = new URL(`../src/data/${path}`, import.meta.url);
  return existsSync(url) ? JSON.parse(readFileSync(url, "utf8")) : undefined;
};
const list = read("seasons.json") as { id: string; end?: string }[];
const ids = list.map((s) => s.id).sort();
const names = read("players.json") as Record<string, string>;
const nameOf = (a: Athlete) => names[a] ?? `#${a}`;
const files = ids.map((id) => ({
  data: read(`games/${id}.json`) as SeasonData,
  box: read(`box/${id}.json`),
  preseason: read(`preseason/${id}.json`),
  injuries: read(`injuries/${id}.json`),
  nbaReports: read(`nba-reports/${id}.json`),
}));
const inputs = siteInputs(files, read("draft.json") as DraftFile);
lap("site inputs");

const stintsOf = new Map<string, SeasonStints | undefined>(
  ids.map((id) => {
    const p = new URL(`./stints/${id}.json`, import.meta.url);
    return [
      id,
      existsSync(p)
        ? parseStints(JSON.parse(readFileSync(p, "utf8")), id)
        : undefined,
    ];
  }),
);
const boxBy = new Map(
  ids.map((id) => [id, inputs.get(id)!.players!.boxRatings! as BoxRatings]),
);
const current = ids.at(-1)!;
const curData = files.at(-1)!.data;
const curDays = finalDays(curData);
const lastDay = curDays.at(-1)!.day;
// Refit every E game days, E the current season's game days so far: its last refit lands on its latest day, and every
// season's end-of-season refit is the same whatever E is, so this matches the site's daily refits where it is read.
const E = curDays.length;

const { a } = PARAMS.players;
const { weight } = V5.onCourt;
const SCALE = ELO_PER_SIGMA / PARAMS.sigma;

// Residuals for each ridge: Infinity is the box rating alone.
const resid = new Map<number, Map<string, BoxRatings>>();
for (const ridge of RIDGES) {
  if (ridge === Infinity) {
    resid.set(
      ridge,
      new Map(
        [...boxBy].map(([id, b]) => [
          id,
          {
            athletes: b.athletes,
            start: new Float64Array(b.start.length),
            after: new Map(
              [...b.after].map(([d, v]) => [d, new Float64Array(v.length)]),
            ),
          },
        ]),
      ),
    );
    continue;
  }
  resid.set(
    ridge,
    onCourtRatings(
      ids.map((id) => ({
        data: files[ids.indexOf(id)].data,
        stints: stintsOf.get(id),
      })),
      boxBy,
      { ...V5.onCourt, ridge, refitEvery: E },
    ),
  );
  lap(`walk at ridge ${ridge}`);
}

// Check: at the site's ridge, the latest residual must be the one the site mixes in.
{
  const site = inputs.get(current)!.players!;
  const mine = resid.get(V5.onCourt.ridge)!.get(current)!.after.get(lastDay)!;
  const all = site.ratings.after.get(lastDay)!,
    box = site.boxRatings!.after.get(lastDay)!;
  let worst = 0;
  for (let j = 0; j < mine.length; j++)
    worst = Math.max(
      worst,
      Math.abs((all[j] - box[j]) * (a / weight) - mine[j]),
    );
  console.log(
    `check: largest gap from the site's on-court residual on ${lastDay}: ${worst.toExponential(2)}`,
  );
}

// ---- Test: next season's stints from the display rating's centre at the season's start --------------------------
// Each player's centre, a * box + weight * residual, as of the refit after the season before. A stint's prediction is
// k * (home centres - away centres) + h, k and h fitted by weighted least squares per ridge (one scale, one home term).
// Scored by weighted R^2 of the margin per 100 possessions. "Movers" keeps stints with a player whose main team changed.
const mainTeam = new Map<string, Map<Athlete, Abbr>>();
for (const [k, id] of ids.entries()) {
  const box = files[k].box as
    { games: Record<string, Record<Abbr, number[][]>> } | undefined;
  const mins = new Map<Athlete, Map<Abbr, number>>();
  for (const g of Object.values(box?.games ?? {}))
    for (const [abbr, lines] of Object.entries(g))
      for (const l of lines) {
        const m = mins.get(l[0]) ?? mins.set(l[0], new Map()).get(l[0])!;
        m.set(abbr, (m.get(abbr) ?? 0) + l[1]);
      }
  mainTeam.set(
    id,
    new Map(
      [...mins].map(([p, m]) => [p, [...m].sort((x, y) => y[1] - x[1])[0][0]]),
    ),
  );
}

type Acc = {
  sw: number;
  sx: number;
  sy: number;
  sxx: number;
  sxy: number;
  syy: number;
  n: number;
};
const acc = (): Acc => ({ sw: 0, sx: 0, sy: 0, sxx: 0, sxy: 0, syy: 0, n: 0 });
const push = (s: Acc, w: number, x: number, y: number) => {
  s.sw += w;
  s.sx += w * x;
  s.sy += w * y;
  s.sxx += w * x * x;
  s.sxy += w * x * y;
  s.syy += w * y * y;
  s.n++;
};
const r2 = (s: Acc) => {
  const vx = s.sxx - s.sx ** 2 / s.sw,
    vy = s.syy - s.sy ** 2 / s.sw,
    cxy = s.sxy - (s.sx * s.sy) / s.sw;
  return { r2: (cxy * cxy) / (vx * vy), k: cxy / vx };
};

console.log(
  "\nNext-season stint test (weighted R^2 x 1000 of margin per 100; higher is better):",
);
console.log(
  ["ridge", "all", "movers", ...ids.slice(1).map((id) => id.slice(2))].join(
    "\t",
  ),
);
for (const ridge of RIDGES) {
  const all = acc(),
    movers = acc();
  const per: string[] = [];
  for (let k = 1; k < ids.length; k++) {
    const id = ids[k],
      st = stintsOf.get(id);
    if (!st) {
      per.push("-");
      continue;
    }
    const box = boxBy.get(id)!,
      res = resid.get(ridge)!.get(id)!;
    const centre = new Map<Athlete, number>(
      box.athletes.map((p, j) => [p, a * box.start[j] + weight * res.start[j]]),
    );
    const before = mainTeam.get(ids[k - 1])!,
      now = mainTeam.get(id)!;
    const moved = (p: Athlete) => before.has(p) && before.get(p) !== now.get(p);
    const season = acc();
    for (const stints of Object.values(st.games))
      for (const s of stints) {
        const [home, away, seconds, hp, ap] = s;
        if (home.length !== 5 || away.length !== 5 || seconds <= 0) continue;
        const w = seconds / 28.8,
          y = (100 * (hp - ap)) / w;
        const x =
          home.reduce((t, p) => t + (centre.get(p) ?? 0), 0) -
          away.reduce((t, p) => t + (centre.get(p) ?? 0), 0);
        push(all, w, x, y);
        push(season, w, x, y);
        if ([...home, ...away].some(moved)) push(movers, w, x, y);
      }
    per.push((1000 * r2(season).r2).toFixed(2));
  }
  console.log(
    [
      ridge,
      (1000 * r2(all).r2).toFixed(3),
      (1000 * r2(movers).r2).toFixed(3),
      ...per,
    ].join("\t"),
  );
}

// ---- Today's rankings --------------------------------------------------------------------------------------------
const careerMinutes = new Map<Athlete, number>();
for (const f of files)
  for (const g of Object.values(
    (f.box as { games: Record<string, Record<Abbr, number[][]>> } | undefined)
      ?.games ?? {},
  ))
    for (const lines of Object.values(g))
      for (const l of lines)
        careerMinutes.set(l[0], (careerMinutes.get(l[0]) ?? 0) + l[1]);

const curInputs = inputs.get(current)!;
const fit: Fit = fitModel(curData, curInputs).at(-1)!.after;
const model = compute(curData, curInputs);
lap("current fit");
const lineups: Record<Abbr, Lineup> = Object.fromEntries(
  model.abbrs.map((t) => [
    t,
    model.players[t].map((p) => ({
      athlete: p.out ? -p.athlete : p.athlete,
      share: p.minutes / 48,
    })),
  ]),
);
const teamOf = new Map<Athlete, Abbr>(
  model.abbrs.flatMap((t) =>
    model.players[t].map((p) => [p.athlete, t] as [Athlete, Abbr]),
  ),
);
const minutesOf = new Map<Athlete, number>(
  model.abbrs.flatMap((t) =>
    model.players[t].map((p) => [p.athlete, p.minutes] as [Athlete, number]),
  ),
);

const box = boxBy.get(current)!;
const idx = new Map(box.athletes.map((p, j) => [p, j]));
const base = resid.get(V5.onCourt.ridge)!.get(current)!.after.get(lastDay)!;
const boxNow = box.after.get(lastDay)!;

type Row = {
  id: Athlete;
  rate: number;
  impact: number;
  box: number;
  onCourt: number;
  games: number;
};
function rowsAt(ridge: number): Row[] {
  const r = resid.get(ridge)!.get(current)!.after.get(lastDay)!;
  const v = new Map(fit.v);
  for (const [p, val] of fit.v) {
    const j = idx.get(p);
    if (j !== undefined) v.set(p, val + weight * (r[j] - base[j]));
  }
  const f2: Fit = { ...fit, v };
  const worth = new Map<Athlete, number>();
  for (const t of model.abbrs)
    slotWorth(f2, lineups[t], SCALE).forEach((w, i) =>
      worth.set(Math.abs(lineups[t][i].athlete), w),
    );
  return [...v]
    .filter(([p]) => (careerMinutes.get(p) ?? 0) >= 500)
    .map(([p, val]) => {
      const j = idx.get(p);
      const bx = j === undefined ? 0 : a * boxNow[j] * SCALE,
        oc = j === undefined ? 0 : weight * r[j] * SCALE;
      return {
        id: p,
        rate: val * SCALE,
        impact: worth.get(p) ?? 0,
        box: bx,
        onCourt: oc,
        games: val * SCALE - bx - oc,
      };
    });
}

// Sanity: impact at the site's ridge must equal what the site shows (Season.players worth).
{
  const rows = rowsAt(V5.onCourt.ridge);
  let worst = 0;
  for (const t of model.abbrs)
    for (const p of model.players[t]) {
      const r = rows.find((x) => x.id === p.athlete);
      if (r) worst = Math.max(worst, Math.abs(r.impact - p.worth));
    }
  console.log(
    `\ncheck: largest gap from the site's impact: ${worst.toExponential(2)}`,
  );
}

const pick = process.argv[2] ? Number(process.argv[2]) : 6000;
const views: [string, number, keyof Row][] = [
  ["Site rating (rate)", V5.onCourt.ridge, "rate"],
  [`Rate, on-court at ridge ${pick}`, pick, "rate"],
  ["Impact (site values)", V5.onCourt.ridge, "impact"],
  [`Impact, on-court at ridge ${pick}`, pick, "impact"],
];
const tables = views.map(([title, ridge, key]) => ({
  title,
  rows: rowsAt(ridge).sort((x, y) => (y[key] as number) - (x[key] as number)),
  key,
}));
console.log(
  `\nTop 25 on ${lastDay}. Each cell: name (team) value [box / on-court].`,
);
for (const { title, rows, key } of tables) {
  console.log(`\n== ${title}`);
  rows
    .slice(0, 25)
    .forEach((r, k) =>
      console.log(
        `${String(k + 1).padStart(2)}. ${nameOf(r.id).padEnd(26)} ${(teamOf.get(r.id) ?? "").padEnd(4)} ${(r[key] as number).toFixed(0).padStart(4)}   rate ${r.rate.toFixed(0).padStart(4)}  box ${r.box.toFixed(0).padStart(3)}  on-court ${r.onCourt.toFixed(0).padStart(4)}  min ${(minutesOf.get(r.id) ?? 0).toFixed(0)}`,
      ),
    );
  for (const [label, id] of Object.entries(WATCH)) {
    const k = rows.findIndex((r) => r.id === id);
    console.log(
      `   ${label}: #${k + 1}, ${(rows[k][key] as number).toFixed(0)}`,
    );
  }
}
// Machine-readable copy for a comparison page.
const out = process.env.PROTO_OUT ?? "prototype-display-rating.json";
const json = {
  day: lastDay,
  ridge: pick,
  tables: tables.map(({ title, rows, key }) => ({
    title,
    key,
    rows: rows.slice(0, 40).map((r) => ({
      name: nameOf(r.id),
      team: teamOf.get(r.id) ?? "",
      minutes: minutesOf.get(r.id) ?? 0,
      value: r[key],
      rate: r.rate,
      box: r.box,
      onCourt: r.onCourt,
    })),
  })),
};
await import("node:fs").then((fs) =>
  fs.writeFileSync(out, JSON.stringify(json)),
);
lap("done");
