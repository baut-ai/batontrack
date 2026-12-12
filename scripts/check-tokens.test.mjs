// The token check's cases: what it refuses and what it lets pass.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { findingsInSource, stringsOf } from "./check-tokens.mjs";

const rules = (source) => findingsInSource(source).map((f) => f.rule + " " + f.text);

test("colour literals are refused: hex, colour functions, named colours, SVG paints", () => {
  assert.deepEqual(rules('const A = ".a{color:#fff}";'), ["colour #fff"]);
  assert.deepEqual(rules('const A = ".a{background:#0f1116cc}";'), ["colour #0f1116cc"]);
  assert.deepEqual(rules('const A = ".a{box-shadow:0 0 0 var(--sp-1) rgba(0,0,0,.4)}";'), ["colour rgba("]);
  assert.deepEqual(rules('const A = ".a{color:hsl(10 20% 30%)}";'), ["colour hsl("]);
  assert.deepEqual(rules('const A = ".a{border:var(--sp-1) solid red}";'), ["colour border:red"]);
  assert.deepEqual(rules("const A = '<circle fill=\"white\"/>';"), ["colour fill=white"]);
});

test("lengths other than 0 are refused, in rules, media queries and inline styles", () => {
  assert.deepEqual(rules('const A = ".a{padding:8px 0}";'), ["length 8px"]);
  assert.deepEqual(rules('const A = ".a{font-size:.8125rem}";'), ["length .8125rem"]);
  assert.deepEqual(rules('const A = ".a{letter-spacing:-.01em}";'), ["length -.01em"]);
  assert.deepEqual(rules('const A = "@media (max-width:34rem){.a{display:none}}";'), ["length 34rem"]);
  assert.deepEqual(rules("const A = '<p style=\"margin-top:12px\">';"), ["length 12px"]);
});

test("font families are refused: a family value, a quoted name, a generic family", () => {
  assert.deepEqual(rules('const A = ".a{font-family:Arial}";'), ["font font-family:Arial"]);
  assert.deepEqual(rules('const A = ".a{font:var(--fs-13) monospace}";'), ["font font:var(--fs-13) monospace"]);
  assert.deepEqual(rules("const A = \":root{--ui:'Plex',sans-serif}\";"), ["font --ui:'Plex',sans-serif"]);
});

test("tokens, transparent, currentColor, percentages, unitless numbers, keywords and calc over variables pass", () => {
  const source = [
    'const A = ".a{color:var(--text);background:transparent;fill:currentColor;width:100%;line-height:1.5}";',
    'const B = ".b{margin:0;padding:0px;font:var(--w-500) var(--fs-13) var(--ui);font-family:var(--mono)}";',
    'const C = ".c{top:calc(100% + var(--sp-4));max-width:calc(100vw - var(--sp-32));z-index:5;opacity:.5}";',
    "const D = \"@media (max-width:\" + bp(\"narrow\") + \"){.d{display:none}}\";",
    "const E = '<a href=\"#comments\">&#8230;</a><span class=\"badge s-done\">done</span>';",
    'const F = ".f{border:var(--sp-1) solid color-mix(in srgb,var(--ok) 35%,transparent)}";',
    "const G = '<span style=\"font-family:' + variable(name) + '\">';",
  ].join("\n");
  assert.deepEqual(rules(source), []);
});

test("comments are not read; a template's substitutions are code, their strings are strings", () => {
  assert.deepEqual(rules("// padding:8px #fff\n/* color:red */ const A = 1;"), []);
  assert.deepEqual(rules("const A = `<p>${x ? \"a\" : \"b\"}</p>`;"), []);
  assert.deepEqual(rules("const A = `<p style=\"${y}\">${z ? \".a{padding:8px}\" : \"\"}</p>`;"), ["length 8px"]);
  assert.deepEqual(stringsOf('const A = "x";\nconst B = "y";').map((s) => s.line), [1, 2]);
});

test("the package's ui/ holds no literal: the live run reports 0", () => {
  const script = fileURLToPath(new URL("./check-tokens.mjs", import.meta.url));
  const out = execFileSync(process.execPath, [script], { encoding: "utf8" });
  assert.match(out, /, 0 findings\n$/);
});
