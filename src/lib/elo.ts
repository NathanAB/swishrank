// Elo-style ratings for NBA teams, worked out like SRS or Massey ratings: after every game day the season's
// ratings are fitted again, by least squares, to the margins of every game so far, each team pulled toward a
// preseason seed from sportsbooks' win totals and each player toward his box-score rating. Ratings sit around
// 1000, and nothing re-centres them, so the league's average floats. docs/model.md and docs/model-v2.md hold the
// backtests behind every setting.
import type { Athlete, BoxRatings, Lineup, SeasonBox, SeasonRotations, Sides } from "./players.ts";
import type { PricedProspect } from "./roster-lineups.ts";
import { SITE } from "./site.ts";

export const START = 1000;
/**
 * What the minutes of a player out for weeks are worth below the rest of his team's rotation, per 48, in margin units
 * (30 Elo points at version 4's SIGMA): his teammates play them, and the backups who get them play worse than the
 * regulars (docs/model-v2.md). A shown lineup carries those minutes as a slot with his id negated, at the share the
 * rotation counted him for, beside the rest of the rotation scaled up to take them; the slot counts gapValue.
 * Version 4 prices a game the same way, with V4.fill in src/lib/v4.ts. ESPN's athlete ids start at 1.
 */
export const BACKUP_GAP = 0.3;
export const TZ = "America/New_York";

export type Abbr = string;
/** `color` and `alternateColor` are ESPN's team colours, as six hex digits without the "#". */
export type Team = { name: string; short: string; color: string; alternateColor: string };
export type Game = {
  id: string;
  t: string;
  home: Abbr;
  away: Abbr;
  hs: number | null;
  as: number | null;
  final: boolean;
  neutral: boolean;
  note: string | null;
};
export type SeasonData = { season: string; teams: Record<Abbr, Team>; games: Game[] };
export type FinalGame = Game & { hs: number; as: number };

/** How much a final margin counts in the fit: as it is, capped, or as (|margin| + 3)^q. */
export type MarginRule = { kind: "raw" } | { kind: "cap"; at: number } | { kind: "power"; q: number };
/** The home edge: fitted from the season's games and pulled toward `centre` with `weight` games, or fixed. */
export type HomeRule = { kind: "fitted"; centre: number; weight: number } | { kind: "fixed"; value: number };
/**
 * Version 2's team seeds: a team's prior centre is `scale * (wins / games - 0.5)` from its preseason win total,
 * or `carry` times its final rating of the season before when a season has no totals, and the pull toward it
 * fades as n0 * exp(-day / fade).
 */
export type SeedRule = { scale: number; fade: number; carry: number };
/**
 * Opening-roster talent-loss adjustment for a team's preseason seed: compares the first `open` boxed games'
 * player-part (at preseason `start` ratings) with the trailing `window` pre-game lineups' player-part; any sustained
 * drop above `threshold` (margin units) shifts the team's prior centre down by `shift * excess` and softens its prior
 * strength by `1 / (1 + soft * excess)`.
 */
export type SeedDropRule = { open: number; window: number; threshold: number; shift: number; soft: number };
/**
 * Version 2's players: each one's value is pulled toward `a` times his box rating with `np` games. Version 3 pulls a
 * player new to the box scores, the season's `rookies`, with `rookieNp` games instead, so his results move him sooner.
 * Version 5 pulls him toward `a` times his box rating plus `weight` times his on-court residual (src/lib/inputs.ts
 * withOnCourt), which SeasonInputs' `ratings` carry in place of the box ratings.
 */
export type RookieRule = { rookieNp: number; rookieTeamSoft?: number };
export type PlayerRule = { a: number; np: number; halfLife: number; rookieNp?: number; rookieTeamSoft?: number };
/**
 * `n0` is the pull toward each team's prior centre, in games against an average team that ended level. Version 1
 * is the rule without `seed`, `b2b` or `players`: every centre at 0, the league average, and a pull that stays.
 * `b2b` is what a team on the second night of a back-to-back gives up, in margin units. With `idle: "freeze"`, a
 * day's fit moves only the teams that played that day and the players with lines in their games; everyone else keeps
 * the day before's value, so a team's rating moves only on its own game days. With `opponents: "fixed"`, each game
 * counts each side against the other as it stood at the end of the day before, so a past opponent's later results never
 * reach a team.
 */
export type FitRule = { n0: number; margin: MarginRule; home: HomeRule; seed?: SeedRule; seedDrop?: SeedDropRule; b2b?: number; players?: PlayerRule; idle?: "freeze"; opponents?: "fixed" };
/** `sigma` turns an expected margin into a win chance: Phi(margin / sigma). */
export type Params = FitRule & { sigma: number };

/**
 * The site's model: version 3's fit rule (docs/model-v3.md), version 2's settings with a rookie's value held with 40
 * games, which versions 4 and 5 keep, and the SIGMA of the version src/lib/site.ts SITE points at, whose own file
 * holds the rest. The home edge here, 0.622, is only the fallback: each season's own edge, from the three seasons
 * before it, comes in its ModelInputs. Since 2026-11-01, by the owner's choice outside version 3's plan, a team's
 * rating moves only on its own game days (`idle`), and since 2026-11-05 a past opponent's later results no longer
 * reach it (`opponents`); docs/model-v3.md, The switch, has why. Version 4 is frozen as `V4` in src/lib/v4.ts, version
 * 3 as `V3` in src/lib/v3.ts, version 2 as `V2` in scripts/evaluate.ts.
 */
export const PARAMS = {
  n0: 96, margin: { kind: "power", q: 0.5 }, home: { kind: "fixed", value: 0.622 },
  seed: { scale: 5, fade: 120, carry: 0.7 }, b2b: 0.4, players: { a: 0.08, np: 320, halfLife: 365, rookieNp: 40 },
  idle: "freeze", opponents: "fixed", sigma: SITE.sigma,
} satisfies Params;

/** Games a team plays before its rating stops being provisional: docs/model-v2.md, table 9. */
export const PROVISIONAL = 8;

/** What a final margin, home minus away, counts for in the fit. */
export function counted(margin: number, rule: MarginRule): number {
  const m = Math.abs(margin);
  const v = rule.kind === "raw" ? m : rule.kind === "cap" ? Math.min(m, rule.at) : (m + 3) ** rule.q;
  return Math.sign(margin) * v;
}

/** One fit: each team's rating, the home edge and each player's value, in the margin rule's units. */
export type Fit = { r: Record<Abbr, number>; home: number; v: ReadonlyMap<Athlete, number> };
/** A game, final unless `G` says otherwise, as its prediction saw it: the back-to-back term, with any SeasonInputs `extra`, in margin units, and each side's lineup. */
export type Pregame<G extends Game = FinalGame> = { game: G; b2b: number; lineup: Sides<Lineup> };
/** A game day: its games, the fit they were predicted from, and the fit after them. */
export type FitDay = { day: string; games: Pregame[]; before: Fit; after: Fit };
/**
 * What a season's fit reads beyond its games: each team's prior centre, its players' lines, ratings and lineups, and,
 * for version 4 (docs/model-v4.md), a term by game id added to the back-to-back term: in the expected margin, and
 * taken out of the margin in the fit. When `ratings` carry version 5's on-court part, `boxRatings` are the box ratings
 * alone, in the same `athletes` order: only fitSeasonSteps() reads them, to tell the on-court update apart.
 */
