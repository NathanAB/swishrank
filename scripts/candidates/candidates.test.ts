import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compute, dayKey, EARLY, seasonRule, type ModelInputs, type SeasonData } from "../../src/lib/elo.ts";
import type { DraftFile } from "../../src/lib/draft.ts";
import { modelInputs, siteInputs } from "../../src/lib/inputs.ts";
import { logLoss, modelRows, price } from "../evaluate.ts";
import { V4 } from "../../src/lib/v4.ts";
import { V8 } from "../../src/lib/v8.ts";
import { V9 } from "../../src/lib/v9.ts";
import { changedByLaterResults, isCandidate, type Candidate, type Season } from "../past-seasons.ts";
import { chooseFill, FILLS } from "../roster-candidates.ts";
import version4 from "./v4.ts";
import { ON_FILE as V8_ON_FILE, priced as pricedV8 } from "./v8.ts";
import { ON_FILE as V9_ON_FILE, priced as pricedV9 } from "./v9.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const files = readdirSync(here).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).sort();
const candidates = await Promise.all(files.map(async (f) => {
  const mod: unknown = await import(resolve(here, f));
  const c = typeof mod === "object" && mod !== null && "default" in mod ? mod.default : undefined;
  if (!isCandidate(c)) throw new Error(`scripts/candidates/${f} has no default export shaped like a Candidate`);
  return [f, c] as const;
}));

