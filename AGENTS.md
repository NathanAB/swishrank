# SwishRank

NBA team power ratings, player ratings, game chances, and season projections at https://swishrank.com/.

## Metastack setup

Metastack's setup here is fitted to TypeScript on Node with npm and Astro. Each guardrail turned on was proven in this repository.

## Where things are

- [Workflow guide](docs/agents/WORKFLOW.md): read it before you start any change. Building starts in poteto mode; the guide says how much ceremony a change gets, which skill wins where two overlap, when to suggest a skill only the maintainer can start, and who approves what. Metastack replaces it on each update, so change this file or the coding standards instead.
- [Coding standards](docs/agents/CODING-STANDARDS.md): the judgment calls a reviewer checks on every change.
- [Glossary](GLOSSARY.md): domain vocabulary and user-facing naming; read before writing UI copy, metadata, charts, social graphics, or domain types.
- [Visual restraint](docs/visual-restraint.md): editorial and visual standards; read before creating or editing any chart, infographic, social graphic, share card, or UI layout.
- [Architecture decision records](docs/adr/): project decisions on betting lines, model evaluation, and the closed design system; read before changing the model or UI architecture.
- Closed design system: token source at `src/design-system/tokens.json`, layered styles in `src/design-system/styles/`, shared primitives and components in `src/design-system/{primitives,components,viz}/`, and generated catalog in `src/design-system/manifest.json` (and `/design-system/` in dev); read before adding or editing any page or component.

## Agent skills

### Issue tracker