export type SeasonInputs = {
  centres?: Record<Abbr, number>;
  players?: { box: SeasonBox; ratings: BoxRatings; boxRatings?: BoxRatings; lineups: ReadonlyMap<string, Sides<Lineup>>; rookies?: ReadonlySet<Athlete> };
  extra?: ReadonlyMap<string, number>;
};

/** A season's final, scored games grouped by US Eastern day, in date order. */
export function finalDays(data: SeasonData): { day: string; games: FinalGame[] }[] {
  const byDay = new Map<string, FinalGame[]>();
  for (const g of data.games) {
    if (!g.final || g.hs === null || g.as === null) continue;
    const day = dayKey(g.t);
    byDay.set(day, [...(byDay.get(day) ?? []), { ...g, hs: g.hs, as: g.as }]);
  }
  return [...byDay].sort(([x], [y]) => x.localeCompare(y)).map(([day, games]) => ({ day, games }));
}

/** For every game, played or to come, whether each side played on the US Eastern day before. */
export function secondNights(data: SeasonData): Map<string, Sides<boolean>> {
  const last = new Map<Abbr, string>();
  const out = new Map<string, Sides<boolean>>();
  for (const g of [...data.games].sort((x, y) => x.t.localeCompare(y.t) || x.id.localeCompare(y.id))) {
    const day = dayKey(g.t);
    const yesterday = addDays(day, -1);
    out.set(g.id, { home: last.get(g.home) === yesterday, away: last.get(g.away) === yesterday });
    last.set(g.home, day);
    last.set(g.away, day);
  }
  return out;
}

/** The back-to-back term of a game's expected home margin: the home side gains when only its rival is on a second night. */
export const b2bTerm = (rule: FitRule, second: Sides<boolean>) => (rule.b2b ? rule.b2b * (Number(second.away) - Number(second.home)) : 0);

/** The share-weighted mean value of a lineup's players, leaving out its gap slots. */
export const restValue = (fit: Fit, lineup: Lineup) => {
  let sum = 0, shares = 0;
  for (const p of lineup) if (p.athlete > 0) { sum += p.share * (fit.v.get(p.athlete) ?? 0); shares += p.share; }
  return shares ? sum / shares : 0;
};

/**
 * The gap slot's value for absent player `athlete`, beside a rest of the rotation worth `rest` a player: BACKUP_GAP
 * below them, or less, so that his minutes in their hands never count above his own value. A player out for weeks
 * never raises his team: on the finished seasons, teams fell short of what their ratings credited for the players
 * who took an absent player's minutes, by 20 to 30 Elo points per 48 of those minutes (docs/model-v2.md).
 */
export const gapValue = (fit: Fit, athlete: Athlete, rest: number) => Math.min(-BACKUP_GAP, (fit.v.get(athlete) ?? 0) - rest);

/** A lineup's part of its team's expected margin: its players at their values, and any gap slot at gapValue. */
export const playerPart = (fit: Fit, lineup: Lineup) => {
  let part = 0, gaps = false;
  for (const p of lineup) if (p.athlete > 0) part += p.share * (fit.v.get(p.athlete) ?? 0); else gaps = true;
  if (!gaps) return part;
  const rest = restValue(fit, lineup);
  for (const p of lineup) if (p.athlete < 0) part += p.share * gapValue(fit, -p.athlete, rest);
  return part;
};

/**
 * One slot of a lineup: `minutes` a game it counts him for and what he `adds` to the rating, in Elo points. A player
 * out for weeks (`out`) is his gap slot, which counts gapValue for the backups who play his minutes.
 */
export type SlotPart = { athlete: Athlete; minutes: number; adds: number; out: boolean };
/**
 * A slot of the lineup a team's shown rating counts: its `adds`, the team part and 1000 make up the rating. `weekAgo`
 * is what he added 7 days before the team's rating day, with that day's lineup, or 0 when it did not count him.
 */
export type PlayerPart = SlotPart & { weekAgo: number; worth: number };

/**
 * What each slot of `lineup` is worth to its team's rating, in Elo points: the drop when his slot turns into his gap
 * slot, the backups playing his minutes, as the model counts a player out for weeks. A slot already out is worth 0.
 */
export function slotWorth(fit: Fit, lineup: Lineup, scale: number): number[] {
  const whole = playerPart(fit, lineup);
  const posTotal = lineup.reduce((s, q) => (q.athlete > 0 ? s + q.share : s), 0);
  const gaps = lineup.filter((q) => q.athlete < 0);
  return lineup.map((p) => {
    if (p.athlete < 0) return 0;
    const kept = lineup.filter((q) => q.athlete > 0 && q !== p);
    const left = kept.reduce((s, q) => s + q.share, 0);
    const without: Lineup = [
      ...(left > 0 ? kept.map((q) => ({ athlete: q.athlete, share: (q.share * posTotal) / left })) : []),
      ...gaps,
      { athlete: -p.athlete, share: p.share },
    ];
    return (whole - playerPart(fit, without)) * scale;
  });
}

/**
 * playerPart() split by slot and scaled by `scale` to Elo points. Each slot counts as playerPart() counts it, so the
 * slots' `adds` sum to playerPart(fit, lineup) * scale.
 */
export function playerParts(fit: Fit, lineup: Lineup, scale: number): SlotPart[] {
  const rest = restValue(fit, lineup);
  return lineup.map((p) => {
    const per48 = (p.athlete > 0 ? (fit.v.get(p.athlete) ?? 0) : gapValue(fit, -p.athlete, rest)) * scale;
    return { athlete: Math.abs(p.athlete), minutes: p.share * 48, adds: p.share * per48, out: p.athlete < 0 };
  });
}

/** A game's expected home margin under `fit`, played or to come. */
export const expected = (fit: Fit, { game, b2b, lineup }: Pregame<Game>) =>
  fit.r[game.home] - fit.r[game.away] + (game.neutral ? 0 : fit.home) + b2b + playerPart(fit, lineup.home) - playerPart(fit, lineup.away);

/**
 * Team prior centres, shifted to sum to 0: from each team's preseason win total set for `games` games, or, for a
 * team without one, `carry` times its `last` fitted team part of the season before, and 0 for a team new to the league.
 */
