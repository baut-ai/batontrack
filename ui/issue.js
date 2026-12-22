// The issue page. Three blocks: the task card (key, status, title, the action row, the flag's
// bar, then the description, checklist and an epic's children as zones), the
// side panel (details, links, the field editor and history, each a card), and
// the comments, one card each, with the comment box. On a phone they stack in
// that order. The controls are controls.js's. A host's block for the issue
// (marks.bar) goes under the flag's bar.
import { checklistLabel, renderList } from "./board.js";
import {
  renderAckButton, renderActions, renderAddLink, renderChecklistForm, renderClearFlag, renderComposer, renderEditForm, renderUnlink, renderWaivedItem, unseenIds,
} from "./controls.js";
import { escapeHtml } from "./escape.js";
import { renderMarkdown } from "./markdown.js";
import { childrenByStatus } from "./model.js";
import { renderTrackerPage } from "./page.js";
import { avatar, cover, epicChip, keyLink, labelChips, priority, statusBadge, statusClass, who } from "./parts.js";

// The zones' icons, 16 px line drawings (stroke from the stylesheet).
const ICONS = {
  Description: "M3 4h10M3 8h10M3 12h6",
  Checklist: "M2.5 4.5l1.5 1.5 3-3M2.5 11l1.5 1.5 3-3M9.5 4.5h4M9.5 11h4",
  Children: "M3 3v9.5h3M3 8h3M8.5 3.5h4.5M8.5 8h4.5M8.5 12.5h4.5",
};
const FLAG_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 14V2.5M3 3h8.5l-1.8 3 1.8 3H3"/></svg>';

const label = (title, count) =>
  '<div class="section-label">' + (ICONS[title] ? '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="' + ICONS[title] + '"/></svg>' : "") +
  escapeHtml(title) + (count !== undefined ? ' <span class="count">' + escapeHtml(count) + "</span>" : "") + "</div>";

/** A zone of the task card: its title, then its body, a line above. */
export const zone = (title, count, body) => '<div class="zone">' + label(title, count) + body + "</div>";

function renderHead(h, issue, owner) {
  return (
    '<div class="head"><div class="line"><span class="key">' + escapeHtml(issue.key) + "</span>" +
    (issue.kind === "epic" ? '<span class="label">epic</span>' : "") + statusBadge(issue.status) +
    (issue.resolution ? '<span class="label">' + escapeHtml(issue.resolution) + "</span>" : "") +
    (issue.legacy_key ? '<span class="was">was ' + escapeHtml(issue.legacy_key) + "</span>" : "") + "</div>" +
    '<h1 class="title">' + escapeHtml(issue.summary) + "</h1>" +
    (owner ? renderActions(h, issue) : "") + "</div>"
  );
}

// The flag as a bar across the card: who flagged it and when, and Clear flag for the owner.
function renderFlag(h, issue, owner) {
  if (!issue.flag) return "";
  return (
    '<div class="flagbar" role="status">' + FLAG_ICON + "<span><b>Flagged by " + escapeHtml(issue.flag.by || "?") + "</b> &middot; " +
    h.when(issue.flag.at) + "</span>" + (owner ? renderClearFlag(h, issue) : "") + "</div>"
  );
}

function renderDetails(h, issue, epicName) {
  const row = (title, value) => (value ? "<dt>" + escapeHtml(title) + "</dt><dd>" + value + "</dd>" : "");
  return (
    '<section class="side">' + label("Details") + '<dl class="fields">' +
    (issue.kind === "task" ? row("Assignee", who(h, issue.assignee)) + row("Reviewer", issue.reviewer ? who(h, issue.reviewer) : "") : "") +
    row("Priority", priority(issue.priority)) +
    (issue.epic ? row("Epic", '<a href="' + h.issueHref(issue.epic) + '" style="text-decoration:none">' + epicChip(issue.epic, epicName) + "</a>") : "") +
    row("Project", issue.project ? '<a href="' + escapeHtml(h.href("/board?project=" + encodeURIComponent(issue.project))) + '">' + escapeHtml(issue.project) + "</a>" : "") +
    row("Labels", labelChips(h, issue.labels, issue)) +
    row("Created", who(h, issue.created_by) + ' <span class="faint">' + h.when(issue.created_at) + "</span>") +
    row("Start", issue.start_at ? escapeHtml(issue.start_at) : "") +
    "</dl></section>"
  );
}

function renderDescription(issue) {
  const html = renderMarkdown(issue.description);
  return zone("Description", undefined, html ? '<div class="prose">' + html + "</div>" : '<p class="faint">No description.</p>');
}