/** Betting numbers: docs/adr/0001 keeps them out of every version. */
const MARKET = [/^scripts\/vegas\.ts$/, /^scripts\/polymarket\.ts$/, /^src\/lib\/odds\.ts$/, /^scripts\/vegas\//, /^scripts\/polymarket\//, /^src\/data\/odds\//];
const IMPORT = /(?:^|\n)\s*(?:import|export)\s(?:[^;"']*?\sfrom\s)?\s*["']([^"']+)["']/g;
/** Every repo file `file` reaches through static relative imports, as paths from the repo root. */
function reached(file: string): Set<string> {
  const seen = new Set<string>();
  const walk = (abs: string) => {
    const rel = relative(root, abs);
    if (seen.has(rel)) return;
    seen.add(rel);
    for (const [, spec] of readFileSync(abs, "utf8").matchAll(IMPORT)) if (spec.startsWith(".")) walk(resolve(dirname(abs), spec));
  };
  walk(file);
  return seen;
}

/** A quoted path that names a betting file, however it is opened: a dynamic import or a read by path has no import line. */
const MARKET_PATH = /["'`][^"'`\n]*(?:vegas|polymarket|odds)[^"'`\n]*["'`]/i;
/** A quoted path into the seasons' own data: a candidate reads seasons only through choose() and price(). */
const SEASON_PATH = /["'`][^"'`\n]*(?:data\/(?:games|box|preseason|injuries|nba-reports)|nba-reports-at-tip|stints\/|seasons\.json)[^"'`\n]*["'`]/;

for (const f of files) {
  test(`scripts/candidates/${f} reaches no betting number`, () => {
    const all = [...reached(resolve(here, f))];
    assert.deepEqual(all.filter((p) => MARKET.some((m) => m.test(p))), []);
    assert.deepEqual(all.filter((p) => MARKET_PATH.test(readFileSync(resolve(root, p), "utf8"))), []);
  });
  test(`scripts/candidates/${f} reads no season file itself`, () => {
    assert.doesNotMatch(readFileSync(resolve(here, f), "utf8"), SEASON_PATH);
  });
}

const read = (path: string): unknown => {
  try {
    return JSON.parse(readFileSync(resolve(root, path), "utf8"));
  } catch {
    return undefined;
  }
};
/** Season `id`'s games, box scores, play-by-play and pre-tip reports before `end`, kept small for speed. */
function shortened(id: string, end: string): Season {
  const full = read(`src/data/games/${id}.json`) as SeasonData;
  const games = full.games.filter((g) => dayKey(g.t) < end);
  const ids = new Set(games.map((g) => g.id));
  const cut = (raw: unknown) => typeof raw === "object" && raw !== null && "games" in raw && typeof raw.games === "object" && raw.games !== null
    ? { season: id, games: Object.fromEntries(Object.entries(raw.games).filter(([g]) => ids.has(g))) }
    : undefined;
  return {
    data: { ...full, games }, box: cut(read(`src/data/box/${id}.json`)), preseason: read(`src/data/preseason/${id}.json`), injuries: read(`src/data/injuries/${id}.json`),
    nbaReports: read(`scripts/nba-reports-at-tip/${id}.json`), stints: cut(read(`scripts/stints/${id}.json`)),
  };
}
const ID = "2023-24";
const small = shortened(ID, "2023-12-01");
const early = shortened("2022-23", "2022-11-15");

const LOOKAHEAD_DAYS = ["2023-11-08", "2023-11-22"] as const;
for (const [f, candidate] of candidates) {
  for (const day of LOOKAHEAD_DAYS) {
    test(`scripts/candidates/${f}: no call reads the results of ${day} or later`, () => {
      assert.deepEqual(changedByLaterResults({ candidate, earlier: [], season: small, day }), []);
    });
  }
}

test("version 4's calls are the chances scripts/evaluate.ts prices, game by game", () => {
  const draft = read("src/data/draft.json") as DraftFile;
  const inputs = modelInputs([small], draft).get(ID)!;
  const want = price(modelRows(small.data, seasonRule(inputs), inputs), V4.sigma, V4.widen);
  const calls = version4.choose([]).price(small);
  assert.ok(want.length > 100 && want.some((r) => r.k < EARLY.games));
  assert.equal(calls.size, want.length);
  for (const r of want) assert.equal(calls.get(r.id)?.p, r.p, r.id);
});

test("the site's chances match version 9 with its settings on file, game by game", () => {
  const draft = read("src/data/draft.json") as DraftFile;
  const site = compute(small.data, siteInputs([early, small], draft).get(ID));
  const want = pricedV9([early], V9_ON_FILE, V9.roster).price(small);
  const before = (abbr: string, day: string) => site.log[abbr].filter((t) => t.result.day < day).length;
  assert.ok(site.results.length > 100 && site.results.some((r) => Math.min(before(r.game.home, r.day), before(r.game.away, r.day)) < EARLY.games));
  assert.equal(site.results.length, want.size);
  for (const r of site.results) assert.equal(r.p, want.get(r.game.id)?.p, r.game.id);
});

test("siteInputs reads a season's play-by-play record from scripts/stints/ when it is handed none", () => {
  const draft = read("src/data/draft.json") as DraftFile;
  const season = { ...small, stints: undefined };
  const ratings = (inputs: Map<string, ModelInputs>) => inputs.get(ID)!.players!.ratings;
  const site = ratings(siteInputs([season], draft));
  assert.deepEqual(site, ratings(modelInputs([{ ...season, stints: read(`scripts/stints/${ID}.json`) }], draft, V9.onCourt, V9.roster, V9.box, V9.rookie, V9.seedDrop)));
  assert.notDeepEqual(site, ratings(modelInputs([season], draft, undefined, V9.roster)));
});

test("siteInputs throws when the working directory has no scripts/stints/, in place of pricing without the play-by-play record", () => {
  const draft = read("src/data/draft.json") as DraftFile;
  const rootDir = process.cwd();
  process.chdir(tmpdir());
  try {
    assert.throws(() => siteInputs([{ ...small, stints: undefined }], draft));
  } finally {
    process.chdir(rootDir);
  }
});

const fixedV8: Candidate = { name: "Version 8 with V8's settings and roster lineups", choose: (earlier) => pricedV8(earlier, V8_ON_FILE, V8.roster) };
const fixedV9: Candidate = { name: "Version 9 with V9's settings and roster lineups", choose: (earlier) => pricedV9(earlier, V9_ON_FILE, V9.roster) };
for (const day of LOOKAHEAD_DAYS) {
  test(`scripts/candidates/v8.ts with V8's settings and roster lineups, rates learned from 2022-23: no call reads the results of ${day} or later`, () => {
    assert.deepEqual(changedByLaterResults({ candidate: fixedV8, earlier: [early], season: small, day }), []);
  });
  test(`scripts/candidates/v9.ts with V9's settings and roster lineups, rates learned from 2022-23: no call reads the results of ${day} or later`, () => {
    assert.deepEqual(changedByLaterResults({ candidate: fixedV9, earlier: [early], season: small, day }), []);
  });
}

test("the fill is version 4's with no roster-priced earlier season, and otherwise the one with the lowest log loss on the roster-priced seasons", () => {
  assert.equal(chooseFill([]), -0.3);
  assert.equal(chooseFill([early]), -0.3);
  const draft = read("src/data/draft.json") as DraftFile;
  const losses = FILLS.map((fill) => {
    const inputs = modelInputs([early, small], draft, undefined, { fill }).get(ID)!;
    return logLoss(price(modelRows(small.data, seasonRule(inputs), inputs), V4.sigma, V4.widen));
  });
  assert.ok(Math.max(...losses) - Math.min(...losses) > 1e-4, "the fills score apart");
  const best = FILLS[losses.indexOf(Math.min(...losses))];
  assert.notEqual(best, V4.fill, "the winner is not the fill chosen with nothing to choose from");
  assert.equal(chooseFill([early, small]), best);
});

test("v8 walk-forward pricing has zero look-ahead when a rookie or veteran plays a stint before his first box score", () => {
  type RawBox = { season: string; games: Record<string, Record<string, number[][]>> };
  type RawStints = { season: string; games: Record<string, [number[], number[], number, number, number, number, number, number, number][]> };
  const earlyBox = early.box as RawBox;
  const smallBox = small.box as RawBox;
  const smallStints = small.stints as RawStints;
  const smallPlayers = new Set<number>();
  for (const sides of Object.values(smallBox.games)) for (const lines of Object.values(sides)) for (const l of lines) smallPlayers.add(l[0]);
  for (const list of Object.values(smallStints.games)) for (const st of list) { for (const a of st[0]) smallPlayers.add(a); for (const a of st[1]) smallPlayers.add(a); }
  let vetId: number | undefined;
  for (const sides of Object.values(earlyBox.games)) {
    for (const lines of Object.values(sides)) {
      for (const l of lines) if (!smallPlayers.has(l[0])) { vetId = l[0]; break; }
      if (vetId !== undefined) break;
    }
    if (vetId !== undefined) break;
  }
  assert.ok(vetId !== undefined, "found a 2022-23 veteran absent from the 2023-24 slice");
  const rookieId = 99_999_001;

  const cutDay = "2023-11-22";
  const earlyGame = small.data.games.find((g) => g.final && dayKey(g.t) < "2023-10-30" && (smallStints.games[g.id]?.length ?? 0) > 0)!;
  const lateGame = small.data.games.find((g) => g.final && dayKey(g.t) > cutDay && smallBox.games[g.id]?.[g.home]?.length)!;
  assert.ok(earlyGame && lateGame, "found early stint game and post-cut box game");

  const refStint = smallStints.games[earlyGame.id][0];
  const augStints: RawStints = {
    season: smallStints.season,
    games: {
      ...smallStints.games,
      [earlyGame.id]: [
        ...smallStints.games[earlyGame.id],
        [[rookieId, ...refStint[0].slice(1)], refStint[1], 600, 20, 25, 5, 2, 5, 2],
        [[vetId, ...refStint[0].slice(1)], refStint[1], 600, 22, 20, 5, 2, 5, 2],
      ],
    },
  };
  const augBox: RawBox = {
    season: smallBox.season,
    games: {
      ...smallBox.games,
      [lateGame.id]: {
        ...smallBox.games[lateGame.id],
        [lateGame.home]: [
          ...smallBox.games[lateGame.id][lateGame.home],
          [rookieId, 5, 2, 1, 2, 0, 0, 0, 1, 0, 0, 0, 0, 1],
          [vetId, 5, 2, 1, 2, 0, 0, 0, 1, 0, 0, 0, 0, 1],
        ],
      },
    },
  };
  const augmented: Season = { ...small, box: augBox, stints: augStints };
  assert.deepEqual(changedByLaterResults({ candidate: fixedV8, earlier: [early], season: augmented, day: cutDay }), []);
});