export function seedCentres(rule: SeedRule, abbrs: Abbr[], from: { preseason: { totals: Record<Abbr, number>; games: number } | null; last: Record<Abbr, number> }): Record<Abbr, number> {
  const { preseason, last } = from;
  const raw = abbrs.map((a) => (preseason && a in preseason.totals ? rule.scale * (preseason.totals[a] / preseason.games - 0.5) : rule.carry * (last[a] ?? 0)));
  const mean = raw.length ? raw.reduce((s, x) => s + x, 0) / raw.length : 0;
  return Object.fromEntries(abbrs.map((a, i) => [a, raw[i] - mean]));
}

function solveCholesky(M: number[][], v: number[]): number[] {
  const n = v.length;
  const L = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let j = 0; j < n; j++) {
    let d = M[j][j];
    for (let k = 0; k < j; k++) d -= L[j][k] ** 2;
    L[j][j] = Math.sqrt(d);
    for (let i = j + 1; i < n; i++) {
      let s = M[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      L[i][j] = s / L[j][j];
    }
  }
  const y = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let s = v[i];
    for (let k = 0; k < i; k++) s -= L[i][k] * y[k];
    y[i] = s / L[i][i];
  }
  const x = new Array<number>(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < n; k++) s -= L[k][i] * x[k];
    x[i] = s / L[i][i];
  }
  return x;
}

const NO_PLAYERS: ReadonlyMap<Athlete, number> = new Map();
const startFit = (abbrs: Abbr[], rule: FitRule, centres?: Record<Abbr, number>): Fit => ({
  r: Object.fromEntries(abbrs.map((a) => [a, centres?.[a] ?? 0])),
  home: rule.home.kind === "fixed" ? rule.home.value : rule.home.centre,
  v: NO_PLAYERS,
});
const NO_LINEUP: Sides<Lineup> = { home: [], away: [] };

/** Each game's Pregame under `rule`, from the season's `second` nights and `inputs`; lineups count only when the rule has players. */
export const pregameOf = (rule: FitRule, second: ReadonlyMap<string, Sides<boolean>>, inputs: SeasonInputs) => <G extends Game>(game: G): Pregame<G> => ({
  game,
  b2b: b2bTerm(rule, second.get(game.id)!) + (inputs.extra?.get(game.id) ?? 0),
  lineup: (rule.players && inputs.players?.lineups.get(game.id)) || NO_LINEUP,
});

/**
 * The season fitted after every game day. Each fit minimises the squared misses on every final game so far,
 * sum (counted(margin) - b2b - (r_home - r_away + home + player parts))^2, plus strength * (r - centre)^2 for
 * every team, np * (v - a * box rating)^2 for every player and, for a fitted home edge, weight * (home - centre)^2.
 * A player who played counts with share minutes / 48. Before the first game every team sits at its centre.
 */
export function fitSeason(data: SeasonData, rule: FitRule, inputs: SeasonInputs = {}): FitDay[] {
  const abbrs = Object.keys(data.teams);
  const { centres } = inputs;
  const players = rule.players && inputs.players ? { rule: rule.players, ...inputs.players } : null;
  const second = secondNights(data);
  const days = finalDays(data);
  const first = days.length ? Date.parse(days[0].day) : 0;
  const strength = (day: string) => (rule.seed ? rule.n0 * Math.exp(-Math.round((Date.parse(day) - first) / 86_400_000) / rule.seed.fade) : rule.n0);
  const pregame = pregameOf(rule, second, inputs);
  const solver = players ? playerSolver(abbrs, rule, centres, players) : teamSolver(abbrs, rule, centres);
  let fit = solver.start;
  const out: FitDay[] = [];
  for (const { day, games } of days) {
    const pre = games.map(pregame);
    for (const p of pre) solver.add(p);
    const before = fit;
    fit = solver.fit(day, strength(day), undefined, rule.idle === "freeze" ? dayFree(games, players?.box) : undefined);
    out.push({ day, games: pre, before, after: fit });
  }
  return out;
}

/** The teams and players a day's fit may move when the rule freezes idle ones: those in the day's games. */
type Free = { teams: ReadonlySet<Abbr>; players: ReadonlySet<Athlete> };
function dayFree(games: readonly FinalGame[], box: SeasonBox | undefined): Free {
  const teams = new Set<Abbr>(), players = new Set<Athlete>();
  for (const g of games) {
    teams.add(g.home);
    teams.add(g.away);
    for (const lines of Object.values(box?.games[g.id] ?? {})) for (const l of lines ?? []) players.add(l[0]);
  }
  return { teams, players };
}

/**
 * One day of fitSeasonSteps(): the fit once the seed's pull fades to the day's strength; for `first`'s game, the fit
 * after it before and after its players' box ratings come up to the day; the fit after the day's other games, their
 * players' box ratings brought up too; `unrefit`, the day's fit as it would be without any on-court update since each
 * player last played, which also ages the box ratings of everyone who did not play; and `after`, the day's fit. Every
 * step before `after` holds each player's on-court part where his last game left it, the part his value was last
 * fitted to, so the on-court update is `after` less `unrefit` alone: on `first`'s next game day for a refit while it
 * rests, on a player's next game for one while he sits. Without the on-court part, `unrefit` is `after`.
 */
export type FitSteps = FitDay & { priors: Fit; own?: { seeded?: Fit; result: Fit; fit: Fit }; others: Fit; unrefit: Fit };

/**
 * fitSeason() with `first`'s game added before the rest of its day, keeping the fits FitSteps names. Their
 * differences add up exactly to the day's move. src/lib/ledger.ts reads it to split a team's move into its parts.
 * The day's last fit is `after`, as fitSeason() fits it, so each day starts where fitSeason()'s does.
 */
