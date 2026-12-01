// Which version of the model the site publishes. src/lib/elo.ts PARAMS and EARLY read its SIGMA and early widening,
// and src/lib/inputs.ts siteInputs() its on-court, roster and learned-box settings, so switching the site to another
// version is this one line, plus the How it works page that src/lib/model-copy.test.ts holds to it. Each version's own
// record stays frozen where it is: V3 in src/lib/v3.ts, V4 in src/lib/v4.ts, V5 in src/lib/v5.ts, V6 in src/lib/v6.ts.
import type { LearnedBox, OnCourt } from "./inputs.ts";
import type { RosterRule } from "./roster-lineups.ts";
import { V6 } from "./v6.ts";

/** What the site prices with: a version's SIGMA and early widening, and the on-court, roster and learned-box settings its inputs read, if any. */
export type SiteVersion = { readonly sigma: number; readonly widen: number; readonly onCourt?: OnCourt; readonly roster?: RosterRule; readonly box?: LearnedBox };

/** Whether a version reads the play-by-play record (scripts/stints/): its on-court rating does, and so do box weights fitted to plus-minus. */
export const readsStints = (v: SiteVersion) => v.onCourt !== undefined || v.box !== undefined;

/** The version the site publishes: version 6 (src/lib/v6.ts). */
export const SITE: SiteVersion = V6;
