# Visual restraint: UI, charts, and infographics

LLM defaults optimize for _addition_—filling blank canvas with borders, badges, subtitles, glows, and explanatory captions until a layout looks busy. Human editorial design optimizes for _subtraction_: every word and mark must carry a unique fact, or be removed.

This standard governs every visual artifact in this repository: Astro pages and components, `src/pages/share/` cards, social charts, infographics, and banners.

## The core test

For every text string and every non-data shape on the screen or canvas, ask:

> **If this is deleted, does the viewer lose a required fact they cannot read from the title, axes, or plotted data?**

If the answer is no, delete it. Empty space is breathing room, not a defect to fill.

## Hard rules

### 1. One fact, once

- Never repeat the title in a subtitle. Omit subtitles by default; add one only for a required qualifier (sample floor, date span, methodology) that cannot fit in the title or surrounding post.
- Never add floating captions that narrate what the line or bars already show (for example, writing `"468 straight games · 0 threes"` over a line already sitting on `0` from 2019 to 2026).
- Never stack KPI summary strips or recap boxes that duplicate values already plotted on the chart.
- Never put two brand marks on one graphic. Use either the `SWISHRANK` lockup or `swishrank.com` in one corner, never both.

### 2. Flat canvas, zero decorative chrome

- **Zero decorative effects:** no glowing halos, translucent aura rings around dots, radial glows, ambient blobs, background gradients, or drop shadows.
- **Zero AI-SaaS filler:** no status-dot pills (`● live`, `● swishrank.com`), marketing badges (`100% FREE`, `NO LOGIN`, `REAL-TIME`), eyebrow tags, sparkle/rocket/checkmark icons, or greeting blurbs.
- **Zero nested boxes:** place charts, tables, and lists directly on the canvas surface using spacing and alignment. Do not wrap a single chart inside a bordered card, and never nest bordered cards inside bordered cards.
- **Zero chart junk:** no bordered callout boxes, dashed annotation brackets, decorative arrows, vertical gridlines (except a single meaningful reference line such as a league average), or accent-colored axis ticks.
- **Restrained color:** ground + muted ink + one primary data color (two only for a real contrast or team tints). Never color text, dots, or numbers orange purely for visual flair.

### 3. Element budget for charts & infographics

Default ceilings for any standalone graphic (exceed only when the data strictly requires it):

- **Title:** 1 short, plain factual line.
- **Subtitle:** 0 lines by default (1 max, strictly for a necessary qualifier).
- **Direct annotations:** 0 to 2 max, borderless plain text only. If the shape speaks for itself, use 0.
- **Brand mark:** 1 corner only.
- **Footer / source line:** 0 lines unless external attribution is required.
- **Summary cards / sidebars / legend boxes:** 0. Label series directly when possible.

### 4. Restraint in site UI

- Do not add unrequested intro paragraphs, "How it works" callouts, summary stat tiles, helper captions, or decorative icons to pages or components.
- Match the bare editorial restraint of `src/pages/share/[image].png.ts` (`seasonOrTeamCard`): brand lockup, heading, one factual line, and the bare plot directly on the surface.

## Mandatory subtraction pass (before showing work)

Before presenting any rendered graphic, share card, infographic, or UI change to the user, inspect the rendered PNG or screenshot and execute both passes:

1. **Text pass:** List every distinct text string visible on the canvas. Delete every string that restates another string, narrates the obvious visual shape, adds marketing fluff, or repeats the brand mark.
2. **Chrome pass:** List every border, box, pill, dot, halo, shadow, icon, arrow, and line that does not directly encode data. Delete every one that is not strictly required to read the data.

If either pass finds an item to cut, remove it and re-render before showing the result. Never hand the user a cluttered first draft and wait to be told to clean it up.

## Reusable social templates

Prefer the repo's templated card generator (`scripts/social-card.ts`, shared kit in `scripts/social/kit.ts`) over one-off scripts so recurring post formats stay visually consistent and mobile-legible:

- **Games slate (`games`):** `npm run card -- games --title "NBA Cup Quarterfinals · Dec 5" --out ~/Downloads/cup.png` (one `#141418` game card per matchup on `#0d0d10`, game-page proportional split bars using `gameColours()`, and per-game `INJURY / STATUS / IMPACT` rows).
- **Weekly 1–30 power rankings (`rankings`):** `npm run card -- rankings` (posted Monday mornings `~9:30 AM ET`; unnamed 7-day rank-move triangles left of `#`, diverging rating bars around `1000 AVG` with direct labels, and `7D` rating change — or `--right spark` / `--right playoffs`).
- **Player rank trajectory (`player-rank`):** `npm run card -- player-rank --player "Cam Spencer"` (single-season inverted rank curve with start/end rank and spots gained/lost, cached in `.cache/cards/`).
- **Team rotation impact (`team-rotation`):** `npm run card -- team-rotation --team MEM` (diverging horizontal bars of win % added per game around `0%`, with `--highlight top|none|<name>`). Add new recurring post formats as templates under `scripts/social/templates/`.
