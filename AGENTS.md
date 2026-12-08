# SwishRank

Ratings and game chances for NBA teams, built from game results and player performance (`https://swishrank.com/`).

## Metastack setup

Metastack's setup here is fitted to TypeScript on Node, npm, Astro UI, and GitHub Actions. Metastack has not run this stack end to end, so each guardrail turned on is proven in this repository instead.

## Where things are

- [Workflow guide](docs/agents/WORKFLOW.md): read it before you start any change. Building starts in poteto mode; the guide says how much ceremony a change gets, which skill wins where two overlap, when to suggest a skill only the maintainer can start, and who approves what. Metastack replaces it on each update, so change this file or the coding standards instead.
- [Coding standards](docs/agents/CODING-STANDARDS.md): the judgment calls a reviewer checks on every change.
- [Glossary](GLOSSARY.md): read before exploring, naming domain concepts, or writing user-facing copy.
- [Architecture decision records](docs/adr/): read any ADR touching the area you are about to change (`0001` betting lines, `0002` judging model versions, `0003` closed design system).
- [Design system catalog](src/design-system/manifest.json) and `src/design-system/` (token source `src/design-system/tokens.json`, layered CSS `src/design-system/styles/`, shared components `src/design-system/{primitives,components,viz}/`, or `/design-system/` in dev): read before adding or editing any page or component.
- [Visual restraint](docs/visual-restraint.md): read before creating or editing any chart, infographic, social graphic, share card, or UI layout.

## Agent skills

### Issue tracker

Issues and specs are tracked as GitHub issues in `NathanAB/swishrank` via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five canonical triage labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root). See `docs/agents/domain.md`.

## Checking a change

- **One page in the dev server:** start `astro dev --background`, then fetch or open the page. Manage with `astro dev stop`, `astro dev status`, and `astro dev logs`.
- **One page in a real build (~1 minute):** build a scratch copy that holds only the pages you changed to catch data that loads in dev and not in a bundle:

  ```sh
  git worktree add --detach <scratch> HEAD
  ln -s "$(cd "$(git rev-parse --git-common-dir)/.." && pwd)/node_modules" <scratch>/node_modules
  cd <scratch>
  rm -rf 'src/pages/[...season]' src/pages/players src/pages/share src/pages/lines src/pages/seasons.astro
  npx astro build
  ```

  Keep any directory that holds a page you changed (`src/pages/[...season]/teams/` takes over 4 minutes, so run it in the background). Read `dist/<page>/index.html`, then run `git worktree remove --force <scratch>`.

- **Tests:** `node --test <file>` for a single test file, and `npm test` (~3 minutes) or `npm run check` before a pull request.
- **Types:** `npm run typecheck` (~1 second; runs `astro sync && tsc --noEmit` over `.ts` files and `astro.config.mjs`).
- **Design system:** `npm run ds:build` regenerates `tokens.css`, `tokens.generated.ts`, and `manifest.json`; `npm run ds:check` runs the structural checks (~100ms).
- **Deploys:** each push to `main` starts a deploy of about 9 minutes, and each score refresh takes 2 to 4 minutes.

## Scoring and changing the model

A model change is a candidate in `scripts/candidates/` whose default export is a `Candidate` (`scripts/past-seasons.ts`; `scripts/candidates/v4.ts` is the example).

- **One candidate, printed only:** `npm run backtest:v5 -- <file name without .ts>`.
- **Every candidate (rewrites `docs/model-v5.md` results):** `npm run backtest:v5` (`v4` ~1 min, `v5` variants ~12 min, `v5-bpm` ~14 min, `v6` ~34 min, `v7` ~40 min).
- **Second baseline:** export `against`, a list of candidate file names (`scripts/candidates/v5-roster.ts` is the example).
- **Candidate and control together:** `npm run backtest:v5 -- <candidate> <control>` (prints nothing until it ends).
- **Player ranking sanity check:** `npm run expert-check` (~2 min) compares each season's ranking beside All-NBA, MVP votes, and The Ringer's Top 100 (`scripts/expert-lists/`).
- **Roster lineups check:** `npm run roster-check` (~30s) prints learned rates and lineup measures beside `docs/model-v5.md`.
- **Site model:** `SITE` in `src/lib/site.ts` names the active version; scripts targeting the site's model build inputs with `siteInputs` (`src/lib/inputs.ts`) and call `compute`, while frozen versions read their own record (such as `V4` in `src/lib/v4.ts`) and price with their `SIGMA`.
- **Play-by-play stints:** `npm run stints -- --cache <dir>` rebuilds `scripts/stints/<season>.json` from ESPN summaries (2 to 14 min from ESPN, under 2 min cached); format is `Stint` in `src/lib/stints.ts`.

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