/** A viewer's checklist, and the archive's: the items and their state, no box to tick. */
export function renderChecklistRead(items) {
  return (
    '<div class="check"><ul>' +
    items.map((item) => item.state === "waived" ? renderWaivedItem(item)
      : '<li><span class="state">' + (item.state === "done" ? "&#10003;" : "&#9675;") + "</span><span>" + escapeHtml(item.text) + "</span></li>").join("") +
    "</ul></div>"
  );
}

// The count reads done, waived and open apart; the bar is the share done, so a waiver does not fill it.
function renderChecklist(h, issue, owner) {
  const items = issue.checklist || [];
  if (!items.length) return "";
  const count = (state) => items.filter((i) => i.state === state).length;
  const done = count("done");
  const pct = Math.round((done / items.length) * 100);
  return zone(
    "Checklist",
    checklistLabel({ done, waived: count("waived"), total: items.length }),
    '<div class="progress-row"><div class="progress"><i style="width:' + pct + '%"></i></div><span class="pct">' + pct + "%</span></div>" +
      (owner ? renderChecklistForm(h, issue) : renderChecklistRead(items)),
  );
}

// A linked issue as a card: the relation, key, summary when read, status
// badge, and the owner's Remove of the pair as the tracker holds it.
function linkCard(h, rel, link, linked, remove) {
  const known = linked[link.key] || {};
  return (
    '<div class="lcard">' + cover(h, link.key) + '<span class="rel">' + escapeHtml(rel) + "</span>" +
    '<span class="key">' + escapeHtml(link.key) + '</span><span class="sum">' + escapeHtml(known.summary || "") + "</span>" +
    statusBadge(known.status || link.status) + remove + "</div>"
  );
}

// The links' card. An owner's task page always has it, for Add link; a link
// to an archived issue (a legacy key, Done) has no row to remove, so no Remove.
function renderLinks(h, issue, linked, owner, linkSearch) {
  const writable = owner && issue.kind === "task";
  const remove = (pair, link) => (writable && !h.isLegacyKey(link.key) ? renderUnlink(h, issue, pair) : "");
  const cards = [
    ...(issue.blocked_by || []).map((l) => linkCard(h, "Blocked by", l, linked, remove({ blocker: l.key, blocked: issue.key }, l))),
    ...(issue.blocks || []).map((l) => linkCard(h, "Blocks", l, linked, remove({ blocker: issue.key, blocked: l.key }, l))),
  ];
  if (!cards.length && !writable) return "";
  return (
    '<section class="side" id="links">' + label("Links", cards.length) +
    (cards.length ? '<div class="links">' + cards.join("") + "</div>" : '<p class="faint">No link.</p>') +
    (writable ? renderAddLink(h, issue, linkSearch) : "") + "</section>"
  );
}

/**
 * A comment as a card beside its author's avatar, numbered `n` in the thread.
 * A service actor's (not one of the host's actors) is drawn quieter, one the
 * viewer has not seen is marked new, and the OK marks close it.
 */
export function renderComment(h, c, n, { unseen = false } = {}) {
  // A mirrored comment by someone unmapped keeps its person in legacy_author: not a service.
  const service = !h.actors().includes(c.author) && !c.legacy_author;
  const acks = (c.acks || []).length
    ? '<footer><span>seen by</span>' + c.acks.map((a) => '<span class="seen">&#10003; ' + escapeHtml(a.actor) + "</span>").join("") + "</footer>"
    : "";
  return (
    '<li class="cmt' + (service ? " service" : "") + (unseen ? " new" : "") + '" id="c' + escapeHtml(c.id) + '">' + avatar(h, c.author, { large: true }) +
    '<article class="bubble"><header><b>' + escapeHtml(c.author) + "</b>" + (c.legacy_author ? " (" + escapeHtml(c.legacy_author) + ")" : "") +
    (service ? '<span class="tag">automated</span>' : "") + "<span>" + h.when(c.created_at) + "</span>" + (unseen ? '<span class="fresh">new</span>' : "") +
    '<a class="perma" href="#c' + escapeHtml(c.id) + '">#' + n + "</a></header>" +
    '<div class="prose">' + renderMarkdown(c.body) + "</div>" + acks + "</article></li>"
  );
}

/** The comments' block: its heading with the count (and the owner's OK), the thread, then `tail`. */
export function renderThread(h, items, { heading = "", unseen = new Set(), tail = "" } = {}) {
  const head = '<div class="thread-head"><h2>Comments</h2><span class="count">' + items.length + "</span>" + heading + "</div>";
  const list = items.length
    ? '<ol class="thread">' + items.map((c, i) => renderComment(h, c, i + 1, { unseen: unseen.has(c.id) })).join("") + "</ol>"
    : '<p class="faint">No comment yet.</p>';
  return '<section class="comments" aria-label="Comments">' + head + list + tail + "</section>";
}