Tracked in GitHub Issues (`NathanAB/swishrank`) via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five canonical labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/`). See `docs/agents/domain.md`.

## Checking a change

A full `npm run build` writes about 15,000 pages and takes over 40 minutes; the deploy runs it on every push to `main`.

- **One page in the dev server:** start `astro dev --background`, then fetch or open the page. Manage it with `astro dev stop`, `astro dev status`, and `astro dev logs`.
- **One page in a real build, about a minute:** build a scratch copy that holds only the pages you changed, which catches data that loads in the dev server and not in a bundle:

  ```sh
  git worktree add --detach <scratch> HEAD
  ln -s "$(cd "$(git rev-parse --git-common-dir)/.." && pwd)/node_modules" <scratch>/node_modules
  cd <scratch>
  rm -rf 'src/pages/[...season]' src/pages/players src/pages/share src/pages/lines src/pages/seasons.astro
  npx astro build
  ```

  Keep any of those directories that holds a page you changed. One that keeps `src/pages/[...season]/teams/` takes over 4 minutes, so run it in the background. Read `dist/<page>/index.html`, then run `git worktree remove --force <scratch>`.
- **Tests:** `node --test <file>` for the file you changed, and `npm test` (about three minutes) once before the pull request. The deploy waits on `npm test`.
- **Types:** `npm run typecheck` (about a second) runs `astro sync`, then `tsc --noEmit` over every `.ts` file and `astro.config.mjs`. `astro build` strips types without checking them, and `.astro` files are not checked by `tsc`.
- **Quality gate:** `npm run check` runs types, lint, format, design-system checks, dead code, and tests in one command (the same command CI runs on pull requests and pushes to `main`).
- **Deploys:** each push to `main` starts a deploy of about 9 minutes, and each score refresh one of 2 to 4, nearly all of it `npm run build`.

## Scoring a model change

A change to the model is a candidate: one file in `scripts/candidates/` whose default export is a `Candidate` (`scripts/past-seasons.ts`; `scripts/candidates/v4.ts` is the example). `docs/adr/0002-versions-are-judged-on-past-seasons.md` is the rule it is judged by.

- **One candidate, printed only:** `npm run backtest:v5 -- <file name without .ts>`.
- **Every candidate, and the results part of `docs/model-v5.md` rewritten:** `npm run backtest:v5`. Version 4 alone takes about a minute, the candidates that run version 5's search (`v5`, `v5-roster`, `v5-daily`) about 12 more, `v5-bpm` about 14, `v6` about 34, and `v7` about 40.
- **A candidate against a second baseline:** export `against`, a list of candidate file names, from its file (`scripts/candidates/v5-roster.ts` is the example).
- **A candidate and its control:** score them in one run, `npm run backtest:v5 -- <candidate> <control>`, so a shared control reuses its search instead of fitting twice. The run prints nothing until it ends.
- **Expert sanity check (about two minutes):** `npm run expert-check` sets each season's ranking beside All-NBA and MVP votes and The Ringer's Top 100 (`scripts/expert-lists/`) and prints players the two sides rank far apart.
- **Roster lineup check (about 30 seconds):** `npm run roster-check` prints the learned rates and lineup measures to compare against `docs/model-v5.md`.

## Changing the site's model

`SITE` in `src/lib/site.ts` names the version the site runs. A script that means the site's model builds its inputs with `siteInputs` (`src/lib/inputs.ts`), then calls `compute`. A script that means a frozen version reads that version's record, such as `V4` in `src/lib/v4.ts`, and prices with its `SIGMA`.

- Finished seasons' title races: `npm run odds -- --all` (about 20 seconds a season), written to `src/data/odds/`.
- Model copy tripwire: `src/lib/model-copy.test.ts` pins the current model settings so `src/pages/about.astro` and `src/pages/record.astro` stay in sync.

## Play-by-play record

`scripts/stints/<season>.json` holds the play-by-play stint record (format `Stint` in `src/lib/stints.ts`). Rebuild with `npm run stints -- --cache <dir>` (2 to 14 minutes from ESPN, under 2 minutes once `<dir>` holds summaries).

## Additional workflows and templates

- Recurring SwishRank social graphics: `npm run card -- <template>` (`scripts/social-card.ts`).
- When specialized skills for charts, infographics, brand identity, motion, or audio are installed, `src/design-system/` and `docs/visual-restraint.md` take precedence over generic styles or extra chrome.

## Documentation

Full Astro documentation: https://docs.astro.build

- [Adding pages, dynamic routes, or middleware](https://docs.astro.build/en/guides/routing/)
- [Working with Astro components](https://docs.astro.build/en/basics/astro-components/)
- [Using React, Vue, Svelte, or other framework components](https://docs.astro.build/en/guides/framework-components/)
- [Adding or managing content](https://docs.astro.build/en/guides/content-collections/)
- [Adding styles or using Tailwind](https://docs.astro.build/en/guides/styling/)
- [Supporting multiple languages](https://docs.astro.build/en/guides/internationalization/)

## Rules and what enforces them

A rule a tool enforces names that tool. A rule nothing enforces yet says so.

| Rule | What enforces it |
| --- | --- |
| A file Metastack manages changes only through a Metastack update | Metastack's install script stops an update on any file it manages that was edited since it was recorded, and shows the difference |
| Commits and merges wait for the approval the workflow guide names | Nothing yet: the workflow guide states it |
| A commit's staged files pass format and lint | The commit gate: once a clone's dependencies are installed, the pre-commit hook runs `.githooks/pre-commit`, which refuses the commit; the quality gate in CI catches what a clone without them lets through |
| A commit passes the project's type check | The commit gate: the same pre-commit hook runs the type check over the whole project |
| UI code outside the shared components uses no color from outside the design tokens, no string that is only a color, no inline `style`, no arbitrary value, and no raw element or same-named copy of a shared component | The closed design system's check, `npm run check`. It doesn't catch a color inside a longer string or a named color, a role given to a plain element, or a copy under a new name |
| Types, lint, format, tests and dead code pass before a change merges | The quality gate, `npm run check`, run the same locally and in CI |
| No commit holds a credential or the value of a variable `.env.schema` marks sensitive | Secret safety: once a clone's dependencies are installed, the pre-commit hook runs secretlint and `varlock scan --staged` on the staged files and refuses the commit |
| Agents inspect the environment with `varlock load --agent`, run through the package manager, and never read env files | Nothing yet: the workflow guide states it |
| A dependency version published less than the waiting period ago is never installed | Supply-chain defaults: the package manager's waiting period refuses it |
| A dependency's install script runs only once the repository approves that package | Supply-chain defaults: the package manager's install-script setting |
| Dependency update pull requests wait out a cooldown after each release | Supply-chain defaults: the update bot's cooldown setting |
| Make each change in its own worktree: `node .metastack/worktree-create.mjs <name>` | Nothing yet: the workflow guide states it |
| Remove finished worktrees with `node .metastack/worktree-teardown.mjs --apply` | The teardown script removes only a clean worktree whose work is in the default branch with no process inside it, and lists why it keeps the rest |
| Generated design-system outputs stay fresh, design-system stylesheets obey token/breakpoint/`!important` rules, no `<style>` blocks or rogue CSS files exist, and design-system components forbid arbitrary `class`/`style` props | `npm run ds:check` (`src/design-system/enforce.test.ts`, run inside `npm run check` and `npm test`) |
| No text in `src/` uses `max-width`/`max-inline-size` in `ch`, `text-wrap: balance`/`pretty`, or `<br>` | `npm run ds:check` (`src/design-system/enforce.test.ts`, run inside `npm run check` and `npm test`; covers `src/` only, not `em`/`px`/`%` caps or charts outside `src/`) |
| Model settings (`PARAMS`, `EARLY`, `SITE`) do not change without updating the copy tripwire for `src/pages/about.astro` and `src/pages/record.astro` | `src/lib/model-copy.test.ts` inside `npm test` (pins the serialized settings; verifying the page prose stays manual) |
