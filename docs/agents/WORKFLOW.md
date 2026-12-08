# Workflow guide

Metastack manages this file. A Metastack update replaces it, so don't edit it here. To change how this repository works, edit `AGENTS.md` or another file that is yours. If you must change this file, the next update stops on your edit and lets you keep your version as your own file.

## How work moves

1. **Plan** what to build and why, for work bigger than one session or with open questions: a grill, then a spec, then tickets. The planning skills that start each step are in "Skills only the maintainer can start".
2. **Build.** Planning hands off to building once the maintainer approves the tickets, or at once for work too small to plan. Building starts in poteto mode: load the `poteto-mode` skill and follow the playbook it matches, through opening the pull request.
3. **Review** the whole change before asking a person to.
4. **Merge** once the change has the approval named in "Who approves what".

## Where the packs meet

The planning skills own what to build and why. pstack owns how it is built and proved. Where both have a habit for the same moment, this rule wins:

- **Specs and tickets say what, not how.** A spec holds outcomes a person can observe, policies with their reasons, and risks written as what must never happen. A ticket's criteria are outcomes a reviewer can check from outside the code. Library versions, settings, file names and test cases stay out: the build chooses them. This wins over a planning skill that asks for more.
- **Glossary terms are for builders.** The glossary names things for the people and agents building this product: use its terms in code, tests, issues and decision records. Anything a user of the product reads uses plain words: page copy, error messages, a README's pitch, a changelog. When the product is a tool an agent runs for someone, that person is its user too.
- **One approval stop.** Once the maintainer types `/grill-with-docs`, that one command covers the grill, the spec and the tickets. After the grill's last round, read the `to-spec` and `to-tickets` skills' own `SKILL.md` and follow them yourself, skipping each one's check-ins. Draft the spec and the tickets, then stop once, at the ticket breakdown, for the maintainer to approve both. Stop earlier only for a question only the maintainer can answer.
- **One pull request format.** poteto mode's playbook for opening a pull request writes every pull request. A coding agent's own "create PR" step doesn't replace it.
- **Agents the coding agent doesn't have.** When a pstack skill names an agent that isn't installed here, such as `poteto-agent` or `comment-sicko`, give the same brief to a general-purpose subagent. The skills CLI installs skills, not agents.
- **Bugs.** poteto mode's bug playbook runs every bug fix from report to merged test. When the cause isn't clear after the first look, it uses `diagnosing-bugs` to get a loop that goes red on the bug, then carries on to the fix.
- **Lessons to checks.** Each lesson from `retro` that the maintainer accepts goes to `correct` when a check can enforce it.
- **Lessons to skills.** Each lesson from `retro` that the maintainer accepts goes to `reflect` when it is a change to a skill.
- **Writing.** A file an agent reads (a skill, `AGENTS.md`, this guide, the coding standards) follows `writing-for-agents`. Docs, pull request descriptions and commit messages for people follow `technical-writing`.
- **Last pass on prose.** `unslop` is the last pass over any prose you write, and keeps the structure the writing rules above gave it.
- **Domain.** `domain-modeling` owns the words: the glossary and the ADRs. `principle-model-the-domain` owns how the code holds them: types and state. A new term enters the glossary before it becomes a type.

## Size the ceremony to the risk

- **Small and bounded** (a typo, a dependency bump, a fix of a few lines in one place): make it inline in this session with its own checks. No spec, no ticket, no subagent, no fresh session.
- **Bigger:** plan it, then build each ticket as "How work moves" says.
- **Critical:** a change touching money, secrets, access control or anything that can't be undone in production skips nothing: every check, review and approval stop runs, however small the diff.

## Design and checks

- **Off the shelf first.** Start from how the stack's own docs and examples solve it. Reach for a built-in feature, then an official plugin, then a widely used package. Write your own only when none fits, and say why each falls short.
- **Each fact written once:** a setting, a version, a port, a value. Everything else reads it from that one place.
- **Every ADR has a "What others do" part** that links the standard practice it follows, or says why it departs.
- **Run focused checks during the work and the full quality gate once at the end.** While building, run what the change can break: its own tests, lint and types. Run the full quality gate over the finished change, before asking for review.

## Screenshots of a change someone can see

A change to what a person sees (a page, a component, a style, a state of either) is done only once you have seen it rendered. Capture each screen it touches, at each size the app supports, and look at each screenshot yourself before saying it works. Fix what looks wrong and capture again. Put the final screenshots in the pull request description.

