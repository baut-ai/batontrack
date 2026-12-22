// The tracker pages' shell: a document of its own with the stylesheet, a top
// bar with the host's way back, the nav and search, and the verdict a write
// left. Designed at 375 px and widened. The host's chrome gives the way back
// (`back`), what goes in the head (`head`), its rules (`css`) and its script.
import { escapeHtml } from "./escape.js";
import { trackerStyle } from "./style.js";

// The pages' own entries; a host's (h.nav, [{ id, path, title }]) follow them.
const NAV = [
  { id: "desk", path: "", title: "Desk" },
  { id: "board", path: "/board", title: "Board" },
];

// The Roadmap, after the board, unless the host turns it off (chrome.roadmap false).
const ROADMAP = { id: "roadmap", path: "/roadmap", title: "Roadmap" };

const ariaCurrent = (on) => (on ? ' aria-current="page"' : "");

const styles = new Map();
// The stylesheet with the host's rules, built once per set of rules.
function styleOf(css = "") {
  if (!styles.has(css)) styles.set(css, trackerStyle(css));
  return styles.get(css);
}

function back(h) {
  const b = h.chrome.back;
  return b ? '<a class="back" href="' + escapeHtml(b.href) + '">' + escapeHtml(b.text) + "</a>" : "";
}

// The viewer, a link to their account when the tracker keeps the accounts.
function whoAmI(viewer) {
  const text = escapeHtml(viewer.email || "") + " &middot; " + escapeHtml(viewer.level || "");
  return viewer.account ? '<a href="' + escapeHtml(viewer.account) + '">' + text + "</a>" : text;
}

// New is the owner's, and an action rather than a view: a button at the right
// of the bar, just before the search.
function renderTop(h, current, query) {
  const links = [...NAV, ...(h.roadmap ? [ROADMAP] : []), ...h.nav].map((item) => '<a href="' + escapeHtml(h.href(item.path) || "/") + '"' + ariaCurrent(item.id === current) + ">" + escapeHtml(item.title) + "</a>");
  const create = h.owner ? '<a class="btn primary new" href="' + escapeHtml(h.href("/new")) + '"' + ariaCurrent(current === "new") + ">+ New</a>" : "";
  return (
    '<header class="app-top"><nav class="nav" aria-label="Tracker">' + back(h) + links.join("") + "</nav>" +
    '<div class="top-tools">' + create +
    '<form class="search" method="get" action="' + escapeHtml(h.href("/search")) + '" role="search">' +
    '<input type="search" id="tracker-search" name="q" aria-label="' + escapeHtml(h.text.searchLabel) + '" placeholder="' + escapeHtml(h.text.searchPlaceholder) +
    '" value="' + escapeHtml(query || "") + '">' +
    "</form></div>" +
    '<span class="who-am-i">' + whoAmI(h.viewer) + "</span></header>"
  );
}

/** The verdict a write left: the tracker's text unchanged, its rule and what went through before it. */
export function renderVerdict(verdict) {
  if (!verdict || !verdict.text) return "";
  const rule = verdict.rule ? '<span class="rule">' + escapeHtml(verdict.rule) + "</span>" : "";
  const done = Array.isArray(verdict.done) && verdict.done.length ? '<span class="rule">went through: ' + escapeHtml(verdict.done.join(", ")) + "</span>" : "";
  return '<div class="verdict' + (verdict.ok ? "" : " bad") + '" role="status">' + rule + done + "<span>" + escapeHtml(verdict.text) + "</span></div>";
}

/** A whole tracker page. props: { title, current, verdict, query, body }. */
export function renderTrackerPage(h, { title, current = null, verdict = null, query = "", body }) {
  const script = h.chrome.script ? '<script src="' + escapeHtml(h.chrome.script) + '" defer></' + "script>" : "";
  return (
    "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">" +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="robots" content="noindex">' + (h.chrome.head || "") +
    "<title>" + escapeHtml(title + " · Tracker") + "</title><style>" + styleOf(h.chrome.css) + "</style></head><body>" +
    renderTop(h, current, query) +
    '<div class="tk-main">' + renderVerdict(verdict) + body + "</div>" + script +
    "</body></html>"
  );
}

/** A tracker page that only says why it has nothing to show. */
export function renderTrackerError(h, props, message) {
  return renderTrackerPage(h, { ...props, body: '<p class="empty">' + escapeHtml(message) + "</p>" });
}
