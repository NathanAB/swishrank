// Version 5 as the site ran it (scripts/candidates/v5-daily.ts), with a box rating whose stat weights are fitted to
// plus-minus in place of Game Score's (src/lib/box-weights.ts), the way Box Plus/Minus is fitted to RAPM. Each season's
// box weights come from the seasons before it. The new box rating is in plus-minus points per 100 possessions, not
// Game Score points, so what a player's centre counts of it, `a`, is searched with version 5's own settings: the
// on-court rating's ridge, half-life and box prior, and its weight, each combination with SIGMA and the early widening
// fitted by maximum likelihood on the seasons before the one scored, as scripts/candidates/v5.ts does. The search
// refits the on-court rating weekly and prices with version 4's lineups, as version 5's does; the scored season is
// priced as the site prices, refitted every game day with roster-based lineups at the fill chosen from the same seasons.
import { readFileSync } from "node:fs";
import type { DraftFile } from "../../src/lib/draft.ts";
import { EARLY, fitModel, phi, seasonRule } from "../../src/lib/elo.ts";
import {
  fitBoxWeights,
  learnedBoxRatings,
  type BoxWeights,
  type WeightSeason,
} from "../../src/lib/box-weights.ts";
import {
  mixed,
  modelInputs,
  scaled,
  type OnCourt,
} from "../../src/lib/inputs.ts";
import {
  onCourtRatings,
  onCourtWalk,
  type OnCourtRule,
  type OnCourtWalk,
} from "../../src/lib/on-court.ts";
import {
  parseBox,
  type BoxRatings,
  type SeasonBox,
} from "../../src/lib/players.ts";
import type { RosterRule } from "../../src/lib/roster-lineups.ts";
import { parseStints, type SeasonStints } from "../../src/lib/stints.ts";
import { V4 } from "../../src/lib/v4.ts";
import { loss, modelRows, type Row } from "../evaluate.ts";
import {
  callsOf,
  type Candidate,
  type Chosen,
  type Season,
} from "../past-seasons.ts";
import { chooseFill, withRoster } from "../roster-candidates.ts";
import { priced as pricedV5 } from "./v5.ts";

const draft = JSON.parse(
  readFileSync(new URL("../../src/data/draft.json", import.meta.url), "utf8"),
) as DraftFile;

/** The settings: version 5's, and `a`, what a player's centre counts of his box rating. */
export type Settings = {
  a: number;
  onCourt: OnCourt;
  sigma: number;
  widen: number;
};
export type Search = {
  rules: readonly OnCourtRule[];
  as: readonly number[];
  weights: readonly number[];
};

/**
 * Version 5's ridges, half-lives and weights. Version 5's box prior of 0.5 and box weight of 0.08 are in Game Score
 * points, and one Game Score point is worth about 0.49 of the new rating's (src/lib/box-weights.ts perGameScore), so
 * the box prior is searched around 1 and `a` around 0.16, at half to twice each.
 */
export const SEARCH: Search = {
  rules: [1500, 3000, 6000].flatMap((ridge) =>
    [365, 730, 1460].flatMap((halfLife) =>
      [0.5, 1, 1.5].map((boxPrior) => ({
        ridge,
        halfLife,
        boxPrior,
        refitEvery: 7,
      })),
    ),
  ),
  as: [0.08, 0.12, 0.16, 0.2, 0.24, 0.28, 0.32],
  weights: Array.from({ length: 16 }, (_, i) => i / 50),
};

/** The `a` and on-court weight the search's fits are made at; the margins at any other lie on the plane through them. */
const A0 = 0.16;
const PROBE = 0.1;

export const describe = (
  { a, onCourt, sigma, widen }: Settings,
  box = "box weights fitted to plus-minus",
) =>
  `${box}, counted at ${a.toFixed(2)}; on-court rating with ridge ${onCourt.ridge}, half-life ${onCourt.halfLife} days and box prior ${onCourt.boxPrior}, refitted every ${onCourt.refitEvery === 1 ? "game day" : `${onCourt.refitEvery} game days`}, at weight ${onCourt.weight.toFixed(2)}; SIGMA ${sigma}, early widening ${widen}`;

const parsedBox = new WeakMap<Season, SeasonBox>();
const boxOf = (s: Season) =>
  parsedBox.get(s) ??
  parsedBox
    .set(
      s,
      s.box === undefined
        ? { season: s.data.season, games: {} }
        : parseBox(s.box, s.data.season),
    )
    .get(s)!;
const parsedStints = new WeakMap<Season, SeasonStints | null>();
const stintsOf = (s: Season) => {
  if (!parsedStints.has(s))
    parsedStints.set(
      s,
      s.stints === undefined ? null : parseStints(s.stints, s.data.season),
    );
  return parsedStints.get(s) ?? undefined;
};