export function fitSeasonSteps(data: SeasonData, rule: FitRule, inputs: SeasonInputs, first: Abbr): FitSteps[] {
  const abbrs = Object.keys(data.teams);
  const players = rule.players && inputs.players ? { rule: rule.players, ...inputs.players } : null;
  const second = secondNights(data);
  const days = finalDays(data);
  const start = days.length ? Date.parse(days[0].day) : 0;
  const strength = (day: string) => (rule.seed ? rule.n0 * Math.exp(-Math.round((Date.parse(day) - start) / 86_400_000) / rule.seed.fade) : rule.n0);
  const pregame = pregameOf(rule, second, inputs);
  const solver = players ? playerSolver(abbrs, rule, inputs.centres, players) : teamSolver(abbrs, rule, inputs.centres);
  const ratings = players?.ratings;
  const boxes = players?.boxRatings;
  const index = new Map(ratings?.athletes.map((a, j) => [a, j]) ?? []);
  /** The rating columns of the players with a line in a game, the ones its day's fit may move. */
  const columns = (p: Pregame) => Object.values(players?.box.games[p.game.id] ?? {}).flatMap((lines) => (lines ?? []).flatMap((l) => index.get(l[0]) ?? []));
  // Each player's on-court part as of his last game, and the box ratings of the day before.
  const held = ratings && boxes && ratings.start.map((x, j) => x - boxes.start[j]);
  let previous = boxes ? boxes.start : ratings?.start;
  let fit = solver.start;
  const out: FitSteps[] = [];
  for (const { day, games } of days) {
    const pre = games.map(pregame);
    const box = boxes?.after.get(day);
    const withHeld = (b: Float64Array) => (held ? b.map((x, j) => x + held[j]) : b);
    const today = box ? withHeld(box) : ratings?.after.get(day);
    const mix = previous && Float64Array.from(withHeld(previous));
    const bringUp = (p: Pregame) => {
      if (mix && today) for (const j of columns(p)) mix[j] = today[j];
    };
    const before = fit;
    const free = rule.idle === "freeze" ? dayFree(games, players?.box) : undefined;
    const priors = solver.fit(day, strength(day), mix, free);
    const mine = pre.find((p) => p.game.home === first || p.game.away === first);
    let own: FitSteps["own"];
    if (mine) {
      const seeded = solver.observe?.(mine) ? solver.fit(day, strength(day), mix, free) : undefined;
      solver.add(mine);
      // Fitted before its players' box ratings move too, to split the result from the box score.
      const result = solver.fit(day, strength(day), mix, free);
      bringUp(mine);
      own = { ...(seeded ? { seeded } : {}), result, fit: solver.fit(day, strength(day), mix, free) };
    }
    for (const p of pre) if (p !== mine) { solver.add(p); bringUp(p); }
    const others = solver.fit(day, strength(day), mix, free);
    const unrefit = box ? solver.fit(day, strength(day), today, free) : undefined;
    fit = solver.fit(day, strength(day), undefined, free);
    out.push({ day, games: pre, before, after: fit, priors, own, others, unrefit: unrefit ?? fit });
    if (held && box && ratings) { const rating = ratings.after.get(day)!; for (const p of pre) for (const j of columns(p)) held[j] = rating[j] - box[j]; }
    previous = box ?? today;
  }
  return out;
}

/** A day's fit: with `free`, everyone outside it keeps the day before's value. */
type Solver = {
  start: Fit;
  /** Updates seedDrop's pre-game lineup history for `p` without adding its score; returns true if either side's excess changed. */
  observe?: (p: Pregame) => boolean;
  add: (p: Pregame) => void;
  fit: (day: string, strength: number, rating?: Float64Array, free?: Free) => Fit;
  /** Saves solver state before a day's games so fitSeasonStepsAll can evaluate each game on its own, then restore. */
  checkpoint: () => () => void;
};

/**
 * fitSeasonSteps() for every team of `data` in a single pass: solves each day's shared `priors`, `others`, `unrefit`
 * and `after` once instead of 30 times, and each game's `own` once for both sides.
 */
export function fitSeasonStepsAll(data: SeasonData, rule: FitRule, inputs: SeasonInputs): Map<Abbr, FitSteps[]> {
  const abbrs = Object.keys(data.teams);
  const players = rule.players && inputs.players ? { rule: rule.players, ...inputs.players } : null;
  const second = secondNights(data);
  const days = finalDays(data);
  const start = days.length ? Date.parse(days[0].day) : 0;
  const strength = (day: string) => (rule.seed ? rule.n0 * Math.exp(-Math.round((Date.parse(day) - start) / 86_400_000) / rule.seed.fade) : rule.n0);
  const pregame = pregameOf(rule, second, inputs);
  const solver = players ? playerSolver(abbrs, rule, inputs.centres, players) : teamSolver(abbrs, rule, inputs.centres);
  const ratings = players?.ratings;
  const boxes = players?.boxRatings;
  const index = new Map(ratings?.athletes.map((a, j) => [a, j]) ?? []);
  const columns = (p: Pregame) => Object.values(players?.box.games[p.game.id] ?? {}).flatMap((lines) => (lines ?? []).flatMap((l) => index.get(l[0]) ?? []));
  const held = ratings && boxes && ratings.start.map((x, j) => x - boxes.start[j]);
  let previous = boxes ? boxes.start : ratings?.start;
  let fit = solver.start;
  const out = new Map<Abbr, FitSteps[]>(abbrs.map((a) => [a, []]));

  for (const { day, games } of days) {
    const pre = games.map(pregame);
    const s = strength(day);
    const box = boxes?.after.get(day);
    const withHeld = (b: Float64Array) => (held ? b.map((x, j) => x + held[j]) : b);
    const today = box ? withHeld(box) : ratings?.after.get(day);
    const mix = previous && Float64Array.from(withHeld(previous));
    const bringUp = (p: Pregame) => {
      if (mix && today) for (const j of columns(p)) mix[j] = today[j];
    };
    const before = fit;
    const free = rule.idle === "freeze" ? dayFree(games, players?.box) : undefined;
    const priors = solver.fit(day, s, mix, free);

    const restore = solver.checkpoint();
    const ownByTeam = new Map<Abbr, NonNullable<FitSteps["own"]>>();
    for (const mine of pre) {
      restore();
      const seeded = solver.observe?.(mine) ? solver.fit(day, s, mix, free) : undefined;
      solver.add(mine);
      const result = solver.fit(day, s, mix, free);
      const cols = mix && today ? columns(mine) : [];
      const savedMix = cols.length && mix ? cols.map((j) => mix[j]) : null;
      if (mix && today) for (const j of cols) mix[j] = today[j];
      const ownFit = solver.fit(day, s, mix, free);
      if (mix && savedMix) for (let i = 0; i < cols.length; i++) mix[cols[i]] = savedMix[i];
      const pair = { ...(seeded ? { seeded } : {}), result, fit: ownFit };
      ownByTeam.set(mine.game.home, pair);
      ownByTeam.set(mine.game.away, pair);
    }

    restore();
    for (const p of pre) { solver.add(p); bringUp(p); }
    const others = solver.fit(day, s, mix, free);
    const unrefit = box ? solver.fit(day, s, today, free) : undefined;
    fit = solver.fit(day, s, undefined, free);

    const unref = unrefit ?? fit;
    for (const abbr of abbrs) {
      out.get(abbr)!.push({ day, games: pre, before, after: fit, priors, own: ownByTeam.get(abbr), others, unrefit: unref });
    }
    if (held && box && ratings) { const rating = ratings.after.get(day)!; for (const p of pre) for (const j of columns(p)) held[j] = rating[j] - box[j]; }
    previous = box ?? today;
  }
  return out;
}

