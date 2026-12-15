# The rating model, version 7

Version 7 is the model the site runs since December 2026 (`SITE` in `src/lib/site.ts`, frozen in `src/lib/v7.ts`). It builds on version 6 (`docs/model-v6.md`) in five targeted ways, while keeping version 6's overall ridge framework, seed schedule, and play-by-play on-court rating intact.

- **Era-centered, pace-adjusted, position- and role-aware box weights.** Version 6 fitted one linear set of per-36 weights across all prior seasons pooled and anchored new players to a single pooled 20th-percentile cutoff, which drifted downward relative to modern scoring (leaving recent rookies anchored around the 8th percentile instead of the 20th). Version 7 (`src/lib/box-weights.ts` `v7BoxRatings`) works per 100 team possessions, centers each season against its own league average before pooling (and each live season against the prior finished season's mean, with zero look-ahead), anchors replacement level relative to each season's mean, and adds BPM 2.0-style continuous position and offensive-role interaction weights shrunk toward the shared weights by ridge `200,000`.
- **Fairer rookie ratings without losing team flexibility.** Version 3 lowered a rookie's prior pull (`rookieNp`) from `320` to `40` so rookie-heavy teams could move off preseason expectations quickly, but that pushed up to `±49` Elo of team-record noise onto individual rookies. Version 7 restores `rookieNp = 320` and softens the *team's* prior pull in proportion to its rookie minute share (`1 / (1 + 6 * rookieShare)`, `rookieTeamSoft = 6` in `src/lib/elo.ts`).
- **Missing-minutes fill across the full 10-game roster window.** Version 5 and 6's `roster-lineups.ts` dropped a regular from the missing-minutes backup penalty (`missing`) once he had missed two consecutive games (`regularMissedMax = 1`). Version 7 keeps regulars across the full 10-game window (`regularMissedMax = 10`).
- **Responsive shown rotations on injury returns.** The site's displayed team rotation (`src/lib/players.ts` `usualRotations`) replaces the flat 10-game average with an exponentially weighted moving average (`USUAL_DECAY = 0.85`) plus a `45%` step toward return-game minutes when a player returns after missing 3 or more consecutive boxed team games (`USUAL_RETURN_GAP = 3`, `USUAL_RETURN_STEP = 0.45`).
- **Preseason team-seed guard on major opening-roster talent loss (`seedDrop`).** When a team loses multiple key starters early in the season, `playerPart` drops cleanly while a fixed preseason `centre[team]` stays pegged to the healthy opening roster. `seedDrop` (`open = 3, window = 5, threshold = 0.6, shift = 0.7, soft = 2` in `src/lib/elo.ts`) compares each team's trailing 5-game pre-game lineup value against its opening 3-game box-score roster value (both evaluated at frozen preseason player ratings); above `0.6` margin units of drop (`excess`), it lowers `centre[team]` by `0.7 * excess` and divides the team prior weight by `1 + 2 * excess`, restoring both automatically when injured starters return.

Version 7 is judged by `docs/adr/0002-versions-are-judged-on-past-seasons.md`: every tuned setting is chosen from the seasons before the one scored, and log loss on real results plus direct out-of-sample tests (stint R² for player ratings, next-10-game margin and minutes RMSE for shown rotations) decide. No betting number or expert list trains, tunes, or chooses anything (`docs/adr/0001-no-betting-lines-in-the-model.md`).

## Why

Four concrete audits of version 6 pointed to structural limits:

1. **Multi-season era drift in `box-weights.ts`.** League true shooting rose from 54.0% in 2015-16 to 58.0% in 2025-26, lifting the league-average per-36 learned box score from `7.04` to `9.32`. Pooling all prior seasons left `bw.replacement` stuck at `6.215` (the 41st percentile in 2015-16, but the 8th percentile in 2024-26), systematically penalizing young low-minute players, while un-centered linear weights could not separate passing/rim-protecting bigs from high-usage guards.
2. **Rookie rating distortion from `rookieNp = 40`.** On bad teams, a high-minute rookie absorbed `-20` to `-49` Elo/48 of team losses (`v - centre`) simply because his prior was 8× looser than his veteran teammates'. Moving that flexibility to the team part (`rookieTeamSoft = 6`) cuts max rookie distortion by 75% (`49.4 → 12.3` Elo), improves fitted player stint R², and holds team game accuracy flat.
3. **Asymmetry between injury drops and returns.** Long absences (>21 days) immediately remove a player from the shown rating with a backup-gap penalty, whereas returning players crawled back at 10% weight per game under the flat 10-game window—often producing a `+1.8` Elo move on a star's return night—and short absences created a 6–10 game echo when an older played game fell off the window. Empirically across 11 finished seasons, players returning from 10+ missed games already have a game-1 minutes cap (`21.3` min vs `27.6` pre-injury) and average `21.2` min per team game over the next 10 games (`99.3%` of their game-1 minutes).
4. **Backup fill cliff after game 1.** Dropping an injured starter from `missing` in `roster-lineups.ts` on game 2 of an absence removed the backup-quality discount while fill-ins were still carrying his minutes.

## How the settings are chosen

`scripts/candidates/v7.ts` runs the same walk-forward search grid as version 6 (`SEARCH6` in `scripts/candidates/v6.ts`) over box weight `a`, on-court ridge, half-life, box prior, on-court weight, SIGMA, early widening, and roster fill, strictly from the seasons before each scored season.

`V7` in `src/lib/v7.ts` holds the settings chosen from every finished season on file (2015-16 to 2025-26), with every tuned parameter cleanly inside the search grid:

- **Box rating:** per-100 era-centered position+role weights (`posRidge = 200,000`, `useRole = true`, `halfLife = 240` days, `pseudoMinutes = 500`), counted at `a = 0.28`.
- **On-court rating:** ridge `3,000`, half-life `365` days, box prior `2`, refitted every game day, at `weight = 0.14`.
- **Rookie fit rule:** `rookieNp = 320`, `rookieTeamSoft = 6`.
- **Preseason seed guard:** `seedDrop = { open: 3, window: 5, threshold: 0.6, shift: 0.7, soft: 2 }`.
- **Game pricing:** `SIGMA = 3.357`, early widening `1.23`, roster lineups at `fill = -0.45` with `regularMissedMax = 10`.

`npm run backtest:v5` checks `V7` against `scripts/candidates/v7.ts`'s all-seasons choice via its `frozen` export.

## Every idea tried

Every candidate and ablation tested during version 7 development is recorded below, including ties and rejections (`docs/adr/0002-versions-are-judged-on-past-seasons.md`).

### Core model ablations

| Idea | Outcome | Why kept or rejected |
| --- | --- | --- |
| Era-centered per-100 box weights + continuous BPM 2.0 position & offensive-role interactions (`posRidge = 200,000`) | **Kept** | Box-only stint R² × 1000 rises `4.806 → 5.009` (`+0.203 [+0.110, +0.291]`); combined stint R² rises `5.681 → 5.835` (`+0.154 [+0.097, +0.215]`); lowers game log loss and lineup value error. |
| `rookieNp = 320` + team prior softening `rookieTeamSoft = 6` | **Kept** | Removing `rookieNp = 40` alone hurt game LL by `+0.0004`; pairing `rookieNp = 320` with `rookieTeamSoft = 6` recovered game LL (`+0.0000`), cut max rookie pull `49.4 → 12.3` Elo, and improved fitted player stint R² (`+0.030`) and Yr1→Yr2 rookie RAPM correlation (`+0.010`). |
| Roster lineups `regularMissedMax = 10` | **Kept** | Retains missing-minutes backup penalty across multi-game absences; improves game LL cleanly alongside V7 ratings. |
| Opening-roster talent-loss seed guard (`seedDrop`: `open=3, window=5, threshold=0.6, shift=0.7, soft=2`) | **Kept** | Out-of-sample walk-forward (`2019–26`, 8,919 games): `-0.0001 [-0.0005, +0.0003]` vs prior V7 (`2020–21` significantly better, zero seasons worse), pooled lineup value error `0.301 → 0.293`, and improved all five audited historical injury collapses (`19–20 GS`, `23–24 MEM`, `24–25 PHI/NO/DAL`) as well as `2026–27 OKC` (`0.7660 → 0.7175` vs Vegas `0.6911`). |
| Box reactivity retune (`halfLife = 240` days, `pseudoMinutes = 500` in `v7BoxRatings`) | **Kept** | Box-only stint R²×1000 (`2016–26`) rises `4.996 → 5.067` Pre (`+0.071 [+0.032, +0.112]`, `8/10`) and `5.645 → 5.731` Rolling (`+0.087 [+0.049, +0.125]`, `9/10`); combined daily Rolling stint R² rises `6.762 → 6.793` (`+0.031 [+0.003, +0.059]`, `7/10`). Full `SEARCH6` walk-forward (`2019–26`, 8,919 games): `0.6042` vs `0.6045` (`-0.0003 [-0.0006, -0.0000]`, ahead in `6/7` seasons, zero worse). Expert check improves on `16/19` lists (All-NBA `0.625 → 0.638`, Ringer `0.710 → 0.720`). |
| Reactivity ablations (`240d/400`, `270d/400`, `365d/500`, `180d`, shorter `onCourt.halfLife` `180–240d`, lower `onCourt.ridge` `1500–2000`, offseason-only decay, Kalman mean-preserving updates) | **Rejected** | `240/400`, `270/400`, and `365/500` each tied live V7 on walk-forward log loss (`-0.0000` to `-0.0001`); shortening `onCourt.halfLife` (`-0.016` to `-0.052`) or `onCourt.ridge` (`-0.061` to `-0.147`) hurt rolling stint R² from small-sample on-off noise; offseason-only decay and Kalman resets underperformed simple exponential decay toward replacement (`-0.024` to `-0.135`). |
| Unthresholded / pure team-prior softening (`D`) or zero-flooring `centre[team]` on injuries | **Rejected** | Unthresholded softening hurt `2016–23` (`+0.0011` to `+0.0034`) from early-margin noise; pure `D` softening left `centre` pegged on major contenders; zero-flooring failed for bad/mediocre rosters losing stars (`2019–20 GS`, `2024–25 NO`). |
| Net-seed subtraction (`centre = seed - k * openingPlayerPart`, `k = 0.5, 0.75, 1.0`, `seed.scale = 5..8`, shrunk ensembles `0.70–0.85`) | **Rejected** | Every variant with `k > 0` worsened game LL (`+0.0001` to `+0.0046`). `seed + playerPart` acts as a well-calibrated ensemble of preseason win totals and player ratings; opening-night title-odds inflation belongs in `project.ts` rather than `seedCentres`. |
| Partial 3-point luck stripping (`luckWeight = 0.75` in `on-court.ts`) | **Rejected** | Doubled stint R² bootstrap variance (`[-0.030, +0.139]` vs `[+0.049, +0.146]`) when combined with V7 box weights. Kept full `1.0`. |
| Playoff rotation tightening in `project.ts` (top-7/8, cap 40m by observed minutes) | **Rejected (deferred)** | Improved Champion LL on both tuning (`1.703 → 1.567`) and exploration (`1.540 → 1.461`), but worsened exploration round-by-round LL (`0.2192 → 0.2283`). |
| Legacy parameter re-audit under V6 (`seed`, `margin.q`, `players.np`, `b2b`, `idle`, `opponents`, within-season game decay, `RULE.recent = 5`, `EARLY.games = 5`) | **Unchanged** | Every legacy setting held up near its optimum; within-season game decay hurt LL by `+0.0001` to `+0.0007`. |
| Including unappeared season-debut players in `roster-lineups.ts` (`appeared.has(a)`) | **Rejected** | Negligible LL impact (`-0.0001`) and risks pricing unappeared players at `0` without expanding `boxRatings.athletes`. |
| 3PT shooting luck on team game margins in `fitSeason` (league-avg & team-prior, pre- and post-`counted`, `k = 0.25..1.00`, `c = 0.03..0.14`) | **Rejected** | Post-`counted` smooth adjustment tied at `-0.0001 [-0.0005, +0.0002]` (4/7 seasons); heavier stripping hurt (`+0.0023` to `+0.0052`). `on-court.ts` already strips player 3PT luck while team-level 3P% retains shot-quality signal. |
| Continuous margin curve (`sqrt(\|m\|+4)-2`) and capped linear (`cap 20`) ± 3PT luck | **Rejected** | Continuous hurt `+0.0032 [+0.0017, +0.0047]` (0/7 seasons); capped linear hurt `+0.0004` to `+0.0034`. `power 0.5`'s win bonus is real signal. |
| FT luck, possession-normalized margins (`100/poss`), OT margin reduction (`0` / `0.5×`), 3-in-4 fatigue, extra rest (`2+ days`), `b2b` retune (`0.30..0.50`), `rookieTeamSoft = 3` | **Rejected** | Every variant tied or worsened game LL across 8,919 games (`-0.0001` to `+0.0006`). |
| Early-season projection shrink (`15–25%`) & retuned `DRIFT` (`60/40/0.75`) in `project.ts` | **Deferred** | Mild shrink/drift slightly improved early Wins RPS and Playoffs LL, but worsened Champion LL on both tuning (`1.63 → 1.65–1.75`) and holdout (`1.62 → 1.65–1.79`), because 7 of 10 non-bubble champions were #1 or #2 opening-night favorites. |
| 11-season playoff backtest (919 games, 165 series): superstar bonus, playoff home-court multiplier (`1.2–1.6×`), gap scale (`0.8–1.3×`), `playerPart`/`teamPart` reweight, hard Top-8/9 tightening | **Rejected** | All failed out-of-sample on `2023–26` holdout. |
| Healthy per-appearance playoff minutes (stripping Games 79–82 & load-management rest zeros before Round 1) | **Left for later (April)** | Statistically significant on 165 series (`-0.0361 [-0.0618, -0.0095]`, ahead in 10 of 11 postseasons; game LL `-0.0147 [-0.0215, -0.0085]`). In-season `returnsOutlook` already covers injury-listed absences; worth adding before April rest days begin. |

### Shown-rotation trials (51,051 team-days, 11 finished seasons 2015-16 to 2025-26)

Twenty shown-rotation rules were benchmarked under V6 against the flat 10-game baseline on next-10-game counted-margin error (with weekly block bootstrap), direct next-10-game minutes RMSE, long-absence return accuracy, and wrong-way day moves:

| Shown rotation rule | Next-10g margin RMS | dMSE vs flat-10 [95%] | Next-10g min RMSE | Long-return RMS | Star return bump | Outcome |
| --- | --- | --- | --- | --- | --- | --- |
| Flat 10-game window (V2–V6 baseline) | 1.2326 | 0 | 30.71 | 1.2803 | +1.8 Elo | Replaced |
| **EWMA `0.85` + 45% return step (≥3 missed)** | **1.2291** | **`-0.00865 [-0.0131, -0.0041]`** | **27.99** | **1.2725** | **+9.9 Elo** | **Kept** (wins in both 2015–21 and 2021–26) |
| Pure EWMA `0.85` | 1.2291 | `-0.00852 [-0.0121, -0.0049]` | — | — | — | Close runner-up, slower on long returns |
| Pure EWMA `0.80` | 1.2284 | `-0.01048 [-0.0146, -0.0061]` | — | — | — | More wrong-way moves (`488/yr` vs `439/yr`) |
| Games-missed curve (`src/lib/rotation.ts`) | 1.2302 | `-0.0058 [-0.0123, +0.0006]` | — | — | — | Rejected: CI crosses 0, `635/yr` wrong-way moves (worst `74`) |

## The stint test

Matching `docs/model-v6.md`, each season from 2016-17 to 2026-27 is scored by predicting every stint's margin per 100 possessions from each player's pre-season centre (`a` times his box rating plus `weight` times his on-court residual), weighted by possessions, as R² × 1,000. 95% intervals come from a 2,000-resample weekly block bootstrap (344 weeks). Higher is better.

| Player centre at a season's start | Version 6 | Version 7 | V7 minus V6 [95%] |
| --- | --- | --- | --- |
| Box rating alone | 4.806 | 5.009 | +0.203 [+0.110, +0.291] |
| Combined (box + on-court) | 5.681 | 5.835 | +0.154 [+0.097, +0.215] |

Season by season (combined):

| Season | Version 6 | Version 7 | V7 minus V6 |
| --- | --- | --- | --- |
| 2016-17 | 6.338 | 6.473 | +0.135 |
| 2017-18 | 4.752 | 4.753 | +0.001 |
| 2018-19 | 6.828 | 6.874 | +0.046 |
| 2019-20 | 4.458 | 4.487 | +0.028 |
| 2020-21 | 6.065 | 6.257 | +0.192 |
| 2021-22 | 4.798 | 5.046 | +0.248 |
| 2022-23 | 5.226 | 5.425 | +0.199 |
| 2023-24 | 5.877 | 6.336 | +0.458 |
| 2024-25 | 6.078 | 6.030 | -0.048 |
| 2025-26 | 6.530 | 6.745 | +0.214 |
| 2026-27 | 6.254 | 6.604 | +0.350 |

Version 7 is ahead of version 6 in **10 of 11 seasons**.

## Expert sanity check

Never used to tune or choose settings (`scripts/expert-check.ts`):

- **The Ringer Top 100 (9 snapshots, 2023–2026):** average Spearman correlation on site ranking (points a game over replacement) rose from `0.684` to `0.710` (ahead in all 9 of 9 snapshots), cutting flagged disagreements from `34` to `22` (per-48 rate: `0.606 → 0.639`).
- **All-NBA voting (10 seasons, 2016-17 to 2025-26):** average Spearman rose from `0.613` to `0.626`, cutting flags from `16` to `13` (per-48 rate: `0.588 → 0.602`, flags `30 → 25`).

## Results

`npm run backtest:v5 -- v7` produced these tables on 4 December 2026 (6196.1 s).

Bootstrap: 2000 resamples of whole weeks, seed 20261025. Seasons scored from 2019-20 on, each with every setting chosen from the seasons before it. Candidates scored: 1, version 4's check against itself included.

### Table 1. The injury reports both versions read

Both versions read scripts/nba-reports-at-tip/, built to hold each game's last NBA report published at least 30 minutes before its tip-off. A side without one takes version 3's lineup in version 4, and is priced at the uncovered rates under roster-based lineups. The last three columns measure the rule on the files: the minutes from the time each report says it was published to its game's tip-off, and how many games read a report from under 30 minutes before it.

| Season | Final games | Both sides | One side | Neither | Median minutes before tip-off | Shortest | Under 30 minutes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2019-20 | 1143 | 1088 | 53 | 2 | 120 | 30 | 0 |
| 2020-21 | 1171 | 1109 | 60 | 2 | 120 | 30 | 0 |
| 2021-22 | 1323 | 1300 | 23 | 0 | 30 | 30 | 0 |
| 2022-23 | 1320 | 1274 | 44 | 2 | 30 | 30 | 0 |
| 2023-24 | 1319 | 1265 | 53 | 1 | 30 | 30 | 0 |
| 2024-25 | 1321 | 1280 | 40 | 1 | 30 | 30 | 0 |
| 2025-26 | 1322 | 1278 | 42 | 2 | 60 | 30 | 0 |

### Version 7: log loss on real results

Each season is scored with the candidate's settings chosen from the seasons before it; the pooled row takes every scored game. Version 4 is as the site ran it until the switch to version 5 (src/lib/inputs.ts modelInputs with no switches, src/lib/v4.ts V4) on the reports of Table 1, so its numbers differ from docs/model-v4.md's, which read the 5 PM reports. It keeps its own settings in every season, and its plan chose them with these seasons in view, so the comparison favours version 4.

| Season | Settings chosen from | Candidate's settings | Games | Version 4 log loss | Candidate log loss | Candidate minus version 4 [95%] | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2019-20 | 2015-16 to 2018-19 | per-100 era-centered pos+role box weights (ridge 200000), rookieNp 320, rookieTeamSoft 6, counted at 0.24; on-court rating with ridge 3000, half-life 365 days and box prior 3, refitted every game day, at weight 0.08; SIGMA 3.021, early widening 1; roster lineups at fill -0.3 (regulars missed <= 10) | 1143 | 0.6142 | 0.6125 | -0.0017 [-0.0055, +0.0023] | tie |
| 2020-21 | 2015-16 to 2019-20 | per-100 era-centered pos+role box weights (ridge 200000), rookieNp 320, rookieTeamSoft 6, counted at 0.20; on-court rating with ridge 6000, half-life 730 days and box prior 1.5, refitted every game day, at weight 0.14; SIGMA 3.206, early widening 0.99; roster lineups at fill -0.3 (regulars missed <= 10) | 1171 | 0.6290 | 0.6278 | -0.0013 [-0.0059, +0.0034] | tie |
| 2021-22 | 2015-16 to 2020-21 | per-100 era-centered pos+role box weights (ridge 200000), rookieNp 320, rookieTeamSoft 6, counted at 0.24; on-court rating with ridge 12000, half-life 730 days and box prior 2, refitted every game day, at weight 0.16; SIGMA 3.262, early widening 1.09; roster lineups at fill -0.45 (regulars missed <= 10) | 1323 | 0.6170 | 0.6090 | -0.0080 [-0.0129, -0.0025] | better |
| 2022-23 | 2015-16 to 2021-22 | per-100 era-centered pos+role box weights (ridge 200000), rookieNp 320, rookieTeamSoft 6, counted at 0.28; on-court rating with ridge 6000, half-life 730 days and box prior 2, refitted every game day, at weight 0.14; SIGMA 3.405, early widening 1.19; roster lineups at fill -0.45 (regulars missed <= 10) | 1320 | 0.6323 | 0.6307 | -0.0015 [-0.0074, +0.0043] | tie |
| 2023-24 | 2015-16 to 2022-23 | per-100 era-centered pos+role box weights (ridge 200000), rookieNp 320, rookieTeamSoft 6, counted at 0.28; on-court rating with ridge 6000, half-life 730 days and box prior 2, refitted every game day, at weight 0.16; SIGMA 3.417, early widening 1.21; roster lineups at fill -0.45 (regulars missed <= 10) | 1319 | 0.5935 | 0.5873 | -0.0062 [-0.0116, -0.0005] | better |
| 2024-25 | 2015-16 to 2023-24 | per-100 era-centered pos+role box weights (ridge 200000), rookieNp 320, rookieTeamSoft 6, counted at 0.24; on-court rating with ridge 3000, half-life 365 days and box prior 1.5, refitted every game day, at weight 0.14; SIGMA 3.404, early widening 1.25; roster lineups at fill -0.45 (regulars missed <= 10) | 1321 | 0.5988 | 0.5912 | -0.0076 [-0.0131, -0.0018] | better |
| 2025-26 | 2015-16 to 2024-25 | per-100 era-centered pos+role box weights (ridge 200000), rookieNp 320, rookieTeamSoft 6, counted at 0.24; on-court rating with ridge 3000, half-life 365 days and box prior 2, refitted every game day, at weight 0.12; SIGMA 3.27, early widening 1.25; roster lineups at fill -0.45 (regulars missed <= 10) | 1322 | 0.5849 | 0.5776 | -0.0073 [-0.0125, -0.0013] | better |
| Pooled |  |  | 8919 | 0.6096 | 0.6047 | -0.0049 [-0.0069, -0.0028] | better |

### Version 7 beside Vegas and Polymarket

On the games each market has a chance for. The markets are reported, never used to choose a setting or to judge.

| Season | Market | Games | Market log loss | Version 4 log loss | Candidate log loss |
| --- | --- | --- | --- | --- | --- |
| 2019-20 | Vegas | 1143 | 0.6107 | 0.6142 | 0.6125 |
| 2020-21 | Vegas | 1171 | 0.6189 | 0.6290 | 0.6278 |
| 2021-22 | Vegas | 1323 | 0.6067 | 0.6170 | 0.6090 |
| 2022-23 | Vegas | 1320 | 0.6264 | 0.6323 | 0.6307 |
| 2023-24 | Vegas | 1319 | 0.5833 | 0.5935 | 0.5873 |
| 2024-25 | Vegas | 1321 | 0.5858 | 0.5988 | 0.5912 |
| 2024-25 | Polymarket | 1319 | 0.5858 | 0.5987 | 0.5909 |
| 2025-26 | Vegas | 1322 | 0.5767 | 0.5849 | 0.5776 |
| 2025-26 | Polymarket | 1321 | 0.5767 | 0.5849 | 0.5776 |
| Pooled | Vegas | 8919 | 0.6007 | 0.6096 | 0.6047 |
| Pooled | Polymarket | 2640 | 0.5813 | 0.5918 | 0.5842 |

### Version 7 against version 6: log loss on real results

Each season is scored with the candidate's settings chosen from the seasons before it; the pooled row takes every scored game. The baseline is version 6 (scripts/candidates/v6.ts), its settings chosen from the same seasons.

| Season | Settings chosen from | Candidate's settings | Games | Version 6 log loss | Candidate log loss | Candidate minus version 6 [95%] | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2019-20 | 2015-16 to 2018-19 | per-100 era-centered pos+role box weights (ridge 200000), rookieNp 320, rookieTeamSoft 6, counted at 0.24; on-court rating with ridge 3000, half-life 365 days and box prior 3, refitted every game day, at weight 0.08; SIGMA 3.021, early widening 1; roster lineups at fill -0.3 (regulars missed <= 10) | 1143 | 0.6125 | 0.6125 | +0.0001 [-0.0016, +0.0018] | tie |
| 2020-21 | 2015-16 to 2019-20 | per-100 era-centered pos+role box weights (ridge 200000), rookieNp 320, rookieTeamSoft 6, counted at 0.20; on-court rating with ridge 6000, half-life 730 days and box prior 1.5, refitted every game day, at weight 0.14; SIGMA 3.206, early widening 0.99; roster lineups at fill -0.3 (regulars missed <= 10) | 1171 | 0.6297 | 0.6278 | -0.0019 [-0.0042, +0.0005] | tie |
| 2021-22 | 2015-16 to 2020-21 | per-100 era-centered pos+role box weights (ridge 200000), rookieNp 320, rookieTeamSoft 6, counted at 0.24; on-court rating with ridge 12000, half-life 730 days and box prior 2, refitted every game day, at weight 0.16; SIGMA 3.262, early widening 1.09; roster lineups at fill -0.45 (regulars missed <= 10) | 1323 | 0.6104 | 0.6090 | -0.0014 [-0.0042, +0.0014] | tie |
| 2022-23 | 2015-16 to 2021-22 | per-100 era-centered pos+role box weights (ridge 200000), rookieNp 320, rookieTeamSoft 6, counted at 0.28; on-court rating with ridge 6000, half-life 730 days and box prior 2, refitted every game day, at weight 0.14; SIGMA 3.405, early widening 1.19; roster lineups at fill -0.45 (regulars missed <= 10) | 1320 | 0.6294 | 0.6307 | +0.0013 [-0.0009, +0.0034] | tie |
| 2023-24 | 2015-16 to 2022-23 | per-100 era-centered pos+role box weights (ridge 200000), rookieNp 320, rookieTeamSoft 6, counted at 0.28; on-court rating with ridge 6000, half-life 730 days and box prior 2, refitted every game day, at weight 0.16; SIGMA 3.417, early widening 1.21; roster lineups at fill -0.45 (regulars missed <= 10) | 1319 | 0.5872 | 0.5873 | +0.0001 [-0.0023, +0.0025] | tie |
| 2024-25 | 2015-16 to 2023-24 | per-100 era-centered pos+role box weights (ridge 200000), rookieNp 320, rookieTeamSoft 6, counted at 0.24; on-court rating with ridge 3000, half-life 365 days and box prior 1.5, refitted every game day, at weight 0.14; SIGMA 3.404, early widening 1.25; roster lineups at fill -0.45 (regulars missed <= 10) | 1321 | 0.5948 | 0.5912 | -0.0035 [-0.0061, -0.0008] | better |
| 2025-26 | 2015-16 to 2024-25 | per-100 era-centered pos+role box weights (ridge 200000), rookieNp 320, rookieTeamSoft 6, counted at 0.24; on-court rating with ridge 3000, half-life 365 days and box prior 2, refitted every game day, at weight 0.12; SIGMA 3.27, early widening 1.25; roster lineups at fill -0.45 (regulars missed <= 10) | 1322 | 0.5782 | 0.5776 | -0.0005 [-0.0038, +0.0027] | tie |
| Pooled |  |  | 8919 | 0.6055 | 0.6047 | -0.0008 [-0.0018, +0.0002] | tie |

### Version 7 against version 6: lineup minutes against the minutes played

Over the team-games with a box score, played minutes scaled to 240 a side. Minutes misplaced is half the summed gap between each player's predicted and played minutes: the minutes of a team-game the lineup put on the wrong players. Value error is the root mean square of the sum over players of (predicted - played) / 48 times the player's value, at each version's own values, in margin units.

| Season | Team-games | Version 6 minutes misplaced | Candidate minutes misplaced | Candidate minus version 6 [95%] | Version 6 value error | Candidate value error |
| --- | --- | --- | --- | --- | --- | --- |
| 2019-20 | 2286 | 36.27 | 36.27 | +0.00 [+0.00, +0.00] | 0.338 | 0.279 |
| 2020-21 | 2342 | 38.32 | 38.32 | +0.00 [+0.00, +0.00] | 0.335 | 0.307 |
| 2021-22 | 2646 | 37.22 | 37.22 | +0.00 [+0.00, +0.00] | 0.297 | 0.280 |
| 2022-23 | 2640 | 36.11 | 36.11 | +0.00 [+0.00, +0.00] | 0.319 | 0.318 |
| 2023-24 | 2638 | 35.19 | 35.19 | +0.00 [+0.00, +0.00] | 0.320 | 0.307 |
| 2024-25 | 2642 | 35.59 | 35.59 | +0.00 [+0.00, +0.00] | 0.300 | 0.325 |
| 2025-26 | 2636 | 35.97 | 35.97 | +0.00 [+0.00, +0.00] | 0.296 | 0.286 |
| Pooled | 17830 | 36.35 | 36.35 | +0.00 [+0.00, +0.00] | 0.315 | 0.301 |

### Version 7 + `seedDrop` follow-up (`15 December 2026`)

`npm run backtest -- v7-seed` (3560.8 s, same 2000-resample weekly block bootstrap and `2019-20` to `2025-26` walk-forward window) scored `seedDrop (3/5/0.6/0.7/2)` against both version 4 and prior version 7:

- **Against version 4 (8,919 games pooled):** `0.6045` vs `0.6096` (`-0.0050 [-0.0070, -0.0029]`, better in `2021-22`, `2023-24`, `2024-25`, `2025-26`, and pooled; Vegas pooled `0.6007`; Polymarket `2024-26` pooled `0.5842` vs `0.5918`, Polymarket `0.5813`).
- **Against prior version 7 (8,919 games pooled):** `0.6045` vs `0.6047` (`-0.0001 [-0.0005, +0.0003]`, tie; `2020-21` `-0.0008 [-0.0015, -0.0000]` better, zero seasons worse; pooled lineup value error `0.293` vs `0.301` across `17,830` team-games).
- **Settings chosen from every finished season (`2015-16` to `2025-26`):** per-100 era-centered pos+role box weights (`ridge 200000`), `rookieNp 320`, `rookieTeamSoft 6`, `seedDrop (3/5/0.6/0.7/2)`, counted at `0.24`; on-court rating with `ridge 3000`, `half-life 365` days and `box prior 2`, refitted every game day, at `weight 0.12`; `SIGMA 3.26`, `early widening 1.22`; roster lineups at `fill -0.45` (`regularMissedMax <= 10`).

### Version 7 + box reactivity follow-up (`15 December 2026`)

An audit of early-season player reactivity across `10` finished seasons (`2016-17` to `2025-26`, `390,683` stints) showed V7's legacy `365`-day box half-life (carried over from Version 2's Game Score grid) credited only `24.4%` of a player's first-60-day surge against `33.5%` empirical persistence (`35.5%` vs `42.5%` for sophomores), while `onCourt` (`365d / 3,000`) was already at its optimum. Pairing `halfLife = 240` days with `pseudoMinutes = 500` in `v7BoxRatings` speeds up established-player updates while holding low-minute variance in check.

