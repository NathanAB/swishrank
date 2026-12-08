# Coding standards

The judgment calls a reviewer checks on every change. A rule a tool can check belongs in that tool, as a lint rule or a step of the quality gate, and leaves this list.

## General

- Make the smallest change that solves the task. Keep unrelated edits for their own change.
- Match the code around you before bringing in a new pattern.
- Name things for what they mean in this repository's domain, with `GLOSSARY.md` where it has a term.
- Check data where it enters the system, and trust it inside.
- Each test fails on some break in this repository's own code. Behavior a library owns gets a link to its docs instead.
- Prefer deleting code to wrapping it in another layer.
- A comment says why the code is the way it is, never what it does.
- A new violation is fixed, never added to a baseline; fixing an old baselined violation prunes it from the baseline file.

## Design system and typography

- Before adding or editing any page or component, inspect `src/design-system/manifest.json` or open `/design-system/` in the dev server.
- Client scripts in `src/scripts/` import shared tokens and class helpers from `src/design-system/client.ts`.
- Follow the typography floor and roles: `--type-body` (`18px`) is mandatory for all primary data rows (tables, rosters, pricing/stakes, Top 10, game lists) and nav links; `--type-caption` (`16px`) is for column headers, controls, and secondary metadata; `--type-micro` (`14px`) is strictly for SVG chart ticks, compact badges, and `<kbd>` chips. Never shrink primary rows below `--type-body`.
- Before UI, copy, chart, motion, audio, or long reference-matching work, check installed skills for those specialties; repository design-system and visual-restraint rules take precedence over generic styles or extra chrome.

## Development, checks, and shipping

- Start the dev server in background mode (`astro dev --background`) and manage it with `astro dev stop`, `astro dev status`, and `astro dev logs`.
- Don't run a full `npm run build` locally to check a change (it writes about 15,000 pages and takes over 40 minutes); check one page in the dev server or in a stripped scratch worktree.
- Don't run `astro check` (it requires `@astrojs/check`, which only supports TypeScript up to 6 while this repository runs 7, and hangs on an install prompt).
- Tests on real data must stay green as the season in progress gains games: bound a finished season, or assert a count that only grows.
- Land related changes in one pull request because deploys queue.
- When the maintainer says "ship", commit, land and push on `main`, wait for `Refresh scores and deploy` (`.github/workflows/deploy.yml`) to complete green, and verify the live page on `https://swishrank.com` before declaring done.

## Model and data

- Keep `V7` in `src/lib/v7.ts` matching what the `v7` candidate chooses, and update `docs/model-v7.md` by hand when it changes.
- After changing what the players ranking reads (the model's player values or the ranking itself), run `npm run expert-check` as a sanity check only; read each flagged player for a bug or a real disagreement, and never tune anything to expert lists.
- After changing `src/lib/roster-lineups.ts`, run `npm run roster-check` and compare its output against `docs/model-v5.md`.
- After changing `SITE` in `src/lib/site.ts` or anything the site's ratings read, rebuild every finished season's title race with `npm run odds -- --all` and commit `src/data/odds/`.
- `scripts/stints/<season>.json` is written by code, never by hand; after changing `src/lib/stints.ts`, run `npm run stints -- --cache <dir>` and commit the files it rewrites.