/** Teams only: the normal equations are 30 or 31 wide, so they are solved exactly each day. */
function teamSolver(abbrs: Abbr[], rule: FitRule, centres: Record<Abbr, number> | undefined): Solver {
  const n = abbrs.length;
  const at = new Map(abbrs.map((a, i) => [a, i]));
  const xx = Array.from({ length: n + 1 }, () => new Array<number>(n + 1).fill(0));
  const xy = new Array<number>(n + 1).fill(0);
  const home = rule.home;
  let last: number[] = [...abbrs.map((a) => centres?.[a] ?? 0), home.kind === "fixed" ? home.value : home.centre];
  // The values at the end of the day before the last day fitted, which a game of that day counts its opponent at.
  let opened = "", dayStart = last;
  return {
    start: startFit(abbrs, rule, centres),
    checkpoint() {
      const savedXx = xx.map((r) => r.slice());
      const savedXy = xy.slice();
      const savedLast = last.slice();
      const savedOpened = opened;
      const savedDayStart = dayStart.slice();
      return () => {
        for (let i = 0; i < xx.length; i++) for (let j = 0; j < xx[i].length; j++) xx[i][j] = savedXx[i][j];
        for (let i = 0; i < xy.length; i++) xy[i] = savedXy[i];
        last = savedLast.slice();
        opened = savedOpened;
        dayStart = savedDayStart.slice();
      };
    },
    add({ game: g, b2b }) {
      const push = (idx: [number, number][], y: number) => {
        for (const [i, xi] of idx) {
          xy[i] += xi * y;
          for (const [j, xj] of idx) xx[i][j] += xi * xj;
        }
      };
      const [h, a] = [at.get(g.home)!, at.get(g.away)!];
      const edge: [number, number][] = g.neutral ? [] : [[n, 1]];
      const y = counted(g.hs - g.as, rule.margin) - b2b;
      if (rule.opponents !== "fixed") return push([[h, 1], [a, -1], ...edge], y);
      const was = dayKey(g.t) === opened ? dayStart : last;
      const homeEdge = g.neutral ? 0 : home.kind === "fixed" ? home.value : was[n];
      push([[h, 1], ...edge], y + was[a]);
      push([[a, -1]], y - was[h] - homeEdge);
    },
    fit(day, strength, _rating, free) {
      if (day !== opened) [opened, dayStart] = [day, last];
      const size = home.kind === "fixed" ? n : n + 1;
      const M = xx.slice(0, size).map((row) => row.slice(0, size));
      const v = xy.slice(0, size);
      for (let i = 0; i < n; i++) M[i][i] += strength;
      if (centres) for (let i = 0; i < n; i++) v[i] += strength * centres[abbrs[i]];
      if (home.kind === "fixed") for (let i = 0; i < n; i++) v[i] -= xx[i][n] * home.value;
      else {
        M[n][n] += home.weight;
        v[n] += home.weight * home.centre;
      }
      // A frozen team keeps its value: its part moves to the other equations' right side, its own equation pins it.
      if (free) for (let i = 0; i < n; i++) {
        if (free.teams.has(abbrs[i])) continue;
        for (let k = 0; k < size; k++) if (k !== i) { v[k] -= M[k][i] * last[i]; M[k][i] = 0; M[i][k] = 0; }
        M[i][i] = 1;
        v[i] = last[i];
      }
      const x = solveCholesky(M, v);
      last = x;
      return { r: Object.fromEntries(abbrs.map((a, i) => [a, x[i]])), home: home.kind === "fixed" ? home.value : x[n], v: NO_PLAYERS };
    },
  };
}

/**
 * Teams and players together, several hundred columns wide: conjugate gradients with a diagonal preconditioner,
 * started from the day before's answer, to a relative residual of 1e-12.
 */
