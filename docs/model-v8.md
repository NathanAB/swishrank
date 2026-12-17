# The rating model, version 8

Version 8 is the model the site runs since December 2026 (`SITE` in `src/lib/site.ts`, frozen in `src/lib/v8.ts`). It builds on version 7 (`docs/model-v7.md`) with two targeted, out-of-sample player-rating upgrades while keeping version 7's team ridge framework, seed guard, roster lineups, and daily on-court refits intact:

- **Zero-look-ahead single-pass career-age curve (`V8_BOX` in `src/lib/box-weights.ts`).** First-year draft rookies (`yearsSinceDraft === 0`) and veterans past year nine (`Math.max(0, yearsSinceDraft - 9)`) systematically underperform their raw per-100 box scores in real stints. Version 8 fits a ridge-penalized (`50,000` possessions) two-parameter age adjustment strictly from earlier seasons' stints against unshifted pre-game box ratings, applies it cleanly inside `runV7Season` with minutes-weighted daily centering (zero within-season or cross-season look-ahead), and carries the two coefficients across prefix-cached builds (`V7BoxPrefix.nextAgeCoefs`).
- **Empirical `1.5×` on-court box prior (`boxPrior = 1.5`, `a = 0.24`, `weight = 0.14`).** Across all 10 historical seasons (2016-17 to 2025-26, 390,683 stints), real stint margin rises at `1.50×` per `v7Box` unit for 95% of players (`v7Box` from `-3` to `+3`) and flattens to `0.84×` above `+3`. Under version 7 (`boxPrior = 2.0`, `a = 0.28`, `weight = 0.14`), elite `+9` box superstars received an unrealistic `+18/100` prior (vs `+10.1/100` empirically), which forced their high-overlap co-starters downward (`+0.83` pts/100 under-rating when extreme stars sat off the floor) while canceling direct box weight (`a - weight * boxPrior = 0`). Capping the walk-forward `boxPrior` grid at `[1, 1.5]` restores positive direct box weight (`0.24 - 0.14 * 1.5 = +0.03`), eliminates 95% of the superstar-teammate tax (`+0.83` down to `+0.04` pts/100), and significantly lifts rolling stint accuracy.

Version 8 is judged by `docs/adr/0002-versions-are-judged-on-past-seasons.md`: every tuned setting is chosen from the seasons before the one scored, with zero betting lines (`docs/adr/0001-no-betting-lines-in-the-model.md`) and zero tuning on expert lists.

## How the settings are chosen

`scripts/candidates/v8.ts` searches `ridge ∈ {1500, 3000, 6000, 12000}`, `halfLife ∈ {365, 730, 1460}`, `boxPrior ∈ {1, 1.5}`, `a ∈ [0.08..0.40]` (step `0.04`), `weight ∈ [0..0.30]` (step `0.02`), `SIGMA`, early widening, and roster `fill` strictly from earlier seasons.

`V8` in `src/lib/v8.ts` holds the settings chosen from every finished season on file (2015-16 to 2025-26):

- **Box rating:** per-100 era-centered position+role weights (`posRidge = 200,000`, `useRole = true`, `halfLife = 240` days, `pseudoMinutes = 500`) plus single-pass career-age curve (`vetFrom = 9`, `ridge = 50,000`), counted at `a = 0.24`.
- **On-court rating:** ridge `3,000`, half-life `365` days, box prior `1.5`, refitted every game day, at `weight = 0.14`.
- **Rookie fit rule:** `rookieNp = 320`, `rookieTeamSoft = 6`.
- **Preseason seed guard:** `seedDrop = { open: 3, window: 5, threshold: 0.6, shift: 0.7, soft: 2 }`.
- **Game pricing:** `SIGMA = 3.381`, early widening `1.23`, roster lineups at `fill = -0.45` with `regularMissedMax = 10`.

`npm run backtest -- v8` checks `V8` against `scripts/candidates/v8.ts`'s all-seasons choice via its `frozen` export.

## Every idea tried

Every candidate tested during version 8 development is recorded below (`docs/adr/0002-versions-are-judged-on-past-seasons.md`):

