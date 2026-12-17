import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DS_TOKENS } from "../design-system/tokens.generated.ts";
import {
  SURFACE,
  TEAM_COLOURS,
  coloursOf,
  curateColours,
  distinctLines,
  gameColours,
  gamePaint,
  gamePaintHex,
  lineColor,
  teamPaint,
  tintStyles,
} from "./tint.ts";

const lum = (hex: string) => {
  const h = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test("a team draws in its exact primary colour where it shows clearly: the Celtics' green", () => {
  const celtics = { name: "Boston Celtics", short: "Celtics", color: "00994f", alternateColor: "d8dce0" };
  assert.deepEqual(tintStyles({ BOS: celtics }), { BOS: "--tint: #00994f" });
});

test("a primary too dark to show draws as a lighter shade of itself, not the alternate", () => {
  assert.equal(lineColor({ color: "4e008e", alternateColor: "79a3dc" }), "#8900f9");
  assert.equal(lineColor({ color: "1d428a", alternateColor: "f58426" }), "#295dc3");
  assert.equal(lineColor({ color: "98002e", alternateColor: "000000" }), "#c6003c");
});

test("a neutral dark primary gives way to its light alternate on charts: Nets white and Spurs silver", () => {
  assert.equal(lineColor(TEAM_COLOURS.BKN), "#e8eaee");
  assert.equal(lineColor(TEAM_COLOURS.SA), "#b8c2ca");
});

test("the surface tint.ts reads against matches semantic.color.bg.surface in tokens.json", () => {
  assert.equal(`#${SURFACE}`, DS_TOKENS.color.bgSurface);
});

test("a past season draws each franchise in this season's colours, and keeps its own for a team gone since", () => {
  const team = (name: string, color: string) => ({ name, short: name, color, alternateColor: "1d428a" });
  const past = { GS: team("Warriors 2022", "1d428a"), SEA: team("SuperSonics", "00653a") };
  const out = coloursOf(past, { GS: team("Warriors", "fdb927") });
  assert.deepEqual([out.GS.name, out.GS.color, out.SEA.color], ["Warriors 2022", "fdb927", "00653a"]);
});

test("curateColours applies curated colours to all 30 current teams and preserves defunct franchises", () => {
  const current = JSON.parse(readFileSync(new URL("../data/games/2026-27.json", import.meta.url), "utf8")) as {
    teams: Record<string, { name: string; short: string; color: string; alternateColor: string }>;
  };
  const withSea = { ...current.teams, SEA: { name: "Seattle SuperSonics", short: "SuperSonics", color: "00653a", alternateColor: "ffc200" } };
  const curated = curateColours(withSea);
  for (const abbr of Object.keys(current.teams)) {
    assert.ok(abbr in TEAM_COLOURS, `missing curated colour for ${abbr}`);
    assert.equal(curated[abbr].color, TEAM_COLOURS[abbr].color);
    assert.equal(curated[abbr].alternateColor, TEAM_COLOURS[abbr].alternateColor);
  }
  assert.equal(curated.SEA.color, "00653a");
  // Every current NBA franchise gets a distinct chart line colour.
  const lines = new Set(Object.keys(current.teams).map((a) => lineColor(curated[a])));
  assert.equal(lines.size, Object.keys(current.teams).length);
});

test("gameColours stays primary-first so gold, orange, teal, and lime are kept unless teams collide", () => {
  // Warriors keep gold vs Raptors red; Hornets keep teal vs Blazers red; Knicks keep orange vs Wizards red.
  assert.deepEqual(gameColours(TEAM_COLOURS.GS, TEAM_COLOURS.TOR), [TEAM_COLOURS.GS.color, TEAM_COLOURS.TOR.color]);
  assert.deepEqual(gameColours(TEAM_COLOURS.POR, TEAM_COLOURS.CHA), [TEAM_COLOURS.POR.color, TEAM_COLOURS.CHA.color]);
  assert.deepEqual(gameColours(TEAM_COLOURS.NY, TEAM_COLOURS.WSH), [TEAM_COLOURS.NY.color, TEAM_COLOURS.WSH.color]);
  // Colliding blues split: away switches first (DAL takes silver vs PHI blue).
  assert.deepEqual(gameColours(TEAM_COLOURS.DAL, TEAM_COLOURS.PHI), [TEAM_COLOURS.DAL.alternateColor, TEAM_COLOURS.PHI.color]);
  // Colliding golds split: DEN switches to navy vs GS gold.
  assert.deepEqual(gameColours(TEAM_COLOURS.DEN, TEAM_COLOURS.GS), [TEAM_COLOURS.DEN.alternateColor, TEAM_COLOURS.GS.color]);
  // Nets charcoal and Spurs silver stay distinct without flipping.
  assert.deepEqual(gameColours(TEAM_COLOURS.BKN, TEAM_COLOURS.SA), [TEAM_COLOURS.BKN.color, TEAM_COLOURS.SA.color]);
});

test("every team's bar fill passes WCAG AA for secondary text and Nets charcoal lifts cleanly off the card surface", () => {
  for (const [abbr, pair] of Object.entries(TEAM_COLOURS)) {
    const [paint] = gamePaintHex(pair, TEAM_COLOURS.BOS);
    assert.ok(
      contrast(paint.fill, DS_TOKENS.color.textSecondary) >= 4.5,
      `${abbr} fill ${paint.fill} has low contrast against ${DS_TOKENS.color.textSecondary}`,
    );
    assert.ok(
      contrast(paint.fill, DS_TOKENS.color.textPrimary) >= 7.0,
      `${abbr} fill ${paint.fill} has low contrast against ${DS_TOKENS.color.textPrimary}`,
    );
  }
  const [nets, spurs] = gamePaintHex(TEAM_COLOURS.BKN, TEAM_COLOURS.SA);
  assert.ok(contrast(nets.fill, DS_TOKENS.color.bgSurface) >= 1.3, `Nets fill ${nets.fill} melts into card surface`);
  assert.notEqual(nets.fill, spurs.fill);
  assert.match(teamPaint(TEAM_COLOURS.GS), /^--fill: oklch\(.+\); --tint: oklch\(.+\)$/);
  assert.equal(gamePaint(TEAM_COLOURS.GS, TEAM_COLOURS.TOR)[0], teamPaint(TEAM_COLOURS.GS));
});

test("several teams drawn together keep their own colours unless two would read as one, using lightened dark alternates", () => {
  assert.deepEqual(distinctLines([TEAM_COLOURS.OKC, TEAM_COLOURS.SA]), [lineColor(TEAM_COLOURS.OKC), lineColor(TEAM_COLOURS.SA)]);
  // GS and DEN share bright gold primaries; one switches to its lightened navy alternate with >= 3:1 contrast against the dark surface.
  const picks = distinctLines([TEAM_COLOURS.BOS, TEAM_COLOURS.GS, TEAM_COLOURS.DEN, TEAM_COLOURS.SA]);
  assert.equal(picks[0], lineColor(TEAM_COLOURS.BOS));
  assert.equal(picks[3], lineColor(TEAM_COLOURS.SA));
  assert.notEqual(picks[1], picks[2]);
  const switched = picks[1] === lineColor(TEAM_COLOURS.GS) ? picks[2] : picks[1];
  assert.ok(contrast(switched, `#${SURFACE}`) >= 3, `switched alternate ${switched} must stay legible`);
});