/** The same season, parsed once: boxOf() and stintsOf() keep one parse a season. */
const same = (x: WeightSeason, y: WeightSeason) =>
  x.data === y.data && x.box === y.box && x.stints === y.stints;
/** Box weights by the seasons they were fitted on, kept by those seasons' identity. */
const fittedWeights: {
  seasons: readonly WeightSeason[];
  weights: BoxWeights;
}[] = [];
export function weightsFrom(seasons: readonly WeightSeason[]): BoxWeights {
  const hit = fittedWeights.find(
    (f) =>
      f.seasons.length === seasons.length &&
      f.seasons.every((s, i) => same(s, seasons[i])),
  );
  if (hit) return hit.weights;
  const weights = fitBoxWeights(seasons);
  fittedWeights.push({ seasons: [...seasons], weights });
  return weights;
}

/**
 * The new box ratings of `seasons` by season id (src/lib/box-weights.ts learnedBoxRatings), each fit kept across
 * calls. A season priced is never the first: with no season before it, the candidate is version 4.
 */
export const learned = (seasons: readonly Season[]): Map<string, BoxRatings> =>
  learnedBoxRatings(
    seasons.map((s) => ({ data: s.data, box: boxOf(s), stints: stintsOf(s) })),
    draft,
    weightsFrom,
  );

/** A season list's box ratings by season id, oldest first: learned() for this candidate. */
export type BoxOf = (seasons: readonly Season[]) => Map<string, BoxRatings>;
/** A box rating the candidate can run on: the candidate's name with it, its label in the settings, and its ratings. */
export type BoxRule = { name: string; label: string; of: BoxOf };

/** Seasons the search has fitted, oldest first: rows with every centre 0, at A0 alone, and at A0 with each rule at PROBE. */
type Searched = {
  seasons: Season[];
  zero: Row[][];
  base: Row[][];
  rules: { walk: OnCourtWalk; probe: Row[][] }[];
};

function searcher(
  search: Search,
  boxesOf: BoxOf,
): (earlier: readonly Season[]) => Searched {
  const fresh = (): Searched => ({
    seasons: [],
    zero: [],
    base: [],
    rules: search.rules.map((rule) => ({ walk: onCourtWalk(rule), probe: [] })),
  });
  let kept = fresh();
  return (earlier) => {
    if (
      !earlier.every(
        (s, i) => i >= kept.seasons.length || s === kept.seasons[i],
      )
    )
      kept = fresh();
    if (kept.seasons.length >= earlier.length) return kept;
    const inputs = modelInputs(earlier, draft);
    const boxes = boxesOf(earlier);
    for (const season of earlier.slice(kept.seasons.length)) {
      const { data } = season;
      const own = inputs.get(data.season);
      if (!own?.players)
        throw new Error(`v5-bpm: season ${data.season} has no model inputs`);
      const { players } = own;
      const rule = seasonRule(own);
      const box = boxes.get(data.season)!;
      const rows = (ratings: BoxRatings) =>
        modelRows(data, rule, { ...own, players: { ...players, ratings } });
      kept.zero.push(rows(scaled(box, 0)));
      kept.base.push(rows(mixed(box, undefined, A0, 0).ratings));
      for (const r of kept.rules)
        r.probe.push(
          rows(
            mixed(
              box,
              r.walk.next({ data, stints: stintsOf(season) }, box),
              A0,
              PROBE,
            ).ratings,
          ),
        );
      kept.seasons.push(season);
    }
    return kept;
  };
}

