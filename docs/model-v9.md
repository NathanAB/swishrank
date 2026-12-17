# The rating model, version 9

Version 9 is the model the site runs since December 2026 (`SITE` in `src/lib/site.ts`, frozen in `src/lib/v9.ts`). It builds on version 8 (`docs/model-v8.md`) with three empirically validated upgrades from the full end-to-end V8 pipeline audit while keeping version 8's player-rating weights, team ridge framework, career-age curve, seed guard, and daily on-court refits intact:

- **Zero home-court intercept on neutral-site play-by-play stints (`src/lib/box-weights.ts`, `src/lib/on-court.ts`).** Neutral-site stints (NBA Cup Las Vegas games, international games, 2019-20 bubble) previously kept the `home = 1` intercept in `plusMinus()` and `onCourtWalk`, falsely crediting designated home teams for home-court advantage. Setting `homeWeight = neutral ? 0 : 1` removes that bias and regularizes the home intercept in `solveAgeCoefs()` (`1e-3`) with a rank guard so all-neutral seasons still solve cleanly.
- **Postseason-only rotation tightening (`phaseMinutes: true` in `src/lib/roster-lineups.ts`).** NBA playoff teams compress to 7–8 man rotations, raising starter minutes and cutting deep bench minutes. Version 9 fits a postseason-only minutes multiplier table from prior seasons' postseason games with an Empirical-Bayes phase-scaled injury prior (preserving injury-driven bench expansion on sparse high-absence playoff nights), leaving regular-season lineups bit-for-bit identical to version 8 (`0.00` misplaced-minute drift) while cutting playoff misplaced minutes by `-2.46` min/team-game and playoff log loss by `-0.00154 [-0.00318, -0.00006]` (`2020–26`).
- **Disjoint probit scale & split opening-night calibration (`scripts/v9-search.ts`, `src/lib/elo.ts`).** Version 8 fitted `SIGMA` over all games including `k < 5`, letting noisy early games inflate regular-season `SIGMA`, and applied a single `widen = 1.23` across both empty-lineup opening games (`both0`) and populated early games (`1..4`). Version 9 fits `SIGMA = 3.332` strictly on regular games (`k >= 5`), `widen0 = 0.62` strictly on true both-teams-at-0 opening games (`kH === 0 && kA === 0`, where neither team has a current-season rotation yet so raw rating gaps reflect preseason expectations and home court alone), and `widen = 1.31` on the remaining `< 5`-game matchups (including asymmetric `0-vs-1` games).

Version 9 is judged by `docs/adr/0002-versions-are-judged-on-past-seasons.md`: every tuned setting is chosen from the seasons before the one scored, with zero betting lines (`docs/adr/0001-no-betting-lines-in-the-model.md`) and zero tuning on expert lists.

## How the settings are chosen

`scripts/candidates/v9.ts` keeps version 8's `(a, onCourt)` rating-weight search (`chooseV8Ratings`), chooses roster `fill` with `phaseMinutes: true` via `fillChooserFor`, and fits `(SIGMA, widen0, widen)` via exact maximum likelihood on disjoint buckets (`fitV9ScalesFor` in `scripts/v9-search.ts`) over actual roster+phase lineups strictly from earlier seasons.

`V9` in `src/lib/v9.ts` holds the settings chosen from every finished season on file (2015-16 to 2025-26):

- **Box rating:** per-100 era-centered position+role weights (`posRidge = 200,000`, `useRole = true`, `halfLife = 240` days, `pseudoMinutes = 500`) plus single-pass career-age curve (`vetFrom = 9`, `ridge = 50,000`), counted at `a = 0.24`.
- **On-court rating:** ridge `3,000`, half-life `365` days, box prior `1.5`, refitted every game day, at `weight = 0.14` (zero home intercept on neutral-site stints).
- **Rookie fit rule:** `rookieNp = 320`, `rookieTeamSoft = 6`.
- **Preseason seed guard:** `seedDrop = { open: 3, window: 5, threshold: 0.6, shift: 0.7, soft: 2 }`.
- **Game pricing:** `SIGMA = 3.332`, opening-night widening `widen0 = 0.62` (both sides at 0 games), early widening `widen = 1.31` (remaining `< 5`-game matchups), roster lineups at `fill = -0.45` with `regularMissedMax = 10` and `phaseMinutes = true`.