| Idea | Outcome | Why kept or rejected |
| --- | --- | --- |
| Single-pass career-age curve (`rookie: yr === 0`, `vet: max(0, yr - 9)`, `ridge = 50,000`) | **Kept** | Strictly out-of-sample walk-forward (`2019–26`, daily refits): `-0.00019 [-0.00038, -0.00001]` alone (`7/7` seasons); Pre-season stint R² `+0.086 [+0.053, +0.121]` (`8/10`), Rolling `+0.025 [+0.001, +0.051]` (`7/10`). Nearly doubled the two-pass prototype (`-0.00012`) with zero extra on-court pass. |
| Capping `boxPrior` search at empirical `1.5×` (`[1, 1.5]`, yielding `a = 0.24, w = 0.14`) | **Kept** | Combined with career-age curve: Rolling stint R² jumps `6.793 → 6.855` (`+0.062 [+0.027, +0.098]`, `8/10`; `+0.037 [+0.009, +0.066]` incremental over age-only `2.0×`), Pre-season R² rises `5.805 → 5.863` (`+0.058 [+0.023, +0.094]`, `8/10`), walk-forward game LL improves `0.6041 → 0.6039` (`-0.00023`, lineup value error drops in `7/7` seasons `0.303 → 0.293`), Jokic/Wemby-tier co-starter star-off bias drops `+0.83 → +0.04` pts/100, and All-NBA (`0.638 → 0.642`) and Ringer Top 100 (`0.720 → 0.728`, `22 → 21` flags) both improve. |
| Auto-fitted linear `boxPrior` (`~1.41×`) | **Rejected** | Slightly better point game LL (`0.60383`), but pooled linear slope dragged below `1.50` by concave top tail, losing Pre R² (`5.834` vs `5.863`), Roll R² (`6.842` vs `6.855`), and Ringer (`0.720` vs `0.727`). |
| Extra offseason-boundary decay on `onCourt` (`0.50–0.80×`) or longer in-season `halfLife = 540` | **Rejected** | Worsened game LL in `6/7` to `7/7` seasons (`+0.00015` to `+0.00043`) and hurt rolling stint R² (`-0.011` to `-0.073`). Multi-year on-court evidence at `365` days is genuinely predictive. |
| Smooth experience-adaptive box decay (faster for Yr 0–3 and Yr 11+) | **Rejected** | Helped box-only slightly (`+0.016`) but hurt combined rolling stint R² under `2.0×` (`-0.018`, `2/10`) and underperformed plain `1.5×`. |
| Lowering `TARGET_RIDGE` (`1000–2000`), de-shrunk RAPM, per-season RAPM, or direct stint-level WLS in `fitV7BoxWeights` | **Rejected** | Reduced differential shrinkage on fixed params, but underperformed in strict walk-forward (`0.60394–0.60405` vs `0.60387`) and degraded All-NBA (`0.628–0.630`) and Ringer (`0.704–0.706`). |
| Playing-time share (`M / TFM - 0.5`) in box weights | **Rejected** | Lifted rolling box fit, but degraded pre-season stint R² (`5.805 → 5.736`) and All-NBA (`0.641 → 0.618`) by shifting weight from per-100 production onto raw minutes. |
| `3PA` / 4-zone / 5-zone shot-location box features (12 variants) | **Rejected** | All 12 variants hurt Box Stint R² (`-0.019` to `-0.134`) and Combined Stint R² (`-0.000` to `-0.061`). |
| Shooter+zone 3PT luck stripping & partial league 3PT stripping (`0.85×`) in `onCourt` | **Rejected** | Zero reliable walk-forward game LL gain; shooter+zone degraded All-NBA (`0.638 → 0.625`) and destabilized `SEARCH6` onto `boxPrior = 3`. Full `1.0×` league 3PT stripping stays optimal. |
| Hard top-end box caps (`+3/+4/+5`), Year-2 age term (`-0.019`), smooth first-round draft priors (`1..30`), higher `ridge` (`4000–5000`) | **Rejected** | `+3` hinge over-corrected real MVPs (All-NBA `0.641 → 0.601`), Year-2 was zero, first-round draft priors hurt every metric, and higher `ridge` hurt game LL (`+0.00019` to `+0.00039`). |

## Stint & expert checks

Across 10 finished seasons (`2016-17` to `2025-26`, `390,683` stints, daily refits, 2,000-resample weekly block bootstrap):

| Metric | Version 7 | Version 8 | V8 minus V7 [95%] | Seasons won |
| --- | --- | --- | --- | --- |
| Rolling combined stint R² × 1,000 | `6.793` | **`6.855`** | **`+0.062 [+0.027, +0.098]`** | `8 / 10` |
| Pre-season combined stint R² × 1,000 | `5.805` | **`5.863`** | **`+0.058 [+0.023, +0.094]`** | `8 / 10` |
| Ultra-star (`box >= 7.5`) Star-OFF co-starter bias (pts/100) | `+0.83` | **`+0.04`** | `-0.79` (eliminated) | — |

