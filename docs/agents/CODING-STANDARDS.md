# Coding standards

The judgment calls a reviewer checks on every change. A rule a tool can check belongs in that tool, as a lint rule or a step of the quality gate, and leaves this list.

## General

- Make the smallest change that solves the task. Keep unrelated edits for their own change.
- Match the code around you before bringing in a new pattern.
- Name things for what they mean in this repository's domain, with the glossary's terms where it has one.
- Check data where it enters the system, and trust it inside.
- Each test fails on some break in this repository's own code. Behavior a library owns gets a link to its docs instead.
- Prefer deleting code to wrapping it in another layer.
- A comment says why the code is the way it is, never what it does.
- Fix any new quality-gate violation rather than adding it to a baseline (`knip.json` `ignoreIssues`), and prune baseline entries when you clean up old findings.

## Design system and typography

- Client scripts in `src/scripts/` import shared tokens and class helpers from `src/design-system/client.ts`.
- Keep the typography floor and roles across all UI: `--type-body` (`18px`) is mandatory for primary data rows (tables, rosters, pricing/stakes, Top 10, game lists) and nav links; `--type-caption` (`16px`) is for column headers, controls, and secondary metadata; `--type-micro` (`14px`) is strictly for SVG chart ticks, compact badges, and `<kbd>` chips. Never shrink primary rows below `--type-body`.
- When creating charts, infographics, brand assets, social posts, or motion clips, apply matching installed skills (`data-visualization`, `baoyu-infographic`, `brandkit`, `social`, `cinetic`, `remotion`, `earshot`, `real-sound`, `cook`) and prefer `npm run card -- <template>` for recurring social graphics; `src/design-system/` and `docs/visual-restraint.md` take precedence over generic styles or extra chrome.

## Development, testing, and deploys

- Start the dev server in background mode (`astro dev --background`) and manage it with `astro dev stop`, `astro dev status`, and `astro dev logs`.
- Do not run a full `npm run build` locally to check a change (it writes about 15,000 pages and takes over 40 minutes; the deploy workflow runs it on every push to `main`). Check one page in the dev server or in a scratch worktree build instead.
- Do not run `astro check` (`@astrojs/check` only supports TypeScript up to 6, while this repository runs TypeScript 7, so it stalls on an install prompt). Use `npm run typecheck`.
- Keep tests on real data green as the season in progress gains games: bound a finished season, or assert a count that only grows.
- Land related changes in one pull request, since deploys queue on `main`.
- When the maintainer says "ship", do not stop at local edits or a feature branch: commit the changes, land and push them on `main`, wait for the `Refresh scores and deploy` workflow (`deploy.yml`) to complete green, and verify the live page on `https://swishrank.com` serves the updated change before declaring done.

## Model and data workflow

- Score a candidate and its control in one `npm run backtest:v5 -- <candidate> <control>` run so the control reuses its search instead of fitting twice.
- Keep `V7` in `src/lib/v7.ts` matched to what `v7` chooses in `scripts/candidates/`, and record its results in `docs/model-v7.md` by hand.
- Treat `npm run expert-check` as a sanity check only, never a target: read each flagged player for a bug or a real disagreement, and never tune settings to the expert lists.
- After a change to `SITE` or anything the site's ratings read, rebuild every finished season's title race with `npm run odds -- --all` and commit `src/data/odds/`.
- `scripts/stints/<season>.json` is written by code, never by hand. After changing `src/lib/stints.ts`, run `npm run stints -- --cache <dir>` and commit the files it rewrites.
