// The showcase: one page that draws every design token
// and every component of the tracker's pages from the same stylesheet the
// pages use, served at <base>/design and written to a file by
// `npm run showcase`. A token is drawn by its variable, never by its value, so
// the page is what tokens.json says.
import { trackerStyle } from "./style.js";
import { fontsHead, TOKENS } from "./tokens.js";

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const variable = (name) => "var(--" + name + ")";
const caption = (name, value) => '<span class="key">--' + escapeHtml(name) + '</span> <span class="dim">' + escapeHtml(value) + "</span>";

// One row per token of a group: its name, its value and a sample drawn with it.
const SAMPLES = {
  colour: (name) => '<span class="sw-chip" style="background:' + variable(name) + '"></span>',
  font: (name) => '<span style="font-family:' + variable(name) + '">The quick brown fox, 0123456789</span>',
  size: (name) => '<span style="font-size:' + variable(name) + '">Aa Bb Cc</span>',
  lineHeight: (name) => '<span class="sw-lines" style="line-height:' + variable(name) + '">two lines<br>of text</span>',
  weight: (name) => '<span style="font-weight:' + variable(name) + '">Aa Bb Cc</span>',
  tracking: (name) => '<span style="letter-spacing:' + variable(name) + '">LETTER SPACING</span>',
  space: (name) => '<span class="sw-bar" style="width:' + variable(name) + '"></span>',
  radius: (name) => '<span class="sw-box" style="border-radius:' + variable(name) + '"></span>',
  shadow: (name) => '<span class="sw-box" style="box-shadow:' + variable(name) + '"></span>',
};
const GROUPS = Object.keys(SAMPLES);
const SHEETS = new Set(["sheet", "preconnect"]);

function tokenGroup(group) {
  const rows = Object.entries(TOKENS[group]).filter(([name]) => !SHEETS.has(name))
    .map(([name, value]) => '<li class="sw-row">' + SAMPLES[group](name) + caption(name, value) + "</li>");
  return '<div class="section-label">' + escapeHtml(group) + '<span class="count">' + rows.length + "</span></div><ul class=\"sw-list\">" + rows.join("") + "</ul>";
}

function plainGroup(group) {
  const rows = Object.entries(TOKENS[group]).map(([name, value]) =>
    '<li class="sw-row"><span class="key">' + escapeHtml(group) + "." + escapeHtml(name) + '</span> <span class="dim">' + escapeHtml(value) + "</span></li>");
  return '<div class="section-label">' + escapeHtml(group) + '<span class="count">' + rows.length + "</span></div><ul class=\"sw-list\">" + rows.join("") + "</ul>";
}

const MEDIUM = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 6h10M3 10h10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const UP = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 10.5 8 5.5l5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const DOWN = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 5.5 8 10.5l5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

// Every component the pages draw, in the markup the pages give it.
const COMPONENTS = [
  ["badge", ["selected", "in-progress", "in-review", "qa", "done"].map((s) => '<span class="badge s-' + s + '">' + s.replace("-", " ") + "</span>").join(" ")],
  ["chip", '<div class="chips"><label class="chip"><input type="checkbox" checked><span>a-label</span><span class="x" aria-label="Remove a-label">&times;</span></label></div>'],
  ["label", '<span class="labels"><span class="label">a-label</span> <span class="label you">your review</span></span>'],
  ["button", '<div class="btnrow"><a class="btn primary" href="#">Primary</a> <a class="btn" href="#">Plain</a> <a class="btn quiet" href="#">Quiet</a></div>'],
  ["icon", '<span class="prio p-high" title="High">' + UP + 'High</span> <span class="prio p-medium" title="Medium">' + MEDIUM + 'Medium</span> <span class="prio p-low" title="Low">' + DOWN + "Low</span>"],
  ["avatar", '<span class="who"><span class="mono-av">a</span>actor</span> <span class="avatars"><a href="#" title="one"><span class="mono-av">o</span></a><a href="#" title="two" aria-current="page"><span class="mono-av">t</span></a></span>'],
  ["card", '<div class="card"><a class="cover" href="#" aria-label="t1"></a><div class="t">A task on the board</div><div class="foot"><span class="key">t1</span></div></div>'],
  ["checklist", '<form class="check"><ul><li><label><input type="checkbox" checked><span>A step done</span></label></li><li><label><input type="checkbox"><span>A step to do</span></label></li></ul></form>'],
  ["link card", '<div class="links"><div class="lcard"><a class="cover" href="#" aria-label="t2"></a><span class="rel">Blocks</span><span class="key">t2</span><span class="sum">The task it blocks</span><span class="badge s-selected">Selected</span></div></div>'],
  ["verdict", '<div class="verdict" role="status"><span>The write went through.</span></div><div class="verdict bad" role="status"><span class="rule">K3</span><span>A refusal, in the tracker&#39;s words.</span></div>'],
  ["menu", '<details class="menu" open><summary class="btn quiet">Move <span class="caret">&#9660;</span></summary><div class="menu-list"><button type="button">In Progress</button><button type="button">In Review</button></div></details>'],
];

// The showcase's own layout, in tokens like the rest.
const SHOWCASE_STYLE =
  ".sw-list{list-style:none;margin:0;padding:0;display:grid;gap:var(--sp-6)}" +
  ".sw-row{display:flex;align-items:center;gap:var(--sp-12);flex-wrap:wrap}" +
  ".sw-chip{width:var(--sp-26);height:var(--sp-26);border-radius:var(--radius-s);border:var(--sp-1) solid var(--line)}" +
  ".sw-bar{display:inline-block;height:var(--sp-8);background:var(--accent);border-radius:var(--radius-2)}" +
  ".sw-box{display:inline-block;width:var(--sp-48);height:var(--sp-30);background:var(--card);border:var(--sp-1) solid var(--line)}" +
  ".sw-lines{display:inline-block;background:var(--surface)}" +
  ".sw-component{display:flex;flex-wrap:wrap;align-items:flex-start;gap:var(--sp-8);padding:var(--sp-12);background:var(--surface);border:var(--sp-1) solid var(--line-soft);border-radius:var(--radius);position:relative}" +
  ".sw-component>.verdict,.sw-component>form,.sw-component>.links,.sw-component>.card{flex:1 1 100%}" +
  ".sw-component:has(.menu[open]){padding-bottom:calc(var(--sp-84) * 1.5)}";

/** The showcase page, whole. `base` is where the tracker is served, for the page's own address. */
export function renderShowcase({ base = "" } = {}) {
  const tokens = GROUPS.map(tokenGroup).join("") + plainGroup("breakpoint") + plainGroup("touch");
  const components = COMPONENTS.map(([name, html]) => '<div class="section-label">' + escapeHtml(name) + '</div><div class="sw-component">' + html + "</div>").join("");
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="robots" content="noindex">' + fontsHead + "<title>Design · Tracker</title><style>" + trackerStyle(SHOWCASE_STYLE) + "</style></head><body>" +
    '<div class="tk-main"><h1>Design</h1><p class="dim">Every token and component of the tracker&#39;s pages, at ' + escapeHtml(base) + "/design.</p>" +
    tokens + components + "</div></body></html>"
  );
}