function renderComments(h, issue, owner) {
  const items = (issue.comments && issue.comments.items) || [];
  return renderThread(h, items, owner ? { heading: renderAckButton(h, issue), unseen: new Set(unseenIds(h, issue)), tail: renderComposer(h, issue) } : {});
}

/** One event as a line: when, who, what, from and to. */
export function eventLine(h, e) {
  const what = [e.kind, e.field, e.item !== null && e.item !== undefined ? "item " + e.item : null].filter(Boolean).join(" ");
  const change = e.from || e.to ? ": " + (e.from ? escapeHtml(e.from) : "—") + " &rarr; " + (e.to ? escapeHtml(e.to) : "—") : "";
  return "<li>" + h.when(e.at) + " &middot; <b>" + escapeHtml(e.actor) + "</b> " + escapeHtml(what) + change + "</li>";
}

function renderHistory(h, issue) {
  const events = [...(issue.events || [])].reverse();
  if (!events.length) return "";
  return (
    '<details class="fold"><summary>History, last ' + escapeHtml(events.length) + "</summary>" +
    '<ul class="history">' + events.map((e) => eventLine(h, e)).join("") + "</ul>" +
    '<p style="margin:var(--sp-6) 0 var(--sp-12)"><a href="' + h.issueHref(issue.key) + '/history">Every event</a></p></details>'
  );
}

function renderChildren(h, children, error, truncated) {
  if (error) return zone("Children", undefined, '<p class="empty">Children unavailable: ' + escapeHtml(error) + "</p>");
  if (!children.length) return zone("Children", 0, '<p class="faint">No task in this epic.</p>');
  const cut = truncated ? '<p class="note">Only the first ' + escapeHtml(children.length) + " children are shown.</p>" : "";
  return zone(
    "Children",
    children.length,
    cut + childrenByStatus(children).map((g) => '<div class="group">' + escapeHtml(g.status) + ' <span class="count">' + g.items.length + "</span></div>" + renderList(h, g.items)).join(""),
  );
}

/**
 * The page. data: { issue, linked: { key: { summary, status } }, epicName,
 * children, childrenError, childrenTruncated, linkSearch, state } (linkSearch:
 * the Add link search asked for; state: the host's marks state, or null;
 * marksError: why it could not be read, shown as a note, never as no mark). A
 * row a mirror made shows its old key beside the new one ("was <legacy key>")
 * and is written like any other.
 */
export function renderIssuePage(h, props, data) {
  const { issue, linked = {}, epicName = "", children = null, childrenError = null, childrenTruncated = false, linkSearch = null, state = null, marksError = null } = data;
  const owner = h.owner;
  const folds = (owner ? renderEditForm(h, issue) : "") + renderHistory(h, issue);
  const body =
    '<div class="issue">' +
    '<section class="task ' + statusClass(issue.status) + '" aria-label="' + escapeHtml(issue.key) + '">' +
    renderHead(h, issue, owner) + renderFlag(h, issue, owner) + (state ? h.marks.bar(issue, state, h) : "") +
    (marksError ? '<p class="note">' + escapeHtml(h.text.unknownMarks) + ": " + escapeHtml(marksError) + "</p>" : "") + renderDescription(issue) + renderChecklist(h, issue, owner) +
    (issue.kind === "epic" ? renderChildren(h, children || [], childrenError, childrenTruncated) : "") + "</section>" +
    "<aside>" + renderDetails(h, issue, epicName) + renderLinks(h, issue, linked, owner, linkSearch) + (folds ? '<section class="side folds">' + folds + "</section>" : "") + "</aside>" +
    renderComments(h, issue, owner) +
    "</div>";
  return renderTrackerPage(h, { ...props, title: issue.key, body });
}

/** An issue's history page: every event of the issue, a page at a time. */
export function renderHistoryPage(h, props, { key, events, total, next, error }) {
  const body = error
    ? '<p class="empty">History unavailable: ' + escapeHtml(error) + "</p>"
    : '<div class="head"><div class="line">' + keyLink(h, key) + '</div><h1 class="title">History, ' + escapeHtml(total) + " events</h1></div>" +
      '<ul class="history" style="margin-top:var(--sp-12)">' + events.map((e) => eventLine(h, e)).join("") + "</ul>" +
      (next ? '<p style="margin-top:var(--sp-12)"><a class="btn" href="' + h.issueHref(key) + "/history?cursor=" + escapeHtml(encodeURIComponent(next)) + '">Next page</a></p>' : "");
  return renderTrackerPage(h, { ...props, title: key + " history", body });
}
