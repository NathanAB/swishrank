# The rating model, version 6

Version 6 is the model the site runs since December 2026 (`SITE` in `src/lib/site.ts`). It differs from version 5 (`docs/model-v5.md`) in one thing, and everything else is version 5's.

- **What a box rating counts.** Version 5's box rating weighs a player's box score with Hollinger's Game Score, whose weights were set by hand. Version 6 weighs it with weights fitted to plus-minus: how much each kind of play has gone with a player's team outscoring its opponents, in the seasons before the one rated (The box weights, below).

With the new box rating, the search for the other settings chooses a much stronger pull toward the box score than version 5's did (How the settings are chosen, below).

Version 6 is judged by `docs/adr/0002-versions-are-judged-on-past-seasons.md`: every setting is chosen from the seasons before the one scored, and log loss on real results decides. No betting number trains, tunes or chooses anything (`docs/adr/0001-no-betting-lines-in-the-model.md`).

## Why

Version 5's player ratings were good for pricing games and poor for ranking players. On 29 November 2026 it rated Neemias Queta 11th in the league, at 67, two places behind Stephen Curry: a box part of 12 and a plus-minus part of 55. Two things caused it.

- **Game Score barely sees defense.** It credits a block at 0.7 and a defensive rebound at 0.3 points, and nothing for what a center does without a box-score line. For such players the plus-minus rating carries nearly all of the value, and it is the noisiest part of the model.
- **The plus-minus rating splits credit between teammates loosely, and the game test barely sees the split.** Five players share every stint. Their total is well measured, and how it divides between players who share the floor is not. A game's chance needs the total, so rating one teammate too high and another too low by the same amount leaves the chance as it was.

A test that does see the split is how well each player's rating at the start of a season predicts that season's stints, where lineups mix differently than in the seasons rated (The stint test, below). On it, version 5's plus-minus rating was pulled too weakly toward the box rating, and Game Score was a weaker box rating than weights fitted to plus-minus.

## The box weights

