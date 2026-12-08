import { test } from "node:test";
import assert from "node:assert/strict";
import { worth } from "./margin.ts";

test("names how many times a 1-point win a wider win counts, with diminishing returns for blowouts", () => {
  // Under the square-root margin curve sqrt(m + 3), an 11-point win is sqrt(14)/sqrt(4) ≈ 1.9x a 1-point win.
  assert.deepEqual(worth(11), [
    "An 11-point win counts ",
    "1.9 times",
    " as much as a 1-point win.",
  ]);
  assert.equal(worth(1).join(""), "A 1-point win is the least a win counts.");
});
