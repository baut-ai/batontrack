// The tracker pages' small marks, shared by every page: status and flag
// badges, the five priority icons, avatars, label and epic chips, a key's
// link, and a host's marks as badges. Rendering only; every value escaped here.
import { escapeHtml } from "./escape.js";
import { epicTone } from "./model.js";

/** An issue's key as a link to its page. */
export function keyLink(h, key) {
  return '<a class="key" href="' + h.issueHref(key) + '">' + escapeHtml(key) + "</a>";
}

/** A link over its whole card or row: the card opens the issue from anywhere in it. */
export function cover(h, key) {
  return '<a class="cover" href="' + h.issueHref(key) + '" aria-label="' + escapeHtml(key) + '"></a>';
}

export const statusClass = (status) => "s-" + String(status || "").toLowerCase().replace(/[^a-z]+/g, "-");

export function statusBadge(status) {
  return '<span class="badge ' + statusClass(status) + '">' + escapeHtml(status) + "</span>";
}

export function flagBadge(h, flag, { long = false } = {}) {
  if (!flag) return "";
  const text = long ? "Flagged by " + (flag.by || "?") + ", " + h.time(flag.at) : "Flagged";
  return '<span class="badge flag">' + escapeHtml(text) + "</span>";
}

/** A host's tag (marks.tags) as a badge: its kind's tone and label, its title. */
export function tagBadge(h, tag) {
  const kind = h.kind(tag.kind);
  return '<span class="badge ' + escapeHtml(kind.tone) + '"' + (tag.title ? ' title="' + escapeHtml(tag.title) + '"' : "") + ">" + escapeHtml(tag.text || kind.label) + "</span>";
}

/** Every tag of a row as badges; "" for none. */
export const tagBadges = (h, tags) => (tags || []).map((t) => tagBadge(h, t)).join("");

// The priority icons: chevrons up for High and Highest, two bars for Medium,
// chevrons down for Low and Lowest. Colour from the p-* tokens.
const UP = '<path d="M3 10.5 8 5.5l5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>';
const DOWN = '<path d="M3 5.5 8 10.5l5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>';
const twice = (path) => '<g transform="translate(0,-2.5)">' + path + '</g><g transform="translate(0,2.5)">' + path + "</g>";
const PRIORITY_PATHS = {
  Highest: twice(UP),
  High: UP,
  Medium: '<path d="M3 6h10M3 10h10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  Low: DOWN,
  Lowest: twice(DOWN),
};

/** The priority's icon, with its name beside it unless `iconOnly`. */
export function priority(name, { iconOnly = false } = {}) {
  const path = PRIORITY_PATHS[name];
  if (!path) return '<span class="prio">' + escapeHtml(name || "") + "</span>";
  const label = iconOnly ? ' role="img" aria-label="' + escapeHtml(name) + '"' : "";
  return (
    '<span class="prio p-' + name.toLowerCase() + '" title="' + escapeHtml(name) + '"' + label + '><svg viewBox="0 0 16 16" aria-hidden="true">' + path + "</svg>" +
    (iconOnly ? "" : escapeHtml(name)) + "</span>"
  );
}

/** An actor's avatar: the host's picture when it has one (ui.avatar), else a letter. */
export function avatar(h, actor, { large = false } = {}) {
  const name = String(actor || "?");
  const size = large ? " lg" : "";
  const src = h.avatarUrl(name);
  if (src) return '<img class="ava' + size + '" src="' + escapeHtml(src) + '" alt="" title="' + escapeHtml(name) + '" loading="lazy">';
  return '<span class="mono-av' + size + '" title="' + escapeHtml(name) + '" aria-hidden="true">' + escapeHtml(name.slice(0, 1)) + "</span>";
}

export function who(h, actor) {
  if (!actor) return '<span class="who faint">unassigned</span>';
  return '<span class="who">' + avatar(h, actor) + escapeHtml(actor) + "</span>";
}

export function labelChip(label) {
  return '<span class="label">' + escapeHtml(label) + "</span>";
}

/**
 * An issue's labels, led by a "your review" chip when the viewer reviews it
 * and it is in review: the reviewer is a field, and that is the one value of
 * it a card or a row calls out.
 */
export function labelChips(h, labels, { reviewer = null, status = "" } = {}) {
  const turn = h.isYourTurn(reviewer, status) ? '<span class="label you">your review</span>' : "";
  if (!turn && (!labels || !labels.length)) return "";
  return '<span class="labels">' + turn + (labels || []).map(labelChip).join("") + "</span>";
}

/**
 * A board card's label row: the labels, then the reviewer as an `rvwr-<id>`
 * chip at the right edge; the viewer's own also carries `rvwr-<id>` as a class, for a host to draw.
 */
export function cardLabels(h, labels, reviewer) {
  const mine = (labels || []).map(labelChip).join("");
  if (!mine && !reviewer) return "";
  const tone = reviewer && reviewer === h.me ? " rvwr-" + escapeHtml(reviewer) : "";
  const chip = reviewer ? '<span class="label rvwr' + tone + '" title="Reviewer: ' + escapeHtml(reviewer) + '">rvwr-' + escapeHtml(reviewer) + "</span>" : "";
  return '<span class="labels">' + mine + chip + "</span>";
}

/** An epic as a coloured chip: its key, and its summary when known. */
export function epicChip(key, summary) {
  if (!key) return "";
  return (
    '<span class="epic ec' + epicTone(key) + '" title="' + escapeHtml(key + (summary ? " · " + summary : "")) + '"><span>' +
    escapeHtml(summary ? key + " · " + summary : key) + "</span></span>"
  );
}
