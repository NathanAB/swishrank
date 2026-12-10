# SwishRank

Free, objective NBA power rankings, game-day predictions, playoff odds, and player ratings: https://swishrank.com/

## How the model works

SwishRank runs **Version 7** (`src/lib/v7.ts`, documented in [docs/model-v7.md](docs/model-v7.md)). Every team starts the season from a seed set by preseason sportsbook win totals around a 1000 baseline, and only the gap between two teams' ratings sets win probabilities. Each morning, every team that played is refitted by ridge least squares to all of its games so far—with diminishing returns on blowouts, a three-season trailing home-court edge, a back-to-back penalty, and a fading prior.

Every player carries a live rating combining three inputs: era-centered, per-100-possession box weights fitted to plus-minus with continuous position and offensive-role interactions (`src/lib/box-weights.ts`), a daily play-by-play on-court rating (`src/lib/on-court.ts`), and team results. Game probabilities weight each team's 10-game rotation by historical play rates from the NBA's official injury report (`src/lib/roster-lineups.ts`), and each morning the remaining schedule is simulated 20,000 times for playoff, championship, and draft lottery odds ([docs/projections.md](docs/projections.md)).

Every model change must beat the current version out-of-sample on past seasons without touching betting lines ([docs/adr/0001](docs/adr/0001-no-betting-lines-in-the-model.md), [docs/adr/0002](docs/adr/0002-versions-are-judged-on-past-seasons.md)). Historical studies for versions 1–6 live in `docs/archive/`.

## How it updates

- **Daily scores & site deploy ([deploy.yml](.github/workflows/deploy.yml)):** runs every morning at 08:17 UTC (triggered by `cron/`, backed up at 12:17 UTC). Pulls yesterday's pre-tip injury archive from Cloudflare KV, fetches ESPN box scores and schedules, commits once if anything changed, runs tests/typecheck/build, and deploys to Cloudflare Workers Static Assets.
- **Half-hourly live injury reports ([nba-report.yml](.github/workflows/nba-report.yml)):** runs every 30 minutes on game days while games remain to tip off. Parses the NBA's official PDF injury report and writes the live slate JSON directly to Cloudflare Worker KV (`/api/today.json`)—zero git commits and zero static site rebuilds.

## Local development

```sh
npm install
npm run dev          # http://localhost:4321/ (use `astro dev --background` for agents)
npm run typecheck    # astro sync && tsc --noEmit (~2s)
npm run lint         # Biome lint + design-system checks
npm test             # full test suite (~15s with SWISHRANK_CACHE_READONLY=.cache)
npm run build        # full static site build (~1 min with SWISHRANK_CACHE=.cache)
```

Other useful scripts:

```sh
npm run ds:build     # regenerate design-system tokens.css, tokens.generated.ts, manifest.json
npm run fetch        # pull current season scores, box scores, injuries, schedule from ESPN
npm run backtest -- v7   # run out-of-sample past-seasons validation for V7
npm run expert-check # compare player rankings against All-NBA, MVP, and Ringer lists
npm run odds -- --all    # rebuild finished-season title race histories in src/data/odds/
npm run stints       # rebuild play-by-play stint files in scripts/stints/
npm run card -- <template>  # render SwishRank social graphics
```