## UI: the closed design system

The UI takes every color, spacing step, radius and font from one token source, and every control from the shared components. `AGENTS.md` names both. When nothing there fits, add a token or a component variant there first, then use it. Never reach past them with a hardcoded color, an inline style, an arbitrary value or a one-off copy of a component: the quality gate refuses each one and names the token or component to use instead.

The closed design system wins over any design skill's own taste. The UI skills installed with it, `frontend-design`, `copy-taste`, `motion-design` and, where the UI uses shadcn, `shadcn`, advise on layout, hierarchy, copy and motion. Take that advice inside the system: a color, type or spacing change a skill suggests is made in the token source, for every screen, or not at all.

`shadcn`'s skill runs `npx shadcn@latest`, which is not pinned to the version the repository uses. Run the version in `package.json` instead, through the repository's package runner: `bunx shadcn@<version> add <component>` with Bun, `npx shadcn@<version> add <component>` with npm.

## Secrets

The environment this repository needs is declared in `.env.schema`. Values live in `.env.local` and other git-ignored env files, or in the secret store the schema names, never in a committed file.

To see what the environment holds, run `varlock load --agent` through the package manager: `bunx varlock load --agent` with Bun, `npx varlock load --agent` with npm. It prints each variable as JSON with sensitive values redacted. Never read `.env`, `.env.local` or any other env file directly, and never print a variable with `env`, `printenv`, `echo`, `varlock printenv` or `varlock load --format json`: each shows the raw value, and whatever you read can end up in a log, a transcript or a commit.

A new variable goes into `.env.schema` first, marked `@sensitive` when its value is secret, then its value into `.env.local`. The commit hook refuses a staged file that holds a credential; when it does, move the value out of the file as its message says, and never skip the hook.

## Work in a worktree

Make every change in a worktree of its own, never in the main checkout. Create one with

```sh
node .metastack/worktree-create.mjs <name>
```

It cuts the branch `<name>` from the up-to-date default branch into `.worktrees/<name>`, with each `/` in the name made `-` in the folder. It links the main checkout's local env files and installs the locked dependencies. Run it again with the same name to pick the work back up. Edit, test, commit and push from inside that folder.

Once a branch has merged, see which worktrees are finished with `node .metastack/worktree-teardown.mjs`, then remove them with `node .metastack/worktree-teardown.mjs --apply`. Teardown only looks in `.worktrees/`, and it keeps every worktree that is locked, has the default branch checked out, has uncommitted changes or untracked files, holds work not yet in the default branch, or has a process running inside it. It also keeps one holding an ignored file that an install or a build won't make again, such as a local `.env.local`, a log or a `build/` folder, and names the file. It deletes only the env links create made, `node_modules`, folders a tool marked as its own (a virtualenv holding `pyvenv.cfg`, a cache holding `CACHEDIR.TAG`, a `__pycache__` holding only `.pyc` files), and the build output folders `.metastack/manifest.json` lists in `traits.repository.rebuildable`.

## Skills only the maintainer can start

Your coding agent hides these skills from you, so you can't run them. When one fits the moment, tell the maintainer its exact command and why it fits now, then wait for them to type it.

- `/setup-matt-pocock-skills`: when the issue tracker, the triage labels or where the glossary and ADRs live has changed, or a planning skill can't find its settings.
- `/ask-matt`: when the maintainer isn't sure which planning step comes next.
- `/grill-with-docs`: before building anything bigger than one session's work, or when a request leaves open what to build or what its terms mean.
- `/to-spec`: when a plan is settled in conversation but not yet written down, and the grill didn't already write it.
- `/to-tickets`: when a spec exists whose work isn't split into tickets yet.
- `/triage`: when issues wait with no triage label, or before building from a bug report someone else filed that isn't marked ready for an agent.
- `/wayfinder`: when the work is too big or too unclear for one spec: many decisions that have to be made in order.
- `/improve-codebase-architecture`: when a fix or a review finding has no clean place to be tested.
- `/to-questionnaire`: when open questions need answers from someone outside this session.
- `/retro`: after a bug fix, after a build that took two or more rounds of review fixes or failed CI after a push, and after the maintainer corrected you.

## Who approves what

- **Commits.** An agent commits on its own once the change's checks pass, in small commits the maintainer can review and revert.
- **Merges.** A change merges only after the maintainer approves the merge.

## When a rule and a tool disagree

The tool wins. A rule that matters is enforced by a check, and `AGENTS.md` lists which check enforces it.
