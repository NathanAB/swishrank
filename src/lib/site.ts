// Which version of the model the site publishes. src/lib/elo.ts PARAMS and EARLY read its SIGMA and early widening,
// and src/lib/inputs.ts siteInputs() its on-court, roster, learned-box and rookie settings, so switching the site to
// another version is this one line, plus the How it works page that src/lib/model-copy.test.ts holds to it.
import type { RookieRule, SeedDropRule } from "./elo.ts";
import type { LearnedBox, OnCourt } from "./inputs.ts";
import type { RosterRule } from "./roster-lineups.ts";
import { V9 } from "./v9.ts";

/** What the site prices with: a version's SIGMA, early widening (and optional both-teams-at-0 opening-game widening `widen0`), and the on-court, roster, learned-box, rookie and seed-drop settings its inputs read, if any. */
export type SiteVersion = { readonly sigma: number; readonly widen: number; readonly widen0?: number; readonly onCourt?: OnCourt; readonly roster?: RosterRule; readonly box?: LearnedBox; readonly rookie?: RookieRule; readonly seedDrop?: SeedDropRule };

/** Whether a version reads the play-by-play record (scripts/stints/): its on-court rating does, and so do box weights fitted to plus-minus. */
export const readsStints = (v: SiteVersion) => v.onCourt !== undefined || v.box !== undefined;

/** The version the site publishes: version 9 (src/lib/v9.ts). */
export const SITE: SiteVersion = V9;
