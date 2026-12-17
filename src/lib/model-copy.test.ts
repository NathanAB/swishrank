import { test } from "node:test";
import assert from "node:assert/strict";
import { EARLY, PARAMS } from "./elo.ts";
import { SITE } from "./site.ts";

// A tripwire, not a test of behaviour. src/pages/about.astro and the fine print of src/pages/record.astro describe the
// model in words that nothing checks: on 2026-11-12 the about page still said a win counts for more once the beaten
// team proves strong, a week after `opponents: "fixed"` ended that. When this fails, reread both pages against the
// new settings, fix what they say, and then record the new settings here.
test("the model's settings are the ones the How it works and Track record pages were last read against", () => {
  assert.equal(
    JSON.stringify({ PARAMS, EARLY, SITE }),
    '{"PARAMS":{"n0":96,"margin":{"kind":"power","q":0.5},"home":{"kind":"fixed","value":0.622},"seed":{"scale":5,"fade":120,"carry":0.7},"b2b":0.4,"players":{"a":0.08,"np":320,"halfLife":365,"rookieNp":40},"idle":"freeze","opponents":"fixed","sigma":3.332},"EARLY":{"games":5,"widen":1.31,"widen0":0.62},"SITE":{"box":{"a":0.24,"v7":{"posRidge":200000,"useRole":true,"halfLife":240,"pseudoMinutes":500,"ageCurve":{"vetFrom":9,"ridge":50000}}},"onCourt":{"ridge":3000,"halfLife":365,"boxPrior":1.5,"refitEvery":1,"weight":0.14},"rookie":{"rookieNp":320,"rookieTeamSoft":6},"seedDrop":{"open":3,"window":5,"threshold":0.6,"shift":0.7,"soft":2},"sigma":3.332,"widen":1.31,"widen0":0.62,"roster":{"fill":-0.45,"regularMissedMax":10,"phaseMinutes":true}}}',
    "The model's settings changed. Reread src/pages/about.astro and the fine print of src/pages/record.astro against them, then update this string.",
  );
});