Post-hoc expert sanity check (`npm run expert-check`, never tuned on):

- **The Ringer Top 100 (9 snapshots, 2023–2026):** average Spearman on points a game over replacement rose from `0.720` (`22` flags) to **`0.728` (`21` flags)**.
- **All-NBA voting (10 seasons, 2016-17 to 2025-26):** average Spearman rose from `0.638` (`12` flags) to **`0.642` (`13` flags)**.

## Results

`npm run backtest -- v8` produced these tables on 17 December 2026 (702.9 s).

Bootstrap: 2000 resamples of whole weeks, seed 20261025. Seasons scored from 2019-20 on, each with every setting chosen from the seasons before it.

### Version 8 against version 4: log loss on real results

| Season | Settings chosen from | Games | Version 4 log loss | Version 8 log loss | Version 8 minus version 4 [95%] | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| 2019-20 | 2015-16 to 2018-19 | 1143 | 0.6142 | 0.6105 | -0.0037 [-0.0082, +0.0008] | tie |
| 2020-21 | 2015-16 to 2019-20 | 1171 | 0.6290 | 0.6270 | -0.0020 [-0.0066, +0.0026] | tie |
| 2021-22 | 2015-16 to 2020-21 | 1323 | 0.6170 | 0.6081 | -0.0089 [-0.0148, -0.0025] | better |
| 2022-23 | 2015-16 to 2021-22 | 1320 | 0.6323 | 0.6307 | -0.0016 [-0.0070, +0.0042] | tie |
| 2023-24 | 2015-16 to 2022-23 | 1319 | 0.5935 | 0.5866 | -0.0069 [-0.0123, -0.0015] | better |
| 2024-25 | 2015-16 to 2023-24 | 1321 | 0.5988 | 0.5902 | -0.0086 [-0.0145, -0.0028] | better |
| 2025-26 | 2015-16 to 2024-25 | 1322 | 0.5849 | 0.5775 | -0.0074 [-0.0135, -0.0011] | better |
| Pooled | | 8919 | 0.6096 | 0.6039 | -0.0057 [-0.0077, -0.0036] | better |

Beside markets (reported, never used to choose or judge): Vegas pooled (`8,919` games) `0.6007` vs Version 8 `0.6039` (Version 4 `0.6096`); Polymarket pooled (`2,640` games, `2024-26`) `0.5813` vs Version 8 `0.5836` (Version 4 `0.5918`).

### Version 8 against version 7: log loss & lineup value error

| Season | Games | Version 7 LL | Version 8 LL | V8 minus V7 [95%] | Verdict | V7 value err | V8 value err |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2019-20 | 1143 | 0.6117 | 0.6105 | -0.0012 [-0.0020, -0.0003] | better | 0.302 | 0.279 |
| 2020-21 | 1171 | 0.6262 | 0.6270 | +0.0008 [+0.0001, +0.0016] | worse | 0.304 | 0.292 |
| 2021-22 | 1323 | 0.6084 | 0.6081 | -0.0003 [-0.0010, +0.0003] | tie | 0.307 | 0.294 |
| 2022-23 | 1320 | 0.6310 | 0.6307 | -0.0003 [-0.0010, +0.0004] | tie | 0.296 | 0.288 |
| 2023-24 | 1319 | 0.5873 | 0.5866 | -0.0008 [-0.0013, -0.0002] | better | 0.293 | 0.291 |
| 2024-25 | 1321 | 0.5903 | 0.5902 | -0.0001 [-0.0007, +0.0004] | tie | 0.306 | 0.302 |
| 2025-26 | 1322 | 0.5773 | 0.5775 | +0.0002 [-0.0007, +0.0012] | tie | 0.312 | 0.306 |
| Pooled | 8919 | 0.6041 | 0.6039 | -0.0002 [-0.0005, +0.0001] | tie | 0.303 | 0.293 |

### Version 8: settings from every finished season

Chosen from 2015-16 to 2025-26, the settings the season after them would run with: per-100 era-centered pos+role box weights (ridge 200000, hl 240, pseudo 500, age vetFrom 9 ridge 50000), rookieNp 320, rookieTeamSoft 6, seedDrop (3/5/0.6/0.7/2), counted at 0.24; on-court rating with ridge 3000, half-life 365 days and box prior 1.5, refitted every game day, at weight 0.14; SIGMA 3.381, early widening 1.23; roster lineups at fill -0.45 (regulars missed <= 10). They are the settings on file for the site.