`npm run backtest -- v9` checks `V9` against `scripts/candidates/v9.ts`'s all-seasons choice via its `frozen` export.

## Every idea tried

Every candidate tested during the version 8 audit and version 9 labs is recorded below (`docs/adr/0002-versions-are-judged-on-past-seasons.md`):

| Idea | Outcome | Why kept or rejected |
| --- | --- | --- |
| Disjoint `SIGMA` (`k >= 5`) + split opening-night `widen0` (`both0`) vs early `widen` (`H2a`) | **Kept** | Cuts `both0` (`n = 99`) log loss by `-0.0162` and Vegas MAE from `7.9pp → 5.5pp`, cuts `k = 1..4` (`n = 441`) log loss by `-0.00140 [-0.00250, -0.00031]`, and keeping asymmetric `0-vs-1` games in `widen` (not `widen0`) improves `asym01` Vegas MAE (`7.3pp → 7.1pp`). |
| Zero home-court intercept on neutral-site stints (`M4a`) | **Kept** | Removes false home-court credit on neutral-site stints in `plusMinus()` and `onCourtWalk`; preserves prefix/continue parity and recovers clean age coefficients on all-neutral seasons. |
| Postseason-only `phaseMinutes: true` with Empirical-Bayes injury prior (`M7b`) | **Kept** | Zero regular-season drift (`0.000` misplaced min, `0.00000` LL) while cutting postseason misplaced minutes by `-2.46 [-2.99, -1.79]` and postseason log loss by `-0.00154 [-0.00318, -0.00006]` (`2020–26`). |
| Full `createV9Searcher` re-selection of `(a, onCourt)` on roster lineups (`H1` / `V9-B`) | **Rejected** | Flipped on-court `halfLife` from `365 → 730` on a `0.00002` in-sample margin, dropping `2019–26` walk-forward gain to `-0.00029 [-0.00061, +0.00001]` (`5/7` seasons, tie) and losing `+0.00144` vs `halfLife = 365` on unseen `2026–27`. Kept as a tested helper in `scripts/v9-search.ts` for future grid changes. |
| Applying `phaseMinutes` to both regular season and postseason (`M7b-both`) or naive fallback to raw `minutes` | **Rejected** | Splitting regular-season games out of all-games `minutes` regressed regular-season misplaced minutes (`+0.030`) and log loss (`+0.000038`); naive raw fallback hurt postseason LL (`-0.00163 → -0.00139`) because regular-season `35%+` absence reflects tanking nights. |
| Separate playoff `plays` table (`M7a`) | **Rejected** | Too sparse in early playoff windows; added noise without improving postseason log loss. |
| Schedule-based early game count (`scheduledPlayed`) for `widen0` (`F2b` check) | **Rejected** | Empirical check on `2026–27` opening eve showed `playedPair(model.log, game)` already has zero cliff once Game 1 populates lineups (`87.9% → 87.6%`, `-0.3pp`), whereas `scheduledPlayed` worsened opening-eve log loss by `+0.0137` and Vegas MAE from `6.6pp → 9.9pp`. |
| Adaptive / smoothed `k` widening curves (`H2b`) | **Rejected** | Underperformed the simple disjoint `both0` / `k < 5` / `k >= 5` split out-of-sample. |
| Separate late-season / tanking / rest heuristics (`M3`, 17 causal variants) | **Rejected** | None cleared out-of-sample 95% CI on `2019–26`; pre-tip injury reports already capture most late-season rests. |
| Alternate `seedDrop` / `b2b` / neutral-home tweaks (`M2a`, `M2b`, `M4b`) | **Rejected** | No out-of-sample gain over version 8. |