function playerSolver(abbrs: Abbr[], rule: FitRule, centres: Record<Abbr, number> | undefined, players: NonNullable<SeasonInputs["players"]> & { rule: PlayerRule }): Solver {
  const n = abbrs.length;
  const home = rule.home;
  const fitted = home.kind === "fitted";
  const p0 = fitted ? n + 1 : n;
  const { athletes } = players.ratings;
  const dim = p0 + athletes.length;
  const col = new Map<string | Athlete, number>([...abbrs.map((a, i) => [a, i] as const), ...athletes.map((a, j) => [a, p0 + j] as const)]);
  const centre = new Float64Array(dim);
  const { rookieNp } = players.rule;
  const hold = Float64Array.from(athletes, (a) => (rookieNp !== undefined && players.rookies?.has(a) ? rookieNp : players.rule.np));
  const setPlayerCentres = (rating: Float64Array) => { for (let j = 0; j < athletes.length; j++) centre[p0 + j] = players.rule.a * rating[j]; };
  abbrs.forEach((a, i) => (centre[i] = centres?.[a] ?? 0));
  if (fitted) centre[n] = home.centre;
  setPlayerCentres(players.ratings.start);
  const x = centre.slice();
  const offs = [0], idx: number[] = [], val: number[] = [];
  const D = new Float64Array(dim), diag = new Float64Array(dim), xty = new Float64Array(dim);
  const A = new Float64Array(dim), r = new Float64Array(dim), z = new Float64Array(dim), q = new Float64Array(dim), b = new Float64Array(dim);
  const on = new Uint8Array(dim).fill(1);
  const matvec = (v: Float64Array, out: Float64Array) => {
    for (let i = 0; i < dim; i++) out[i] = D[i] * v[i];
    for (let g = 0; g + 1 < offs.length; g++) {
      let d = 0;
      for (let k = offs[g]; k < offs[g + 1]; k++) d += val[k] * v[idx[k]];
      for (let k = offs[g]; k < offs[g + 1]; k++) out[idx[k]] += d * val[k];
    }
  };
  const snapshot = (): Fit => ({ r: Object.fromEntries(abbrs.map((a, i) => [a, x[i]])), home: fitted ? x[n] : home.value, v: new Map(athletes.map((a, j) => [a, x[p0 + j]])) });
  const push = (row: Map<number, number>, y: number) => {
    for (const [c, v] of row) { idx.push(c); val.push(v); diag[c] += v * v; xty[c] += v * y; }
    offs.push(idx.length);
  };
  // Cumulative season minutes and rookie minutes per team, for rookieTeamSoft (version 7's rookie-aware team prior).
  const rookieSoft = players.rule.rookieTeamSoft ?? 0;
  const teamMin = new Float64Array(n), teamRookieMin = new Float64Array(n);
  // Opening-roster baseline and trailing pre-game lineup player-part at preseason start ratings, for seedDrop.
  const seedDrop = centres && rule.seed ? rule.seedDrop : undefined;
  const baseTeamCentre = seedDrop && centres ? Float64Array.from(abbrs, (a) => centres[a] ?? 0) : undefined;
  const startV = seedDrop ? new Map<Athlete, number>(athletes.map((a, j) => [a, players.rule.a * players.ratings.start[j]])) : undefined;
  const startFit: Fit | undefined = startV ? { r: {}, home: 0, v: startV } : undefined;
  const openSum = new Float64Array(n), openCount = new Int32Array(n);
  const predHist: number[][] = Array.from({ length: n }, () => []);
  const observed = new Set<string>();
  const excessOf = (k: number): number => {
    if (!seedDrop || openCount[k] < seedDrop.open) return 0;
    const hist = predHist[k];
    if (hist.length <= seedDrop.open) return 0;
    const from = Math.max(0, hist.length - seedDrop.window);
    let recSum = 0;
    for (let i = from; i < hist.length; i++) recSum += hist[i];
    return Math.max(0, openSum[k] / openCount[k] - recSum / (hist.length - from) - seedDrop.threshold);
  };
  const observe = ({ game: g, lineup }: Pregame): boolean => {
    if (!seedDrop || !startV || !startFit || observed.has(g.id)) return false;
    observed.add(g.id);
    const sides = players.box.games[g.id] ?? {};
    let changed = false;
    for (const [abbr, predL] of [[g.home, lineup.home], [g.away, lineup.away]] as const) {
      const ti = col.get(abbr)!;
      const lines = sides[abbr] ?? [];
      let totMin = 0;
      for (const l of lines) totMin += l[1];
      if (totMin <= 0) continue;
      const before = excessOf(ti);
      let boxPP = 0;
      for (const l of lines) boxPP += ((l[1] * 5) / totMin) * (startV.get(l[0]) ?? 0);
      if (openCount[ti] < seedDrop.open) {
        openSum[ti] += boxPP;
        openCount[ti]++;
      }
      predHist[ti].push(predL.length ? playerPart(startFit, predL) : boxPP);
      if (Math.abs(excessOf(ti) - before) > 1e-12) changed = true;
    }
    return changed;
  };
  // The values at the end of the day before the last day fitted, which a game of that day counts its opponent at.
  let opened = "", dayStart = x.slice();
  return {
    start: snapshot(),
    observe,
    checkpoint() {
      const savedOffsLen = offs.length;
      const savedIdxLen = idx.length;
      const savedDiag = diag.slice();
      const savedXty = xty.slice();
      const savedX = x.slice();
      const savedTeamMin = teamMin.slice();
      const savedTeamRookieMin = teamRookieMin.slice();
      const savedOpenSum = seedDrop ? openSum.slice() : undefined;
      const savedOpenCount = seedDrop ? openCount.slice() : undefined;
      const savedPredLens = seedDrop ? predHist.map((h) => h.length) : undefined;
      const savedObserved = seedDrop ? new Set(observed) : undefined;
      const savedOpened = opened;
      const savedDayStart = dayStart.slice();
      return () => {
        offs.length = savedOffsLen;
        idx.length = savedIdxLen;
        val.length = savedIdxLen;
        diag.set(savedDiag);
        xty.set(savedXty);
        x.set(savedX);
        teamMin.set(savedTeamMin);
        teamRookieMin.set(savedTeamRookieMin);
        if (savedOpenSum && savedOpenCount && savedPredLens && savedObserved) {
          openSum.set(savedOpenSum);
          openCount.set(savedOpenCount);
          for (let i = 0; i < n; i++) predHist[i].length = savedPredLens[i];
          observed.clear();
          for (const id of savedObserved) observed.add(id);
        }
        opened = savedOpened;
        dayStart = savedDayStart.slice();
      };
    },
    add(p) {
      observe(p);
      const { game: g, b2b } = p;
      const sides = players.box.games[g.id] ?? {};
      const [homeRow, awayRow] = ([[g.home, 1], [g.away, -1]] as const).map(([abbr, sign]) => {
        const ti = col.get(abbr)!;
        const row = new Map<number, number>([[ti, sign]]);
        const lines = sides[abbr] ?? [];
        for (const l of lines) {
          const c = col.get(l[0])!;
          row.set(c, (row.get(c) ?? 0) + (sign * l[1]) / 48);
          if (rookieSoft) {
            teamMin[ti] += l[1];
            if (players.rookies?.has(l[0])) teamRookieMin[ti] += l[1];
          }
        }
        return row;
      });
      if (fitted && !g.neutral) homeRow.set(n, 1);
      const y = counted(g.hs - g.as, rule.margin) - b2b - (fitted || g.neutral ? 0 : home.value);
      if (rule.opponents !== "fixed") return push(new Map([...homeRow, ...awayRow]), y);
      // Each side's row holds the other side at its value before the game's day, so later games never reach back.
      const was = dayKey(g.t) === opened ? dayStart : x;
      const part = (row: Map<number, number>) => { let s = 0; for (const [c, v] of row) s += v * was[c]; return s; };
      push(homeRow, y - part(awayRow));
      push(awayRow, y - part(homeRow));
    },
    fit(day, strength, rating, free) {
      if (day !== opened) { opened = day; dayStart = x.slice(); }
      setPlayerCentres(rating ?? players.ratings.after.get(day)!);
      for (let k = 0; k < dim; k++) {
        if (k < n) {
          let d = rookieSoft && teamMin[k] > 0 ? strength / (1 + rookieSoft * (teamRookieMin[k] / teamMin[k])) : strength;
          if (seedDrop && baseTeamCentre) {
            const excess = excessOf(k);
            centre[k] = baseTeamCentre[k] - seedDrop.shift * excess;
            d /= 1 + seedDrop.soft * excess;
          }
          D[k] = d;
        } else {
          D[k] = k < p0 && fitted ? home.weight : hold[k - p0];
        }
        b[k] = xty[k] + D[k] * centre[k];
      }
      // With `free`, conjugate gradients on the free columns alone, the rest held at the day before's values.
      if (free) for (let k = 0; k < dim; k++) on[k] = k < n ? Number(free.teams.has(abbrs[k])) : k < p0 ? 1 : Number(free.players.has(athletes[k - p0]));
      else on.fill(1);
      matvec(x, A);
      let rz = 0, bb = 0;
      for (let k = 0; k < dim; k++) { r[k] = on[k] ? b[k] - A[k] : 0; z[k] = r[k] / (diag[k] + D[k]); q[k] = z[k]; rz += r[k] * z[k]; if (on[k]) bb += b[k] * b[k]; }
      for (let it = 0; it < 2000; it++) {
        let rr = 0;
        for (let k = 0; k < dim; k++) rr += r[k] * r[k];
        if (rr <= 1e-24 * bb) break;
        matvec(q, A);
        let qa = 0;
        for (let k = 0; k < dim; k++) qa += q[k] * A[k];
        const alpha = rz / qa;
        let rz2 = 0;
        for (let k = 0; k < dim; k++) { x[k] += alpha * q[k]; r[k] = on[k] ? r[k] - alpha * A[k] : 0; z[k] = r[k] / (diag[k] + D[k]); rz2 += r[k] * z[k]; }
        const beta = rz2 / rz;
        rz = rz2;
        for (let k = 0; k < dim; k++) q[k] = z[k] + beta * q[k];
      }
      return snapshot();
    },
  };
}

/**
 * The standard normal distribution function, from Numerical Recipes' erfc (fractional error under 1.2e-7).
 * It returns exactly 0.5 at 0, where the approximation is 3e-8 off, so level teams on neutral ground are even.
 */
export function phi(z: number): number {
  if (z === 0) return 0.5;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.5 * x);
  const erfc = t * Math.exp(-x * x - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return z >= 0 ? 1 - erfc / 2 : erfc / 2;
}