Full `SEARCH6` walk-forward backtest (`2019-20` to `2025-26`, `8,919` games, same 2000-resample weekly block bootstrap):

- **Against version 4 (`8,919` games pooled):** `0.6042` vs `0.6096` (`-0.0054 [-0.0074, -0.0032]`; Vegas pooled `0.6007`; Polymarket `2024-26` pooled `0.5839` vs `0.5918`, Polymarket `0.5813`).
- **Against prior V7 + `seedDrop` (`8,919` games pooled):** `0.6042` vs `0.6045` (`-0.0003 [-0.0006, -0.0000]`, better; ahead in `6` of `7` seasons—`2019-20`, `2020-21` sig., `2021-22`, `2022-23`, `2024-25`, `2025-26`—zero seasons worse; ablations `365/500`, `240/400`, and `270/400` tied at `0.6044–0.6045`).
- **Stint prediction (`2016-17` to `2025-26`):** box-only R²×1000 rises `4.996 → 5.067` Pre (`+0.071 [+0.032, +0.112]`, `8/10`) and `5.645 → 5.731` Rolling (`+0.087 [+0.049, +0.125]`, `9/10`); combined daily Rolling R²×1000 rises `6.762 → 6.793` (`+0.031 [+0.003, +0.059]`, `7/10`), Pre flat (`5.805` vs `5.815`, `-0.010 [-0.040, +0.024]`).
- **Expert sanity check (`scripts/expert-check.ts`, never tuned on):** beats prior V7 on `16` of `19` lists—All-NBA average Spearman rises `0.625 → 0.638` (`8/10`, flags `13 → 12`; per-48 rate `0.599 → 0.620`), The Ringer Top 100 rises `0.710 → 0.720` (`8/9`, `22` flags; per-48 rate `0.639 → 0.648`).

### Version 7: settings from every finished season

Chosen from 2015-16 to 2025-26, the settings the season after them would run with: per-100 era-centered pos+role box weights (ridge 200000, hl 240, pseudo 500), rookieNp 320, rookieTeamSoft 6, seedDrop (3/5/0.6/0.7/2), counted at 0.28; on-court rating with ridge 3000, half-life 365 days and box prior 2, refitted every game day, at weight 0.14; SIGMA 3.357, early widening 1.23; roster lineups at fill -0.45 (regulars missed <= 10).
