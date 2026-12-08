// The track record page's figures: every pre-game chance the model gave a game that has since been played, scored
// against how the game went, by band of stated chance, by season, beside Vegas's chances on the games Vegas
// priced, and with the biggest upsets behind the numbers. The scores are the backtests' own (scripts/evaluate.ts).
import { accuracy, brier, logLoss } from "../../scripts/evaluate.ts";
import type { Result, Season } from "./elo.ts";
import { outcome, UPSET, upset, type Outcome } from "./facts.ts";
import { percent } from "./format.ts";
import type { SeasonView } from "./season.ts";

/** One played game as the model called it: `p` is the home side's pre-game chance, `y` 1 when the home side won. */
export type Call = { id: string; season: string; p: number; y: 0 | 1 };

/** Each played game's call, from a season's results. */
export const callsOf = (season: string, results: readonly Result[]): Call[] =>
  results.flatMap(({ game: g, p }) =>
    g.hs === null || g.as === null
      ? []
      : [{ id: g.id, season, p, y: g.hs > g.as ? 1 : 0 }],
  );

/** The favourite's stated chance. An even game makes the home side the favourite, as `accuracy` counts it. */
const favourite = (c: Pick<Call, "p">) => Math.max(c.p, 1 - c.p);
const favouriteWon = (c: Pick<Call, "p" | "y">) => c.p >= 0.5 === (c.y === 1);

/** Whether the winner's displayed pre-game chance was under UPSET percent, matching `facts.ts upset`. */
export const isUpsetCall = (c: Pick<Call, "p" | "y">) =>
  percent(c.y === 1 ? c.p : 1 - c.p) < UPSET;

/** A band's width in percentage points. */
export const BAND_WIDTH = 5;
const BANDS = 10;

/**
 * Games whose favourite was given from `lo` percent up to `lo` + BAND_WIDTH (the last band takes 100% too): how
 * many, how many the favourite won, and the mean chance it was given, from 0 to 1.
 */
export type Band = { lo: number; games: number; won: number; stated: number };

/** The favourite's stated chance in 5-point bands from 50% to 100%, leaving out a band with no games. */
export function bands(calls: readonly Call[]): Band[] {
  const acc = Array.from({ length: BANDS }, () => ({
    games: 0,
    won: 0,
    sum: 0,
  }));
  for (const c of calls) {
    const f = favourite(c);
    // f * 20 rather than (f - 0.5) / 0.05: 0.6 - 0.5 is a hair under 0.1, which would put 60% in the 55% band.
    const b =
      acc[Math.min(BANDS - 1, Math.floor(f * (100 / BAND_WIDTH)) - BANDS)];
    b.games++;
    b.sum += f;
    if (favouriteWon(c)) b.won++;
  }
  return acc.flatMap((b, i) =>
    b.games
      ? [
          {
            lo: 50 + i * BAND_WIDTH,
            games: b.games,
            won: b.won,
            stated: b.sum / b.games,
          },
        ]
      : [],
  );
}

/** A set of calls scored: how many, the share the favourite won, log loss, Brier score and upsets under UPSET%. */
export type Summary = {
  games: number;
  favouriteWon: number;
  logLoss: number;
  brier: number;
  upsets: number;
};

export const summary = (calls: readonly Pick<Call, "p" | "y">[]): Summary =>
  calls.length === 0
    ? { games: 0, favouriteWon: NaN, logLoss: NaN, brier: NaN, upsets: 0 }
    : {
        games: calls.length,
        favouriteWon: accuracy(calls),
        logLoss: logLoss(calls),
        brier: brier(calls),
        upsets: calls.filter(isUpsetCall).length,
      };

/** A source of chances: game id to the home side's chance. */
export type Chances = Readonly<Record<string, number>>;

/** Vegas's calls on the games Vegas priced, preserving each call's season, id and outcome. */
export const vegasCalls = (calls: readonly Call[], vegas: Chances): Call[] =>
  calls.filter((c) => c.id in vegas).map((c) => ({ ...c, p: vegas[c.id] }));

/** The model and Vegas, each scored on the same games: those Vegas has a line for. */
export type SameGames = { model: Summary; vegas: Summary };

export function sameGames(calls: readonly Call[], vegas: Chances): SameGames {
  const priced = calls.filter((c) => c.id in vegas);
  return {
    model: summary(priced),
    vegas: summary(priced.map((c) => ({ p: vegas[c.id], y: c.y }))),
  };
}

/** Axis scale for the square calibration plot: runs from `lo`% to 100% in clean 10- or 20-point steps. */
export type CalibrationScale = { lo: number; step: number; ticks: number[] };

/**
 * The shared scale for model and Vegas calibration curves: starts at 50%, or lower if any band's favourites won
 * less often than that, switching to 20-point steps when the span exceeds 60 points so ticks never crowd.
 */