| Rule                                                                                                                                                                                                                                                                  | What enforces it                                                                                                                                                                                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A file Metastack manages changes only through a Metastack update                                                                                                                                                                                                      | Metastack's install script stops an update on any file it manages that was edited since it was recorded, and shows the difference                                                                                                       |
| Commits and merges wait for the approval the workflow guide names                                                                                                                                                                                                     | Nothing yet: the workflow guide states it                                                                                                                                                                                               |
| A commit's staged files pass format and lint, and the type check when it is on                                                                                                                                                                                        | The commit gate: once a clone's dependencies are installed, the pre-commit hook runs `.githooks/pre-commit`, which refuses the commit; the quality gate in CI catches what a clone without them lets through                            |
| UI code outside the shared components uses no Tailwind palette or arbitrary color, no string that is only a color, no inline `style`, no arbitrary value, and no raw element or same-named copy of a shared component                                                 | The closed design system's check, `npm run check`. It doesn't catch a color inside a longer string or a named color, a role given to a plain element, or a copy under a new name                                                        |
| Types, lint, format, tests and dead code pass before a change merges                                                                                                                                                                                                  | The quality gate, `npm run check`, run the same locally and in CI                                                                                                                                                                       |
| No commit holds a credential or the value of a variable `.env.schema` marks sensitive                                                                                                                                                                                 | Secret safety: once a clone's dependencies are installed, the pre-commit hook runs secretlint and `varlock scan --staged` on the staged files and refuses the commit                                                                    |
| Agents inspect the environment with `bunx varlock load --agent` and never read env files                                                                                                                                                                              | Nothing yet: the workflow guide states it                                                                                                                                                                                               |
| A dependency version published less than the waiting period ago is never installed                                                                                                                                                                                    | Supply-chain defaults: the package manager's waiting period refuses it                                                                                                                                                                  |
| A dependency's install script runs only once the repository approves that package                                                                                                                                                                                     | Supply-chain defaults: the package manager's install-script setting                                                                                                                                                                     |
| Dependency update pull requests wait out a cooldown after each release                                                                                                                                                                                                | Supply-chain defaults: the update bot's cooldown setting                                                                                                                                                                                |
| Make each change in its own worktree: `node .metastack/worktree-create.mjs <name>`                                                                                                                                                                                    | Nothing yet: the workflow guide states it                                                                                                                                                                                               |
| Remove finished worktrees with `node .metastack/worktree-teardown.mjs --apply`                                                                                                                                                                                        | The teardown script removes only a clean worktree whose work is in the default branch with no process inside it, and lists why it keeps the rest                                                                                        |
| Generated design-system outputs (`tokens.css`, `tokens.generated.ts`, `manifest.json`) match `tokens.json`, CSS stays inside `src/design-system/styles/` with zero `<style>` blocks in `.astro` files, and DS components expose no arbitrary `class` or `style` props | `npm run ds:check` (`src/design-system/enforce.test.ts`, run inside `npm run check` and `npm test`)                                                                                                                                     |
| Never force text to wrap: no `max-width` on paragraphs, headings, or captions in `ch`/`em`/`px`/`%`, no `text-wrap: balance` or `pretty`, and no manual `<br>` inside sentences across pages, components, chart labels, and prototypes                                | Enforced in part by `npm run ds:check` (`src/design-system/enforce.test.ts`), which checks `max-width`/`max-inline-size` in `ch`, `text-wrap: balance`/`pretty`, and `<br>` in `src/` (does not check `em`/`px`/`%` caps or `scripts/`) |
| Model copy in `src/pages/about.astro` and `src/pages/record.astro` stays matched to `SITE` settings                                                                                                                                                                   | Enforced in part by `src/lib/model-copy.test.ts` (run inside `npm test` and `npm run check`), which pins the model copy string against `SITE`                                                                                           |
