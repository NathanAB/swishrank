## Development

When starting the dev server, use background mode:

```
astro dev --background
```

Manage the background server with `astro dev stop`, `astro dev status`, and `astro dev logs`.

## Design system

All UI across the site comes from one closed design system in `src/design-system/`. See `docs/adr/0003-design-system.md`.

- **Read the catalog first:** before adding or editing any page or component, inspect `src/design-system/manifest.json` (generated inventory of every semantic token, primitive, component, and viz module with props and slots) or open `/design-system/` in the dev server (dev-only route, never emitted in production builds).
- **Zero custom UI outside `src/design-system/`:** never write `<style>` blocks in any `.astro` file, never create CSS files outside `src/design-system/styles/`, never use raw HTML UI tags (`<button>`, `<input>`, `<select>`, `<textarea>`, `<table>`, `<dialog>`, `<details>`, `<hr>`) outside `src/design-system/`, never hardcode `#hex` / `rgb()` / `hsl()` / `oklch()` colors outside `src/design-system/tokens.json` and `src/lib/tint.ts`, and never add inline `style=` attributes outside `src/design-system/`.
- **Closed component APIs:** design system components expose typed union props (`variant`, `tone`, `size`, `gap`, `paint`), never arbitrary `class` or `style` escape hatches. Client scripts in `src/scripts/` import shared tokens and class helpers from `src/design-system/client.ts`.
- **Adding or changing tokens/primitives:** edit `src/design-system/tokens.json` (3-tier W3C DTCG: `primitive` → `semantic` → `component`) or add a typed component inside `src/design-system/{primitives,components,viz}/` and its layered CSS in `src/design-system/styles/`. Run `npm run ds:build` to regenerate `tokens.css`, `tokens.generated.ts`, and `manifest.json`.
- **Typography floor & roles:** `--type-body` (`18px`) is mandatory for all primary data rows (tables, rosters, pricing/stakes, Top 10, game lists) and nav links; `--type-caption` (`16px`) is for column headers, controls, and secondary metadata; `--type-micro` (`14px`) is strictly for SVG chart ticks, compact badges, and `<kbd>` chips. Never shrink primary rows below `--type-body`.
- **Gate:** `npm run ds:check` enforces every rule above in ~100ms and runs inside `npm test` (gating every deploy). Every failure names the exact token or component to use instead.

## Visuals, charts & UI restraint

Counteract the default instinct to fill space with extra text and graphics. Every UI addition, share card, chart, banner, and infographic follows subtraction over addition. Read `docs/visual-restraint.md` before creating or editing any chart, infographic, social graphic, share card, or UI layout.

- **One fact, once:** omit subtitles by default; never restate the title, narrate what the plotted line/bars already show, add redundant KPI summary strips, or put two brand marks (`SWISHRANK` + `swishrank.com`) on the same graphic.
- **Zero filler text:** leave empty space empty. Never invent explanatory captions, eyebrow labels, marketing badges (`100% FREE`, `NO LOGIN`), helper blurbs, or unrequested "how it works" copy.
- **Flat canvas, zero decorative chrome:** place charts directly on the canvas surface without outer card borders or nested boxes. Never add glowing halos/aura rings around dots, gradients, drop shadows, status-dot pills, decorative icons/arrows, bordered callout boxes, or accent-colored axis ticks.
- **Mandatory subtraction pass:** after rendering any graphic or UI view, inspect the actual rendered image and cut every text string and non-data graphic element whose removal loses zero required facts. Re-render before showing the user.

## Proactive skills

Read and apply the matching installed global skill (`~/.agents/skills/<name>/SKILL.md`) before starting work in any of these branches. Repo rules (`src/design-system/` and `docs/visual-restraint.md`) take precedence over generic styles or extra chrome.

- **UI layout, redesign, or polish:** `design-taste-frontend` (plus `minimalist-ui` / `high-end-visual-design` for editorial layout exploration); `image-to-code` when recreating a screenshot or mockup; `imagegen-frontend-web` / `imagegen-frontend-mobile` for design comps.
- **Website, page, or product copy:** `copy-taste` (and `social` / `unslop` for X and Reddit posts).
- **Charts, infographics, and brand visuals:** `data-visualization` for statistical charts, `baoyu-infographic` for structured infographics, `brandkit` for identity assets, and `npm run card -- <template>` (`scripts/social-card.ts`) for recurring SwishRank social graphics.
- **Motion clips and audio:** `cinetic` (or `remotion`) for animated clips and walkthroughs; `earshot` / `real-sound` for sound design or audio checks.
- **Substantial multi-part or reference-matching runs:** `unlazy` for upfront acceptance gates; `cook` for long autonomous visual iteration loops.

## Checking a change

A full `npm run build` writes about 15,000 pages and takes over 40 minutes. Don't run it to check a change; the deploy runs it on every push to `main`.

- **One page in the dev server:** start `astro dev --background`, then fetch or open the page.
- **One page in a real build, about a minute:** build a scratch copy that holds only the pages you changed. This catches data that loads in the dev server and not in a bundle.

  ```
  git worktree add --detach <scratch> HEAD
  ln -s "$(cd "$(git rev-parse --git-common-dir)/.." && pwd)/node_modules" <scratch>/node_modules
  cd <scratch>
  rm -rf 'src/pages/[...season]' src/pages/players src/pages/share src/pages/lines src/pages/seasons.astro
  npx astro build
  ```

  Keep any of those directories that holds a page you changed. One that keeps `src/pages/[...season]/teams/` takes over 4 minutes, so run it in the background. Read `dist/<page>/index.html`, then run `git worktree remove --force <scratch>`.
