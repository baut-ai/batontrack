// The ui entry: tokens.json is the one source, the stylesheet names only its
// tokens, and the showcase draws every token and component.
import assert from "node:assert/strict";
import test from "node:test";

import { bp, renderShowcase, TOKENS, tokensCss, trackerStyle } from "./index.js";

const GROUPS = ["colour", "font", "size", "lineHeight", "weight", "tracking", "space", "radius", "shadow"];
const names = () => GROUPS.flatMap((g) => Object.keys(TOKENS[g])).filter((n) => n !== "sheet" && n !== "preconnect");

test("tokensCss declares every token once on :root, and the touch screen's control height", () => {
  for (const name of names()) assert.equal(tokensCss.split("--" + name + ":").length, 2, name);
  assert.match(tokensCss, /^:root\{color-scheme:dark;/);
  assert.match(tokensCss, /@media \(pointer:coarse\)\{:root\{--ctl:44px\}\}$/);
  assert.equal(TOKENS.touch.ctl, "32px");
});

test("the stylesheet reads no variable it does not set, and every token but a host's marks' is read", () => {
  const css = trackerStyle();
  const set = new Set([...css.matchAll(/(?:[{;])--([\w-]+):/g)].map((m) => m[1]));
  const read = new Set([...css.matchAll(/var\(--([\w-]+)/g)].map((m) => m[1]));
  const missing = [...read].filter((n) => !set.has(n));
  assert.deepEqual(missing, []);
  // The rest are a host's: the tones and sizes its own marks are drawn in (X6).
  assert.deepEqual(names().filter((n) => !read.has(n)).sort(), ["live", "live-ink", "ls-0_04", "sp-13", "warn-ink"]);
});

test("bp names a breakpoint of tokens.json and refuses any other", () => {
  assert.equal(bp("narrow"), "34rem");
  assert.equal(bp("wide"), "60rem");
  assert.throws(() => bp("huge"), /no breakpoint huge/);
});

test("the showcase draws every token by its variable and every component", () => {
  const html = renderShowcase({ base: "/b" });
  for (const name of names()) assert.ok(html.includes("var(--" + name + ")"), name);
  for (const part of ["badge", "chip", "button", "icon", "avatar", "card", "checklist", "link card", "verdict", "menu"]) {
    assert.ok(html.includes('<div class="section-label">' + part + "</div>"), part);
  }
  assert.match(html, /at \/b\/design\./);
});