/**
 * Elo points per sigma of expected margin. Phi(z) is within 0.0095 of the logistic 1 / (1 + e^(-1.702 z)), so
 * at this scale the model's chance for a rating gap is within a point of classic Elo's 1 / (1 + 10^(-gap / 400)):
 * 100 points makes a 63% favourite, where classic Elo says 64%. docs/model.md, table 9.
 */
export const ELO_PER_SIGMA = (400 / Math.LN10) * 1.702;

/**
 * A season's opening games have different expected-margin scale from mid-season games, so win probabilities are
 * rescaled while either side has played fewer than `games` games (reading the widening of `src/lib/site.ts` `SITE`):
 * - When neither side has played yet (`kH === 0 && kA === 0`) and `widen0` is set, both predicted lineups are empty
 *   (seed and home court alone, roughly half the mid-season margin spread), so the gap is divided by `widen0` (< 1).
 * - Once at least one side has played (`max(kH, kA) >= 1`) while either side still has fewer than `games` games,
 *   populated player lineups stack on top of preseason seeds before the fit absorbs them, inflating raw expected
 *   margins, so the gap is divided by `widen` (> 1).
 */
export const EARLY: { games: number; widen: number; widen0?: number } = {
  games: 5,
  widen: SITE.widen,
  ...(SITE.widen0 !== undefined ? { widen0: SITE.widen0 } : {}),
};

/**
 * Widening multiplier for a game whose sides have played `played` games (a single count `k`, or `[home, away]`):
 * `widen0` only when both sides are at `0` (if set), `widen` while either side has played fewer than `early.games`,
 * and `1` once both sides have reached `early.games`.
 */
export function earlyWiden(
  played: number | readonly [number, number],
  early: { games: number; widen: number; widen0?: number } = EARLY,
): number {
  const minK = typeof played === "number" ? played : Math.min(played[0], played[1]);
  const maxK = typeof played === "number" ? played : Math.max(played[0], played[1]);
  return minK >= early.games ? 1 : maxK === 0 && early.widen0 !== undefined ? early.widen0 : early.widen;
}

/** The model's win chance for a rating gap in Elo points, given games played (`k` or `[home, away]`). */
export const winProb = (gap: number, played: number | readonly [number, number] = Infinity) =>
  phi(gap / (ELO_PER_SIGMA * earlyWiden(played)));

/** The fewest games either side of `game` had played, by `log`. */
export const played = (log: Record<Abbr, readonly unknown[]>, game: Game) => Math.min(log[game.home].length, log[game.away].length);

/** Games each side of `game` had played (`[home, away]`), by `log`. */
export const playedPair = (log: Record<Abbr, readonly unknown[]>, game: Game): readonly [number, number] => [
  log[game.home].length,
  log[game.away].length,
];

type Pair = { h: number; a: number };
/**
 * One final game: the home side's pre-game chance; each side's rating on the chart at the end of the day before and
 * at the end of the game's day, whose difference is the side's whole move that day (src/lib/ledger.ts splits it
 * into the game's result, the players and the other games); and `shown`, the rating at the end of the game's day.
 */
export type Result = { game: Game; day: string; p: number; pre: Pair; post: Pair; shown: Pair };
export type Snapshot = { day: string; r: Record<Abbr, number> };
export type TeamGame = { result: Result; side: "h" | "a" };
/** `hi` and `lo` are the team's highest and lowest rating on any day of the season, its seed included. */
export type TeamStats = { hi: number; lo: number };

export type Season = {
  data: SeasonData;
  abbrs: Abbr[];
  /** Each team's shown rating today. */
  r: Record<Abbr, number>;
  /**
   * Each game still to play's expected home margin by id, in Elo points, as its chance reads it: the two sides' team
   * parts and the player parts of the lineups that game is priced with, home court, the back-to-back and the extra
   * term for the minutes its lineups leave out (src/lib/inputs.ts).
   */
  gaps: Record<string, number>;
  /** The home edge the latest fit measured, in Elo points. */
  home: number;
  rank: Record<Abbr, number>;
  results: Result[];
  log: Record<Abbr, TeamGame[]>;
  series: Snapshot[];
  stats: Record<Abbr, TeamStats>;
  order: Abbr[];
  upcoming: Game[];
  /** What the back-to-back adds to each game's home edge, in Elo points: the chances use it, the ratings never do. */
  b2b: Record<string, number>;
  /** The lineup each team's shown rating counts, slot by slot: 1000, its team part and their `adds` make up `r`. */
  players: Record<Abbr, PlayerPart[]>;
  /** The latest fit, in margin units: each team's team part, home edge and each player's value. */
  fit: Fit;
};

/**
 * What compute() reads beyond a season's games: each team's seed, the season's home edge, its players' lines, box
 * ratings, the lineups its games, played and to come, are priced with, the rotation its shown rating counts and its
 * rookies, and each game's extra term (src/lib/inputs.ts modelInputs).
 */
export type ModelInputs = SeasonInputs & {
  home?: number;
  rookie?: RookieRule;
  seedDrop?: SeedDropRule;
  players?: { rotation: SeasonRotations; prospects?: ReadonlyMap<string, Sides<readonly PricedProspect[]>> };
};

/** The site's fit rule for a season: PARAMS with the season's home edge and version rookie/seedDrop settings when its inputs carry them. */
export const seasonRule = ({ home, rookie, seedDrop }: Pick<ModelInputs, "home" | "rookie" | "seedDrop">): FitRule => {
  const players = rookie ? { ...PARAMS.players, ...rookie } : PARAMS.players;
  return {
    ...PARAMS,
    players,
    ...(home !== undefined ? { home: { kind: "fixed", value: home } } : {}),
    ...(seedDrop ? { seedDrop } : {}),
  };
};

const fitModelCache = new WeakMap<SeasonData, WeakMap<ModelInputs, FitDay[]>>();

/** The site's model fitted to a season (memoized by (data, inputs) object identity). */
export function fitModel(data: SeasonData, inputs: ModelInputs): FitDay[] {
  let byInputs = fitModelCache.get(data);
  if (!byInputs) {
    byInputs = new WeakMap();
    fitModelCache.set(data, byInputs);
  }
  let hit = byInputs.get(inputs);
  if (!hit) {
    hit = fitSeason(data, seasonRule(inputs), inputs);
    byInputs.set(inputs, hit);
  }
  return hit;
}

/** Standard competition ranks on displayed (rounded) ratings: equal ratings share a rank, the next rank skips. */
export function ranksOf(ratings: Record<Abbr, number>) {
  const vals = Object.entries(ratings).map(([a, v]) => [a, Math.round(v)] as const);
  return Object.fromEntries(vals.map(([a, v]) => [a, 1 + vals.filter(([, w]) => w > v).length]));
}

