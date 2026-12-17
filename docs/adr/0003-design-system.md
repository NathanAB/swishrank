# One closed design system owns all UI and CSS

Previously, styles and UI markup were split across one global stylesheet and 34 component- and page-level `<style>` blocks, with 8+ copies of buttons, badges, tables, search inputs, and tooltips, 5 ad-hoc breakpoints, and hardcoded colors duplicated in TypeScript scripts. Because this repository is agent-driven, prose guidelines alone could not stop visual drift or copy-pasted widgets.

All visual tokens, stylesheets, UI primitives, and data-visualization components now live under `src/design-system/`, enforced structurally by `npm run ds:check` (part of `npm test`).

Decided on 2026-12-03.

## Architecture

- **Single token source (`src/design-system/tokens.json`):** W3C DTCG three-tier token hierarchy (`primitive` → `semantic` → `component`). `npm run ds:build` validates references and WCAG AA contrast ratios, then generates `src/design-system/styles/tokens.css`, `src/design-system/tokens.generated.ts` (typed runtime tokens for scripts, share cards, and `tint.ts`), and `src/design-system/manifest.json` (machine-readable inventory for agents).
- **Zero-dependency layered CSS (`src/design-system/styles/`):** pure CSS ordered via `@layer reset, tokens, base, layout, components, viz;` with two canonical breakpoints (`640px` and `1024px`). Zero `<style>` blocks exist in any `.astro` file, eliminating per-component Astro scoping overhead across ~15,000 static pages and ensuring 100% class parity between SSR Astro components and client-rendered DOM (`src/design-system/client.ts`).
- **Closed Astro primitives (`src/design-system/{primitives,components,viz}/`):** components accept typed union props (`variant`, `tone`, `size`, `gap`, `paint`) and forbid arbitrary `class` or `style` escape hatches.
- **Unified line chart system (`LineChart.astro`, `line-chart.ts`, `line-chart-client.ts`):** every fluid line chart in SSR Astro and client scripts composes one `.ds-lc` grid grammar, tokenized strokes/dashes/dots (`component.chart.*`), crisp 14px HTML axes (`seasonDateTicks` / `multiSeasonTicks`), 16px direct labels (`spreadLabels`), and circular-dot tooltips (`renderChartTip`), enforced by `npm run ds:check`.
- **Dev-only visual catalog (`/design-system/`):** `src/pages/[...devCatalog].astro` renders every token, state, and component live in `astro dev`, and emits zero pages in production builds (`import.meta.env.DEV`).

## Consequences

- Pages and domain components (`src/pages/`, `src/components/`) contain zero CSS, zero raw UI HTML primitives, zero inline `style=` attributes, and zero hardcoded color literals.
- Any new UI pattern must be added as a typed primitive or variant inside `src/design-system/` and registered via `npm run ds:build`.
- Every deploy gates on `src/design-system/enforce.test.ts` via `npm test`; violations fail fast with actionable error messages naming the replacement token or component.