`src/lib/box-weights.ts` fits them. It follows Box Plus/Minus (https://www.basketball-reference.com/about/bpm2.html) in its simplest form.

- **The target.** One plus-minus rating per player over the seasons fitted: a ridge regression of every stint's margin per 100 possessions on the ten players and the home side, each stint weighted by its possessions, every player pulled toward 0 with 3,000 possessions, and points as scored. The target never reads a box score.
- **The regression.** That rating on the player's per-36 rates of the 12 counts a box line holds (points, field goals made and attempted, free throws made and attempted, offensive and defensive rebounds, assists, steals, blocks, turnovers and fouls), with an intercept, each player weighted by his minutes. A player counts with 500 minutes or more over the seasons fitted.
- **No look-ahead.** A season's weights are fitted on the seasons before it. The record's first season, 2015-16, which is never scored, uses weights fitted on itself.
- **The box rating.** Built as version 5 builds Game Score's (`src/lib/players.ts` boxRatings): decayed totals over every earlier appearance, shrunk toward a replacement level with 400 minutes, less the minutes-weighted mean of every player seen so far. Its unit is points per 100 possessions, where one Game Score point is worth about 0.50.

The weights fitted for 2026-27, on 2015-16 to 2025-26, beside Game Score's in the same unit:

| Count | Fitted | Range, 2018-19 to 2026-27 | Game Score × 0.50 |
| --- | --- | --- | --- |
| Points | 1.59 | 1.59 to 1.77 | 0.50 |
| Field goals made | -1.36 | -1.87 to -1.33 | 0.20 |
| Field goals attempted | -0.89 | -0.93 to -0.78 | -0.35 |
| Free throws made | -0.11 | -0.41 to +0.08 | 0.20 |
| Free throws attempted | -0.62 | -0.78 to -0.61 | -0.20 |
| Offensive rebounds | 0.25 | 0.25 to 0.44 | 0.35 |
| Defensive rebounds | 0.37 | 0.22 to 0.38 | 0.15 |
| Assists | 0.72 | 0.56 to 0.73 | 0.35 |
| Steals | 2.00 | 1.81 to 2.01 | 0.50 |
| Blocks | 0.62 | 0.56 to 0.86 | 0.35 |
| Turnovers | -1.57 | -1.57 to -1.13 | -0.50 |
| Fouls | -0.04 | -0.19 to -0.03 | -0.20 |

Per play, a two made is worth +0.94 against Game Score's +0.84, a three made +2.53 against +1.34, a miss -0.89 against -0.35, a steal 2.00 against 0.50 and a turnover -1.57 against -0.50. The fitted weights favour efficient three-point shooting, steals and assists, and mark misses and turnovers down harder. Fitted on one or two seasons (2016-17 and 2017-18), the weights are smaller and noisier. From three seasons on they hold steady, free throws made aside.

Out of sample, a season's own plus-minus correlates with the fitted per-36 score at 0.54 to 0.66 across the 10 finished out-of-sample seasons (2016-17 to 2025-26), against 0.44 to 0.56 for Game Score (0.57 against 0.40 in 2026-27 so far), and the fitted score is ahead in all 11 seasons.

## How the settings are chosen

`scripts/candidates/v6.ts` chooses version 6's settings for a season from the seasons before it, as version 5's search does (`docs/model-v5.md`, How the settings are chosen), over:

- what a player's centre counts of his box rating, from 0.08 to 0.40 in steps of 0.04 (0.08 of a Game Score rating in versions 4 and 5);
- the plus-minus ridge, from 1,500, 3,000, 6,000 and 12,000 possessions;
- the half-life, from 365, 730 and 1,460 days;
- the box prior, from 1, 1.5, 2 and 3;
- the plus-minus weight, from 0 to 0.30 in steps of 0.02;
- SIGMA and the early widening, by maximum likelihood, for each combination.

The grid is version 5's, widened where the first search with these box weights (v5-bpm, Every idea tried below) chose its edge: a box prior of 1.5, its largest, in every season, and a ridge of 6,000, its largest, in five of seven. A box prior of 0.5, which it never chose, is left out.

`V6` in `src/lib/v6.ts` holds the settings chosen from every finished season on file, 2015-16 to 2025-26, which are the ones the site runs: the box rating counted at 0.24, ridge 3,000, half-life 365 days, box prior 2, plus-minus weight 0.14, SIGMA 3.198, early widening 1.21 and a fill of -0.45. As in version 5, the search refits the plus-minus rating after every 7th game day and the site after every game day. `npm run backtest:v5` fails when `V6` differs from what `scripts/candidates/v6.ts` chooses.

Season by season, the search chose a box prior of 2 or 3, a ridge of 3,000, 6,000 or 12,000, and a box count of 0.24 or 0.28. It chose its largest ridge, 12,000, in one of seven seasons (2021-22) and its largest box prior, 3, in one (2019-20). The choice from every finished season sits inside the grid on every setting.

A box prior of 2 in these units is about 1 in Game Score's, twice version 5's 0.5, and the box count of 0.24 is about 0.12 a Game Score point, half again version 5's 0.08. Both say the same thing as the stint test: version 5 leaned too little on the box score.

## Every idea tried

Three variants were scored on the same seasons for this version, so the best of them is somewhat flattered. The control's code is at commit 0a68a69. Each figure is a log loss difference on real results, 2019-20 to 2025-26 pooled, every setting chosen from the seasons before the one scored. Negative is better. The intervals are 95%, from the weekly block bootstrap.

| Variant | Against version 4 | Against version 5 |
| --- | --- | --- |
| v5-bpm: fitted box weights, version 5's grid with the box prior and box count widened | -0.0042 [-0.0060, -0.0024] | -0.0010 [-0.0018, -0.0003] |
| v5-gs-search, the control: v5-bpm's search with Game Score's box rating | -0.0036 | |
| Version 6: v5-bpm with the grid widened again | -0.0041 [-0.0058, -0.0023] | -0.0007 [-0.0016, +0.0002] |

Version 6's row was scored again on 1 December 2026, after the box scores of 504 games of 2015-16 to 2017-18 and 2020-21 that ESPN had left blank were rebuilt from the play-by-play (Results, below). On the earlier data it scored -0.0040 [-0.0058, -0.0023] against version 4 and -0.0009 [-0.0018, -0.0000] against version 5, a narrow win that the rebuilt box scores turn into a tie. Version 6's pooled log loss stayed at 0.6055, while version 5 moved from 0.6064 to 0.6062 because its 2019-20 search stepped from on-court weight 0.08 to 0.10 and gained 0.0020 in that season. The other rows were scored on the earlier data.

Version 5 itself scores -0.0031 against version 4. The control says about half of v5-bpm's gain comes from the stronger pull toward the box score that its search allowed, and the rest from the weights. Fitted weights against Game Score on the same search tie on games, at +0.0006 [-0.0001, +0.0013] in the fitted weights' favour, and the fitted weights win clearly on the stint test.

## The stint test

For each season from 2016-17 to 2026-27, every player's centre on the day before its first game, `a` times his box rating plus `weight` times his plus-minus part, predicts each of its stints' margins per 100 possessions as the home five's centres less the away five's, times one fitted scale, plus one fitted home term. The score is the weighted R² over every stint, each weighted by its possessions, times 1,000. Higher is better. `scripts/prototype-display-rating.ts` runs it.

| Player centre at a season's start | Score |
| --- | --- |
| Game Score's box rating alone | 4.338 |
| Fitted box rating alone | 4.816 |
| Version 5 | 5.444 |
| Version 5 with plus-minus ridge 3,000 | 5.513 |
| The control at its chosen settings (earlier data) | 5.395 |
| v5-bpm at its chosen settings (earlier data) | 5.582 |
| Version 6 | 5.694 |

On the complete box data, version 6 beats version 5 by +0.250 [+0.155, +0.348] (95% interval from a 2,000-resample weekly block bootstrap over 353 weeks), and is ahead in 10 of 11 seasons. Fitted box weights alone beat Game Score alone by +0.478 [+0.324, +0.635]. Each season's player ratings use only prior seasons' box scores and stints, but this table evaluates version 6's fixed settings (chosen on 2015-16 to 2025-26), so the settings themselves are unseen only in 2026-27. On the complete data, game log loss against version 5 is a tie (-0.0007 [-0.0016, +0.0002]) and lineup value error is higher (0.315 against 0.254); this player-rating gain is why the site switches to version 6 under `docs/adr/0002-versions-are-judged-on-past-seasons.md`. On the earlier data, v5-bpm beat the control in 10 of 11 seasons, and stints with a player whose team changed since the season before ranked version 5's ridges the same way.

## What a reader sees change

Player ratings move most. Game chances move little: over the seasons scored, version 6's log loss is within 0.001 of version 5's. On 29 November 2026, with the games through that day:

| # | Version 5 | Version 6 |
| --- | --- | --- |
| 1 | Wembanyama 152 (89 / 65) | Wembanyama 153 (156 / -2) |
| 2 | Jokic 123 (91 / 34) | Jokic 132 (180 / -47) |
| 3 | Antetokounmpo 111 (92 / 22) | Gilgeous-Alexander 102 (145 / -39) |
| 4 | Gilgeous-Alexander 108 (85 / 27) | Antetokounmpo 97 (115 / -16) |
| 5 | Doncic 92 (81 / 10) | Doncic 97 (149 / -53) |
| 6 | Leonard 84 (57 / 30) | Leonard 89 (109 / -18) |
| 7 | F. Wagner 80 (27 / 56) | Haliburton 81 (111 / -29) |
| 8 | Towns 75 (43 / 33) | Curry 81 (119 / -37) |
| 9 | Curry 72 (55 / 18) | Clingan 69 (34 / 33) |
| 10 | Holmgren 71 (32 / 39) | Towns 68 (71 / -2) |
| 11 | Queta 67 (12 / 55) | F. Wagner 67 (18 / 51) |
| 12 | Embiid 66 (60 / 3) | Irving 65 (49 / 9) |

Each cell is the rating, then its box part and plus-minus part. Neemias Queta goes from 11th to 19th, at 56, with a box part of 15 and a plus-minus part of 41. The stars' box parts grow and their plus-minus parts turn negative: it is now the part of a player's adjusted scoreline his box score doesn't explain, measured against a prior twice as strong. On each player's page (`src/lib/player-page.ts`), the breakdown rewrites that split against 1× the box rating (0.10 B + 0.14(x − B) instead of 0.24 B + 0.14(x − 2B)) so stars with positive plus-minus show positive on both bars, without changing any rating.

The Teams tab's history splits each day's change into the team's Result and its players. Version 6 shifts more between the two on a refit, so a handful of finished-season games show a Result up to 3 points against how the game went, where version 5's ran 2 at most (`src/lib/ledger.test.ts`).

A player page's game log shows each game's Game Score, which no rating reads any more; its column is labelled Game Score, not Box score, since version 6.

## What others do

Fitting box-score weights to plus-minus is how Box Plus/Minus is built (https://www.basketball-reference.com/about/bpm2.html), and pulling plus-minus toward a box-score prior is how the public all-in-one ratings such as EPM and LEBRON are built. Version 6 departs from Box Plus/Minus in three ways: no position or role terms, no team adjustment, and the 12 counts a box line holds as its only inputs.

## Limits

- **The fitted weights don't see what a center does without a box-score line either.** On 29 November 2026 Queta's box line is at the 81st percentile by Game Score and the 79th by the fitted weights. He moves down because version 6 leans harder on the box score, not because the weights rate him lower.
- **A linear fit can't weigh a play differently by role.** A block or a rebound counts the same for a center as for a guard.
- **The target is shrunk toward 0,** which flattens the fitted weights a little.
- **The ranges for the box prior and ridge came from scoring every season,** through v5-bpm's choices. That is the only way a later season reaches an earlier season's settings.

## Left for later

- Box Plus/Minus's position and role terms, and an offense and defense split.
- Counts per 100 team possessions in place of per 36 minutes.
- Fitting the weights inside the stint regression itself, and a target from the season after the box scores.

## Results

`npm run backtest:v5 -- v6` wrote these on 1 December 2026, in about an hour, after the box scores of 504 games ESPN had left blank were rebuilt from the play-by-play.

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

### Version 6: log loss on real results

Each season is scored with the candidate's settings chosen from the seasons before it; the pooled row takes every scored game. Version 4 is as the site ran it until the switch to version 5 (src/lib/inputs.ts modelInputs with no switches, src/lib/v4.ts V4) on the reports of Table 1, so its numbers differ from docs/model-v4.md's, which read the 5 PM reports. It keeps its own settings in every season, and its plan chose them with these seasons in view, so the comparison favours version 4.

| Season | Settings chosen from | Candidate's settings | Games | Version 4 log loss | Candidate log loss | Candidate minus version 4 [95%] | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2019-20 | 2015-16 to 2018-19 | box weights fitted to plus-minus, counted at 0.28; on-court rating with ridge 3000, half-life 365 days and box prior 3, refitted every game day, at weight 0.10; SIGMA 3.06, early widening 1.02; roster lineups at fill -0.3 | 1143 | 0.6142 | 0.6125 | -0.0017 [-0.0056, +0.0019] | tie |
| 2020-21 | 2015-16 to 2019-20 | box weights fitted to plus-minus, counted at 0.24; on-court rating with ridge 6000, half-life 730 days and box prior 2, refitted every game day, at weight 0.14; SIGMA 3.175, early widening 1; roster lineups at fill -0.3 | 1171 | 0.6290 | 0.6297 | +0.0007 [-0.0034, +0.0047] | tie |
| 2021-22 | 2015-16 to 2020-21 | box weights fitted to plus-minus, counted at 0.24; on-court rating with ridge 12000, half-life 730 days and box prior 2, refitted every game day, at weight 0.16; SIGMA 3.229, early widening 1.1; roster lineups at fill -0.15 | 1323 | 0.6170 | 0.6104 | -0.0066 [-0.0112, -0.0018] | better |
| 2022-23 | 2015-16 to 2021-22 | box weights fitted to plus-minus, counted at 0.28; on-court rating with ridge 6000, half-life 730 days and box prior 2, refitted every game day, at weight 0.16; SIGMA 3.355, early widening 1.18; roster lineups at fill -0.3 | 1320 | 0.6323 | 0.6294 | -0.0029 [-0.0082, +0.0024] | tie |
| 2023-24 | 2015-16 to 2022-23 | box weights fitted to plus-minus, counted at 0.28; on-court rating with ridge 6000, half-life 730 days and box prior 2, refitted every game day, at weight 0.16; SIGMA 3.385, early widening 1.21; roster lineups at fill -0.45 | 1319 | 0.5935 | 0.5872 | -0.0063 [-0.0113, -0.0007] | better |
| 2024-25 | 2015-16 to 2023-24 | box weights fitted to plus-minus, counted at 0.24; on-court rating with ridge 3000, half-life 365 days and box prior 2, refitted every game day, at weight 0.12; SIGMA 3.218, early widening 1.21; roster lineups at fill -0.45 | 1321 | 0.5988 | 0.5948 | -0.0040 [-0.0083, +0.0002] | tie |
| 2025-26 | 2015-16 to 2024-25 | box weights fitted to plus-minus, counted at 0.24; on-court rating with ridge 3000, half-life 365 days and box prior 2, refitted every game day, at weight 0.12; SIGMA 3.237, early widening 1.25; roster lineups at fill -0.45 | 1322 | 0.5849 | 0.5782 | -0.0067 [-0.0114, -0.0021] | better |
| Pooled |  |  | 8919 | 0.6096 | 0.6055 | -0.0041 [-0.0058, -0.0023] | better |

### Version 6 beside Vegas and Polymarket

On the games each market has a chance for. The markets are reported, never used to choose a setting or to judge.

| Season | Market | Games | Market log loss | Version 4 log loss | Candidate log loss |
| --- | --- | --- | --- | --- | --- |
| 2019-20 | Vegas | 1143 | 0.6107 | 0.6142 | 0.6125 |
| 2020-21 | Vegas | 1171 | 0.6189 | 0.6290 | 0.6297 |
| 2021-22 | Vegas | 1323 | 0.6067 | 0.6170 | 0.6104 |
| 2022-23 | Vegas | 1320 | 0.6264 | 0.6323 | 0.6294 |
| 2023-24 | Vegas | 1319 | 0.5833 | 0.5935 | 0.5872 |
| 2024-25 | Vegas | 1321 | 0.5858 | 0.5988 | 0.5948 |
| 2024-25 | Polymarket | 1319 | 0.5858 | 0.5987 | 0.5945 |
| 2025-26 | Vegas | 1322 | 0.5767 | 0.5849 | 0.5782 |
| 2025-26 | Polymarket | 1321 | 0.5767 | 0.5849 | 0.5781 |
| Pooled | Vegas | 8919 | 0.6007 | 0.6096 | 0.6055 |
| Pooled | Polymarket | 2640 | 0.5813 | 0.5918 | 0.5863 |

### Version 6: lineup minutes against the minutes played

Over the team-games with a box score, played minutes scaled to 240 a side. Minutes misplaced is half the summed gap between each player's predicted and played minutes: the minutes of a team-game the lineup put on the wrong players. Value error is the root mean square of the sum over players of (predicted - played) / 48 times the player's value, at each version's own values, in margin units.

| Season | Team-games | Version 4 minutes misplaced | Candidate minutes misplaced | Candidate minus version 4 [95%] | Version 4 value error | Candidate value error |
| --- | --- | --- | --- | --- | --- | --- |
| 2019-20 | 2286 | 36.27 | 36.27 | +0.00 [+0.00, +0.00] | 0.211 | 0.338 |
| 2020-21 | 2342 | 38.60 | 38.32 | -0.28 [-1.00, +0.46] | 0.238 | 0.335 |
| 2021-22 | 2646 | 38.05 | 37.22 | -0.84 [-1.99, +0.32] | 0.213 | 0.297 |
| 2022-23 | 2640 | 37.30 | 36.11 | -1.19 [-2.38, -0.17] | 0.224 | 0.319 |
| 2023-24 | 2638 | 36.07 | 35.19 | -0.88 [-1.65, -0.17] | 0.232 | 0.320 |
| 2024-25 | 2642 | 37.61 | 35.59 | -2.02 [-2.97, -1.06] | 0.240 | 0.300 |
| 2025-26 | 2636 | 38.65 | 35.97 | -2.68 [-3.69, -1.82] | 0.239 | 0.296 |
| Pooled | 17830 | 37.51 | 36.35 | -1.16 [-1.54, -0.82] | 0.229 | 0.315 |

### Version 6 against version 5 with roster-based lineups, refitted every game day: log loss on real results

Each season is scored with the candidate's settings chosen from the seasons before it; the pooled row takes every scored game. The baseline is version 5 with roster-based lineups, refitted every game day (scripts/candidates/v5-daily.ts), its settings chosen from the same seasons.

| Season | Settings chosen from | Candidate's settings | Games | Version 5 with roster-based lineups, refitted every game day log loss | Candidate log loss | Candidate minus version 5 with roster-based lineups, refitted every game day [95%] | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2019-20 | 2015-16 to 2018-19 | box weights fitted to plus-minus, counted at 0.28; on-court rating with ridge 3000, half-life 365 days and box prior 3, refitted every game day, at weight 0.10; SIGMA 3.06, early widening 1.02; roster lineups at fill -0.3 | 1143 | 0.6115 | 0.6125 | +0.0010 [-0.0014, +0.0034] | tie |
| 2020-21 | 2015-16 to 2019-20 | box weights fitted to plus-minus, counted at 0.24; on-court rating with ridge 6000, half-life 730 days and box prior 2, refitted every game day, at weight 0.14; SIGMA 3.175, early widening 1; roster lineups at fill -0.3 | 1171 | 0.6314 | 0.6297 | -0.0017 [-0.0039, +0.0004] | tie |
| 2021-22 | 2015-16 to 2020-21 | box weights fitted to plus-minus, counted at 0.24; on-court rating with ridge 12000, half-life 730 days and box prior 2, refitted every game day, at weight 0.16; SIGMA 3.229, early widening 1.1; roster lineups at fill -0.15 | 1323 | 0.6116 | 0.6104 | -0.0012 [-0.0036, +0.0012] | tie |
| 2022-23 | 2015-16 to 2021-22 | box weights fitted to plus-minus, counted at 0.28; on-court rating with ridge 6000, half-life 730 days and box prior 2, refitted every game day, at weight 0.16; SIGMA 3.355, early widening 1.18; roster lineups at fill -0.3 | 1320 | 0.6299 | 0.6294 | -0.0005 [-0.0034, +0.0021] | tie |
| 2023-24 | 2015-16 to 2022-23 | box weights fitted to plus-minus, counted at 0.28; on-court rating with ridge 6000, half-life 730 days and box prior 2, refitted every game day, at weight 0.16; SIGMA 3.385, early widening 1.21; roster lineups at fill -0.45 | 1319 | 0.5876 | 0.5872 | -0.0004 [-0.0026, +0.0019] | tie |
| 2024-25 | 2015-16 to 2023-24 | box weights fitted to plus-minus, counted at 0.24; on-court rating with ridge 3000, half-life 365 days and box prior 2, refitted every game day, at weight 0.12; SIGMA 3.218, early widening 1.21; roster lineups at fill -0.45 | 1321 | 0.5949 | 0.5948 | -0.0001 [-0.0023, +0.0024] | tie |
| 2025-26 | 2015-16 to 2024-25 | box weights fitted to plus-minus, counted at 0.24; on-court rating with ridge 3000, half-life 365 days and box prior 2, refitted every game day, at weight 0.12; SIGMA 3.237, early widening 1.25; roster lineups at fill -0.45 | 1322 | 0.5800 | 0.5782 | -0.0018 [-0.0034, -0.0001] | better |
| Pooled |  |  | 8919 | 0.6062 | 0.6055 | -0.0007 [-0.0016, +0.0002] | tie |

### Version 6 against version 5 with roster-based lineups, refitted every game day: lineup minutes against the minutes played

Over the team-games with a box score, played minutes scaled to 240 a side. Minutes misplaced is half the summed gap between each player's predicted and played minutes: the minutes of a team-game the lineup put on the wrong players. Value error is the root mean square of the sum over players of (predicted - played) / 48 times the player's value, at each version's own values, in margin units.

| Season | Team-games | Version 5 with roster-based lineups, refitted every game day minutes misplaced | Candidate minutes misplaced | Candidate minus version 5 with roster-based lineups, refitted every game day [95%] | Version 5 with roster-based lineups, refitted every game day value error | Candidate value error |
| --- | --- | --- | --- | --- | --- | --- |
| 2019-20 | 2286 | 36.27 | 36.27 | +0.00 [+0.00, +0.00] | 0.261 | 0.338 |
| 2020-21 | 2342 | 38.32 | 38.32 | +0.00 [+0.00, +0.00] | 0.284 | 0.335 |
| 2021-22 | 2646 | 37.22 | 37.22 | +0.00 [+0.00, +0.00] | 0.234 | 0.297 |
| 2022-23 | 2640 | 36.11 | 36.11 | +0.00 [+0.00, +0.00] | 0.243 | 0.319 |
| 2023-24 | 2638 | 35.19 | 35.19 | +0.00 [+0.00, +0.00] | 0.244 | 0.320 |
| 2024-25 | 2642 | 35.59 | 35.59 | +0.00 [+0.00, +0.00] | 0.258 | 0.300 |
| 2025-26 | 2636 | 35.97 | 35.97 | +0.00 [+0.00, +0.00] | 0.259 | 0.296 |
| Pooled | 17830 | 36.35 | 36.35 | +0.00 [+0.00, +0.00] | 0.254 | 0.315 |

### Version 6: settings from every finished season

Chosen from 2015-16 to 2025-26, the settings the season after them would run with: box weights fitted to plus-minus, counted at 0.24; on-court rating with ridge 3000, half-life 365 days and box prior 2, refitted every game day, at weight 0.14; SIGMA 3.198, early widening 1.21; roster lineups at fill -0.45.