export function calibrationScale(
  modelBands: readonly Band[],
  vegasBands: readonly Band[] = [],
): CalibrationScale {
  const all = [...modelBands, ...vegasBands];
  const lowest = all.length
    ? Math.max(
        0,
        Math.min(
          50,
          ...all.map((b) => Math.floor((b.won / b.games) * 10) * 10),
        ),
      )
    : 50;
  const step = 100 - lowest > 60 ? 20 : 10;
  const lo = step === 20 ? Math.floor(lowest / 20) * 20 : lowest;
  const ticks = Array.from(
    { length: (100 - lo) / step + 1 },
    (_, i) => lo + i * step,
  );
  return { lo, step, ticks };
}

/** Dot radius scaled monotonically with sqrt of sample count (from `minR` to `maxR`), clamped to `[minR, maxR]`. */
export function dotRadius(
  games: number,
  maxGames: number,
  minR = 3.5,
  maxR = 10,
): number {
  if (maxGames <= 0 || games <= 0) return minR;
  return minR + (maxR - minR) * Math.sqrt(Math.min(1, games / maxGames));
}

/** One upset outcome paired with the season it belonged to, for linking straight into its game page. */
export type UpsetGame = { seasonId: string; outcome: Outcome };

/** How many biggest upsets the page surfaces by default (forms exact 3x2 / 2x3 / 1x6 grids across viewports). */
export const UPSET_LIMIT = 6;

/**
 * The wins with the lowest pre-game win chances among upsets (displayed chance under UPSET%), breaking ties by
 * larger winning margin, then newest game, then game id.
 */
export function biggestUpsets(
  seasons: readonly Pick<SeasonInput, "id" | "model">[],
  limit = UPSET_LIMIT,
): UpsetGame[] {
  const found: UpsetGame[] = [];
  for (const s of seasons) {
    for (const r of s.model.results) {
      const o = outcome(r);
      if (upset(o)) found.push({ seasonId: s.id, outcome: o });
    }
  }
  found.sort(
    (a, b) =>
      a.outcome.winner.chance - b.outcome.winner.chance ||
      b.outcome.winner.score -
        b.outcome.loser.score -
        (a.outcome.winner.score - a.outcome.loser.score) ||
      b.outcome.result.game.t.localeCompare(a.outcome.result.game.t) ||
      a.outcome.result.game.id.localeCompare(b.outcome.result.game.id),
  );
  return found.slice(0, limit);
}

/** What the page reads of a season: the model's results, and Vegas's chances for its games. */
export type SeasonInput = Pick<SeasonView, "id" | "label" | "current"> & {
  model: Pick<Season, "results">;
  vegas: Chances;
};

/** The scored view for either all seasons pooled or one season on its own. */
export type RecordView = {
  all: Summary;
  bands: Band[];
  vegasBands: Band[];
  same: SameGames;
  upsets: UpsetGame[];
};

/** One season's row in the season-by-season table, including its head-to-head against Vegas. */
export type SeasonRecordRow = Pick<SeasonView, "id" | "label" | "current"> &
  Summary & { same: SameGames };

export type TrackRecord = RecordView & {
  /** The first season scored, "2015–16". */
  since: string;
  /** Newest first, as given. */
  seasons: SeasonRecordRow[];
};

/**
 * Model and Vegas calls for calibration: when Vegas lines are available, both series cover the exact same
 * Vegas-priced games so the plot and table compare apples to apples; otherwise the model covers all calls.
 */
function calibrationBands(
  calls: readonly Call[],
  vegas: Chances,
): { bands: Band[]; vegasBands: Band[] } {
  const vCalls = vegasCalls(calls, vegas);
  const mCalls = vCalls.length > 0 ? calls.filter((c) => c.id in vegas) : calls;
  return { bands: bands(mCalls), vegasBands: bands(vCalls) };
}

/** Score one or more seasons together: summary, calibration bands for model and Vegas, head-to-head and upsets. */
export function recordView(
  seasons: readonly SeasonInput[],
  upsetLimit = UPSET_LIMIT,
): RecordView {
  const calls = seasons.flatMap((s) => callsOf(s.id, s.model.results));
  const vegas: Record<string, number> = Object.assign(
    {},
    ...seasons.map((s) => s.vegas),
  );
  return {
    all: summary(calls),
    ...calibrationBands(calls, vegas),
    same: sameGames(calls, vegas),
    upsets: biggestUpsets(seasons, upsetLimit),
  };
}

/** Every season's calls scored together, by band, by season, beside Vegas, and with the biggest upsets. */
export function trackRecord(
  seasons: readonly SeasonInput[],
  upsetLimit = UPSET_LIMIT,
): TrackRecord {
  const per = seasons.map((s) => ({
    s,
    calls: callsOf(s.id, s.model.results),
  }));
  const calls = per.flatMap((x) => x.calls);
  const vegas: Record<string, number> = Object.assign(
    {},
    ...seasons.map((s) => s.vegas),
  );
  return {
    since: seasons[seasons.length - 1].label,
    all: summary(calls),
    ...calibrationBands(calls, vegas),
    seasons: per.map(({ s, calls }) => ({
      id: s.id,
      label: s.label,
      current: s.current,
      ...summary(calls),
      same: sameGames(calls, s.vegas),
    })),
    same: sameGames(calls, vegas),
    upsets: biggestUpsets(seasons, upsetLimit),
  };
}
