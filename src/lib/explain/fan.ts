// How it works, step 1 (components/viz/ExplainSeasonFan.astro): the season's lines drawn left to right in one sweep.

/**
 * The day a sweep across a season's plot of `days` daily points is drawing when its front is `p` of the way
 * across (0 to 1): the day whose games move the lines from the point before to the next. The first point is the
 * eve of opening night, every team at its seed, so the sweep names opening night first and lands on the last day.
 */
export const sweepDay = (p: number, days: number) => Math.min(days - 1, Math.max(1, Math.ceil(p * (days - 1))));