const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
/** The US Eastern calendar day a game belongs to, as YYYY-MM-DD. */
export const dayKey = (iso: string) => dayFmt.format(new Date(iso));
export const addDays = (key: string, n: number) => new Date(Date.parse(key + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);

/** The lineup each team's shown rating counts on opening night, and after each game day. */
export type ShownLineups = { opening: Record<Abbr, Lineup>; after: Map<string, Record<Abbr, Lineup>> };

/**
 * The lineup each team's shown rating counts: on opening night the rotation of its first game, when that game
 * has one, and after each game day the latest rotation it has had.
 */
export function shownLineups(data: SeasonData, rotation: SeasonRotations | undefined): ShownLineups {
  const days = finalDays(data);
  const first = new Map<Abbr, string>();
  for (const { day, games } of days) for (const g of games) for (const abbr of [g.home, g.away]) if (!first.has(abbr)) first.set(abbr, day);
  const opening: Record<Abbr, Lineup> = Object.fromEntries(Object.keys(data.teams).map((abbr) => [abbr, rotation?.get(first.get(abbr) ?? "")?.[abbr] ?? []]));
  const after = new Map<string, Record<Abbr, Lineup>>();
  let usual = opening;
  for (const { day } of days) after.set(day, (usual = Object.assign({}, usual, rotation?.get(day))));
  return { opening, after };
}

/**
 * The season as the site shows it. A team's shown rating is its team part plus the player part of its rotation
 * (usualRotations() in src/lib/players.ts), on the Elo scale: 1000 plus the fitted margin units times
 * ELO_PER_SIGMA / SIGMA. Nothing re-centres the league, so only a team's own fit and players move it, and the
 * league's average floats. Until a team's first game is played it shows its seed alone; once it is, the days
 * before it count that game's rotation, if it has one. A game's `pre` and `post` are the team's ratings on the
 * chart at the end of the day before and of the game's day, so a game's change always matches the rating beside
 * it, a change of players that day included. After a team's last game in the season's file, played or to come,
 * its rating holds where that game day left it.
 */
export function compute(data: SeasonData, inputs: ModelInputs = {}): Season {
  const abbrs = Object.keys(data.teams);
  const { centres, players } = inputs;
  const scale = ELO_PER_SIGMA / PARAMS.sigma;
  const days = fitModel(data, inputs);
  const shown = shownLineups(data, players?.rotation);
  let usual = shown.opening;
  const rated = (fit: Fit, lineups: Record<Abbr, Lineup>) => Object.fromEntries(abbrs.map((a) => [a, START + (fit.r[a] + playerPart(fit, lineups[a])) * scale]));
  const start = days[0]?.before ?? startFit(abbrs, seasonRule(inputs), centres);
  const opening = rated(start, usual);
  let r = opening;
  let latest = start;
  const log: Record<Abbr, TeamGame[]> = Object.fromEntries(abbrs.map((a) => [a, []]));
  const results: Result[] = [];
  const endOfDay = new Map<string, Record<Abbr, number>>();
  const lastDay = new Map<Abbr, string>();
  for (const g of data.games) for (const a of [g.home, g.away]) if (dayKey(g.t) > (lastDay.get(a) ?? "")) lastDay.set(a, dayKey(g.t));
  const held = new Map<Abbr, number>();

  for (const { day, games, before, after } of days) {
    const priced = games.map((pg) => ({
      pg,
      p: phi(expected(before, pg) / (PARAMS.sigma * earlyWiden(playedPair(log, pg.game)))),
    }));
    usual = shown.after.get(day)!;
    const now = rated(after, usual);
    for (const a of abbrs) {
      const h = held.get(a);
      if (h !== undefined) now[a] = h;
      else if (lastDay.get(a) === day) held.set(a, now[a]);
    }
    const prev = r;
    r = now;
    latest = after;
    for (const { pg: { game }, p } of priced) {
      const side = (ratings: Record<Abbr, number>) => ({ h: ratings[game.home], a: ratings[game.away] });
      const result: Result = { game, day, p, pre: side(prev), post: side(r), shown: side(r) };
      results.push(result);
      log[game.home].push({ result, side: "h" });
      log[game.away].push({ result, side: "a" });
    }
    endOfDay.set(day, r);
  }

  // One snapshot per calendar day from the day before opening night to the latest game day.
  const series: Snapshot[] = [];
  if (results.length) {
    const first = results[0].day;
    const last = results[results.length - 1].day;
    let cur = opening;
    series.push({ day: addDays(first, -1), r: cur });
    for (let d = first; d <= last; d = addDays(d, 1)) {
      cur = endOfDay.get(d) ?? cur;
      series.push({ day: d, r: cur });
    }
  }

  const stats = Object.fromEntries(
    abbrs.map((a) => {
      const s: TeamStats = { hi: opening[a], lo: opening[a] };
      for (const d of series) {
        s.hi = Math.max(s.hi, d.r[a]);
        s.lo = Math.min(s.lo, d.r[a]);
      }
      return [a, s];
    }),
  );

  const second = secondNights(data);
  const order = [...abbrs].sort((x, y) => r[y] - r[x] || data.teams[x].name.localeCompare(data.teams[y].name));
  const upcoming = data.games.filter((g) => !g.final);
  const pregame = pregameOf(PARAMS, second, inputs);
  const gaps = Object.fromEntries(upcoming.map((g) => [g.id, expected(latest, pregame(g)) * scale]));
  // Each slot of a team's lineup as of `day`, from the fit and lineup of the last game day on or before it, or the
  // opening night's.
  const lineupOn = (a: Abbr, day: string | undefined) => {
    const then = day === undefined ? undefined : days.findLast((d) => d.day <= day);
    return { fit: then?.after ?? start, lineup: then ? shown.after.get(then.day)![a] : shown.opening[a] };
  };
  const parts = Object.fromEntries(abbrs.map((a) => {
    // A held team's rating, and so its split, is its last game day's.
    const day = held.has(a) ? lastDay.get(a) : days.at(-1)?.day;
    const ago = lineupOn(a, day && addDays(day, -7));
    const before = new Map(playerParts(ago.fit, ago.lineup, scale).map((p) => [p.athlete, p.adds]));
    const { fit, lineup } = lineupOn(a, day);
    const worth = slotWorth(fit, lineup, scale);
    return [a, playerParts(fit, lineup, scale).map((p, k): PlayerPart => ({ ...p, weekAgo: before.get(p.athlete) ?? 0, worth: worth[k] }))];
  }));
  return {
    data, abbrs, r, gaps, home: latest.home * scale, rank: ranksOf(r), log, results, series, stats, order, upcoming,
    b2b: Object.fromEntries(data.games.map((g) => [g.id, b2bTerm(PARAMS, second.get(g.id)!) * scale])),
    players: parts,
    fit: latest,
  };
}

/** A per-game change as the reader sees it: the gap between the two displayed (rounded) ratings. */
export const shownChange = (pre: number, post: number) => Math.round(post) - Math.round(pre);