- **Tests:** `node --test <file>` for the file you changed, and `npm test` (about three minutes) once before the pull request. The deploy waits on `npm test`, so a test on real data must stay green as the season in progress gains games: bound a finished season, or assert a count that only grows.
- **Types:** `npm run typecheck`, about a second. It runs `astro sync`, then `tsc --noEmit` over every `.ts` file and `astro.config.mjs`. It is the only type gate: `astro build` strips types without checking them. `.astro` files go unchecked, since `astro check` needs `@astrojs/check`, which supports TypeScript only up to 6 (the repo runs 7); without it `astro check` waits on an install prompt until it times out, so don't run it.
- **Deploys:** each push to `main` starts a deploy of about 9 minutes, and each score refresh one of 2 to 4, nearly all of it `npm run build`. Deploys queue. Land related changes in one pull request.
- **Shipping to production:** whenever the user says "ship", do not stop at local edits or a feature branch. Commit the changes, land and push them on `main`, wait for the `Refresh scores and deploy` workflow (`deploy.yml`) to complete green, and verify the live page on `https://swishrank.com` serves the updated change before declaring done.
- **Pull requests:** no workflow runs on a pull request, so `gh pr checks` reports none and a CI watch only times out. The local `npm test` and `npm run typecheck` are the gate before merge; the deploy reruns only `npm test` on `main`.

## Scoring a model change

A change to the model is a candidate: one file in `scripts/candidates/` whose default export is a `Candidate` (`scripts/past-seasons.ts`; `scripts/candidates/v4.ts` is the example). `docs/adr/0002` is the rule it is judged by.

- **One candidate, printed only:** `npm run backtest:v5 -- <file name without .ts>`.
- **Every candidate, and the results part of `docs/model-v5.md` rewritten:** `npm run backtest:v5`. Version 4 alone takes about a minute, the candidates that run version 5's search (`v5`, `v5-roster`, `v5-daily`) about 12 more, `v5-bpm` about 14, `v6` about 34, and `v7` about 40. `v7` is the site's: `V7` in `src/lib/v7.ts` must match what it chooses. Its results go in `docs/model-v7.md` by hand; the full run still rewrites only `docs/model-v5.md`.
- **A candidate against a second baseline:** export `against`, a list of candidate file names, from its file (`scripts/candidates/v5-roster.ts` is the example).
- **A candidate and its control:** score them in one run, `npm run backtest:v5 -- <candidate> <control>`. The run loads each candidate file once, so a control scored `against` the candidate reuses its search instead of fitting it again; two separate runs fit it twice, about 15 more minutes. The run prints nothing until it ends.
- **After a change to what the players ranking reads (the model's player values, or the ranking itself):** `npm run expert-check`, about two minutes. It sets each season's ranking beside All-NBA and MVP votes and The Ringer's Top 100 (`scripts/expert-lists/`) and prints the players the two sides rank far apart. Experts are a sanity check, never a target: read each flagged player for a bug or a real disagreement, and don't tune anything to the lists.
- **After a change to roster-based lineups (`src/lib/roster-lineups.ts`):** `npm run roster-check`, about 30 seconds. It prints the learned rates and the lineup measures to hold beside the port's column in `docs/model-v5.md` (The lineups' port against the prototype).

## Changing the site's model

`SITE` in `src/lib/site.ts` names the version the site runs. A script that means the site's model builds its inputs with `siteInputs` (`src/lib/inputs.ts`), then calls `compute`. A script that means a frozen version reads that version's record, such as `V4` in `src/lib/v4.ts`, and prices with its SIGMA.

After a change to `SITE`, or to anything the site's ratings read:

- Rebuild every finished season's title race with `npm run odds -- --all` (about 20 seconds a season) and commit `src/data/odds/`. No workflow rebuilds these files and no test compares them with the model.
- Reread `src/pages/about.astro` and the fine print of `src/pages/record.astro` against the new settings, then update the string that `src/lib/model-copy.test.ts` pins.

## Play-by-play record

`scripts/stints/<season>.json` is written by code, never by hand. After a change to the rebuild in `src/lib/stints.ts`, run `npm run stints -- --cache <dir>` and commit the files it rewrites with the change. It takes 2 to 14 minutes from ESPN, and under 2 minutes once `<dir>` holds the summaries. The format is in `src/lib/stints.ts` (`Stint`).

## Documentation

Full documentation: https://docs.astro.build

Consult these guides before working on related tasks:

- [Adding pages, dynamic routes, or middleware](https://docs.astro.build/en/guides/routing/)
- [Working with Astro components](https://docs.astro.build/en/basics/astro-components/)
- [Using React, Vue, Svelte, or other framework components](https://docs.astro.build/en/guides/framework-components/)
- [Adding or managing content](https://docs.astro.build/en/guides/content-collections/)
- [Adding styles or using Tailwind](https://docs.astro.build/en/guides/styling/)
- [Supporting multiple languages](https://docs.astro.build/en/guides/internationalization/)

## Text

Never force text to wrap. Text runs the full width of its container. Don't shorten lines with `max-width` on paragraphs, headings or captions (in `ch`, `em`, `px` or `%`), don't use `text-wrap: balance` or `text-wrap: pretty`, and don't put manual line breaks (`<br>`) inside sentences. This holds for every page, component, chart label and prototype, at every screen size.

Never use the word "Elo" in user-facing copy, UI, metadata, charts, or social graphics — use "rating" / "RTG" or "power rankings" (see `GLOSSARY.md`).