/** The s that minimises the log loss of Phi(e / (unit * s)) over the rows `keep` takes, as scripts/evaluate.ts fits SIGMA. */
function scaleByLikelihood(
  e: Float64Array,
  y: Uint8Array,
  keep: Uint8Array | null,
  unit: number,
): number {
  const f = (ls: number) => {
    const s = unit * Math.exp(ls);
    let t = 0;
    for (let i = 0; i < e.length; i++)
      if (!keep || keep[i]) t += loss(phi(e[i] / s), y[i] as 0 | 1);
    return t;
  };
  let a = Math.log(0.01),
    b = Math.log(1000);
  const g = (Math.sqrt(5) - 1) / 2;
  let c = b - g * (b - a),
    d = a + g * (b - a),
    fc = f(c),
    fd = f(d);
  for (let i = 0; i < 80; i++) {
    if (fc < fd) {
      b = d;
      d = c;
      fd = fc;
      c = b - g * (b - a);
      fc = f(c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + g * (b - a);
      fd = f(d);
    }
  }
  return Math.exp((a + b) / 2);
}

const round = (x: number, places: number) => Number(x.toFixed(places));

export type Score = { settings: Settings; loss: number };

/** Every combination of `search`, in its order, scored on the first `n` seasons of `searched`. */
function scores(search: Search, searched: Searched, n: number): Score[] {
  const zero = searched.zero.slice(0, n).flat(),
    base = searched.base.slice(0, n).flat();
  const y = Uint8Array.from(zero, (r) => r.y),
    early = Uint8Array.from(zero, (r) => Number(r.k < EARLY.games));
  return searched.rules.flatMap(({ probe }, at) => {
    const probed = probe.slice(0, n).flat();
    return search.as.flatMap((a) =>
      search.weights.map((weight): Score => {
        const e = Float64Array.from(
          zero,
          (r, i) =>
            r.e +
            (a / A0) * (base[i].e - r.e) +
            (weight / PROBE) * (probed[i].e - base[i].e),
        );
        const sigma = round(scaleByLikelihood(e, y, null, 1), 3);
        const widen = round(scaleByLikelihood(e, y, early, sigma), 2);
        let t = 0;
        for (let i = 0; i < e.length; i++)
          t += loss(
            phi(e[i] / (sigma * (early[i] ? widen : 1))),
            y[i] as 0 | 1,
          );
        return {
          settings: {
            a,
            onCourt: { ...search.rules[at], weight },
            sigma,
            widen,
          },
          loss: t / e.length,
        };
      }),
    );
  });
}

/** The candidate with `settings`, pricing the season after `earlier` with roster-based lineups under `roster`. */
export const priced = (
  earlier: readonly Season[],
  settings: Settings,
  roster: RosterRule,
  box: BoxRule = LEARNED,
): Chosen => ({
  settings: withRoster(describe(settings, box.label), roster),
  price: (season) => {
    const all = [...earlier, season];
    const id = season.data.season;
    const own = modelInputs(all, draft, undefined, roster).get(id)!;
    const boxes = box.of(all);
    const residual = settings.onCourt.weight
      ? onCourtRatings(
          all.map((s) => ({ data: s.data, stints: stintsOf(s) })),
          boxes,
          settings.onCourt,
        ).get(id)
      : undefined;
    const players = {
      ...own.players!,
      ...mixed(boxes.get(id)!, residual, settings.a, settings.onCourt.weight),
    };
    return callsOf(
      season.data,
      fitModel(season.data, { ...own, players }),
      settings.sigma,
      settings.widen,
    );
  },
});

const daily = (s: Settings): Settings => ({
  ...s,
  onCourt: { ...s.onCourt, refitEvery: 1 },
});

/**
 * The candidate choosing by `search`: the combination with the lowest log loss on the earlier seasons, the earlier
 * in the search's order of two that tie. With no earlier season it is what scripts/candidates/v5-daily.ts is then:
 * version 4's ratings, SIGMA and widening, with roster-based lineups.
 */
export const LEARNED: BoxRule = {
  name: "Version 5 with box weights fitted to plus-minus",
  label: "box weights fitted to plus-minus",
  of: learned,
};

export function versionBpm(
  search: Search,
  box: BoxRule = LEARNED,
): Candidate & {
  scores(earlier: readonly Season[]): Score[];
  settings(earlier: readonly Season[]): Settings;
} {
  const fitted = searcher(search, box.of);
  const scored = (earlier: readonly Season[]) =>
    scores(search, fitted(earlier), earlier.length);
  const chosen: { earlier: readonly Season[]; settings: Settings }[] = [];
  const settings = (earlier: readonly Season[]): Settings => {
    const hit = chosen.find(
      (c) =>
        c.earlier.length === earlier.length &&
        c.earlier.every((s, i) => s === earlier[i]),
    );
    if (hit) return hit.settings;
    const found = scored(earlier).reduce((best, s) =>
      s.loss < best.loss ? s : best,
    ).settings;
    chosen.push({ earlier: [...earlier], settings: found });
    return found;
  };
  return {
    name: box.name,
    scores: scored,
    settings,
    choose: (earlier) => {
      const roster = { fill: chooseFill(earlier) };
      if (!earlier.length)
        return pricedV5(
          earlier,
          {
            onCourt: { ...search.rules[0], refitEvery: 1, weight: 0 },
            sigma: V4.sigma,
            widen: V4.widen,
          },
          roster,
        );
      return priced(earlier, daily(settings(earlier)), roster, box);
    },
  };
}

/** Candidate files this one is also scored against (scripts/backtest-v5.ts): version 5 as the site ran it. */
export const against = ["v5-daily"];

export default versionBpm(SEARCH);