## Expert sanity check

Post-hoc expert sanity check (`npm run expert-check`, never tuned on):

- **The Ringer Top 100 (9 snapshots, 2023–2026):** average Spearman on points a game over replacement `0.728` (`21` flags), unchanged from version 8.
- **All-NBA voting (10 seasons, 2016-17 to 2025-26):** average Spearman `0.641` (`13` flags), matching version 8 (`0.642`, `13` flags).

## Results

`npm run backtest -- v9` produced these tables on 17 December 2026 (435.0 s).

Bootstrap: 2000 resamples of whole weeks, seed 20261025. Seasons scored from 2019-20 on, each with every setting chosen from the seasons before it.

### Version 9 against version 8: log loss & lineup accuracy

| Season | Games | Version 8 LL | Version 9 LL | V9 minus V8 [95%] | Verdict | V8 misplaced min | V9 misplaced min | V8 value err | V9 value err |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2019-20 | 1143 | 0.6105 | 0.6103 | -0.0002 [-0.0007, +0.0000] | tie | 36.27 | 36.27 | 0.279 | 0.279 |
| 2020-21 | 1171 | 0.6270 | 0.6267 | -0.0003 [-0.0009, +0.0002] | tie | 38.22 | 38.00 | 0.292 | 0.285 |
| 2021-22 | 1323 | 0.6081 | 0.6078 | -0.0003 [-0.0009, +0.0000] | tie | 37.17 | 37.01 | 0.294 | 0.289 |
| 2022-23 | 1320 | 0.6306 | 0.6305 | -0.0002 [-0.0009, +0.0004] | tie | 35.99 | 35.77 | 0.288 | 0.281 |
| 2023-24 | 1319 | 0.5866 | 0.5859 | -0.0006 [-0.0017, +0.0001] | tie | 35.16 | 35.05 | 0.291 | 0.288 |
| 2024-25 | 1321 | 0.5902 | 0.5896 | -0.0007 [-0.0018, +0.0001] | tie | 35.49 | 35.33 | 0.302 | 0.296 |
| 2025-26 | 1322 | 0.5774 | 0.5773 | -0.0001 [-0.0008, +0.0005] | tie | 35.88 | 35.70 | 0.306 | 0.301 |
| Pooled | 8919 | 0.6038 | 0.6035 | **-0.0004 [-0.0006, -0.0001]** | **better** | 36.28 | **36.13** (`-0.15 [-0.22, -0.09]`) | 0.293 | **0.289** |

On unseen `2026–27` games played to date (`n = 396`), Version 9 improves log loss from `0.5931` to **`0.5917`** (`-0.00134`).

### Version 9 against version 4 & markets

Beside version 4 (`8,919` games, `2019–26`): Version 9 achieves `0.6035` vs Version 4 `0.6095`, and cuts misplaced minutes by `-1.38 [-1.78, -1.04]` (`37.51 → 36.13`).

Beside markets (reported, never used to choose or judge):

- **Vegas pooled (`8,919` games, `2019–26`):** market `0.6007` vs Version 9 **`0.6035`** (Version 8 `0.6038`, Version 4 `0.6095`).
- **Polymarket pooled (`2,640` games, `2024–26`):** market `0.5813` vs Version 9 **`0.5832`** (`2025–26`: `0.5772` vs market `0.5767`; Version 4 `0.5917`).

### Version 9: settings from every finished season

Chosen from 2015-16 to 2025-26, the settings the season after them would run with: per-100 era-centered pos+role box weights (ridge 200000, hl 240, pseudo 500, age vetFrom 9 ridge 50000), rookieNp 320, rookieTeamSoft 6, seedDrop (3/5/0.6/0.7/2), counted at 0.24; on-court rating with ridge 3000, half-life 365 days and box prior 1.5, refitted every game day, at weight 0.14; SIGMA 3.332, opening widening 0.62, early widening 1.31; roster lineups at fill -0.45 (regulars missed <= 10, phase minutes). They are the settings on file for the site.
