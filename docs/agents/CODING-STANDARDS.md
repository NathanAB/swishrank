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
- A new lint, format, or dead-code violation is fixed, never added to a baseline; when touching a baselined file, fix and prune its old entries rather than growing the baseline.

## UI and design system

- Before adding or editing any page or component, inspect `src/design-system/manifest.json` or open `/design-system/` in the dev server.
- Client scripts in `src/scripts/` import shared tokens and class helpers from `src/design-system/client.ts`.
- Follow the typography floor and roles: use `--type-body` (`18px`) for all primary data rows (tables, rosters, pricing/stakes, Top 10, game lists) and nav links; `--type-caption` (`16px`) for column headers, controls, and secondary metadata; and `--type-micro` (`14px`) strictly for SVG chart ticks, compact badges, and `<kbd>` chips. Never shrink primary rows below `--type-body`.
- Never force text to wrap: let text run the full width of its container, with no `max-width` caps in `em`, `px`, or `%` on paragraphs, headings, or captions, and no manual line breaks inside sentences in charts or prototypes (`npm run ds:check` checks `ch` caps, `text-wrap: balance/pretty`, and `<br>` in `src/`).

## Development, testing, and deploys

- Start the local dev server in background mode (`astro dev --background`) and manage it with `astro dev stop`, `astro dev status`, and `astro dev logs`.
- Do not run a full `npm run build` locally to check a change; check one page in the dev server or in a scratch worktree build.
- Do not run `astro check` (`@astrojs/check` only supports TypeScript up to 6 and waits on an install prompt until it times out).
- Keep every test on real data green as the season in progress gains games: bound a finished season, or assert a count that only grows.
- Land related changes in one pull request so queued deploys (~9 minutes each) do not pile up.
- When asked to ship to production, do not stop at local edits or a feature branch: commit, land and push on `main`, wait for `deploy.yml` to complete green, and verify the live page on `https://swishrank.com` serves the updated change before declaring done.

## Model and data

- Keep `V7` in `src/lib/v7.ts` matching what the `v7` candidate chooses, and record its results in `docs/model-v7.md` by hand.
- After changing what the players ranking reads (player values or the ranking itself), run `npm run expert-check` and inspect each flagged player for a bug or a real disagreement; never tune anything to the expert lists.
- After changing `src/lib/roster-lineups.ts`, run `npm run roster-check` and compare its output against `docs/model-v5.md`.
- After changing `SITE` or anything the site's ratings read, rebuild every finished season's title race with `npm run odds -- --all` and commit `src/data/odds/`.
- Never edit `scripts/stints/<season>.json` by hand; after changing `src/lib/stints.ts`, regenerate them with `npm run stints -- --cache <dir>` and commit the rewritten files.
