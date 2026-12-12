// The desk, the pages' first screen: the viewer's three blocks, each hidden
// when empty, then the counts by assignee. Every row opens the issue from
// anywhere in it; the writes are on the issue. A host's marks say which
// blocking rows are live and why the rest are not (model.js buildDesk).
import { escapeHtml } from "./escape.js";
import { boardHref, isFirst, OPEN_STATUSES } from "./model.js";
import { renderTrackerPage } from "./page.js";
import { cover, flagBadge, labelChips, priority, statusBadge, who } from "./parts.js";

function row(h, item, meta, quote = "", { cls = "", mark = "" } = {}) {
  return (
    '<div class="row' + (cls ? " " + cls : "") + '">' + cover(h, item.key) +
    '<div class="top"><span class="key">' + escapeHtml(item.key) + '</span><span class="sum">' + escapeHtml(item.summary) + "</span>" + mark + "</div>" +
    '<div class="meta">' + meta + "</div>" +
    (quote ? '<p class="quote">' + quote + "</p>" : "") +
    "</div>"
  );
}

function block(title, items, extra = "") {
  if (!items.length) return "";
  return '<div class="section-label">' + escapeHtml(title) + ' <span class="count">' + items.length + "</span>" + extra + '</div><div class="rows">' + items.join("") + "</div>";
}

// A host's mark as its badge and its lines, each line a span.
function markParts(h, mark) {
  const kind = h.kind(mark.kind);
  return {
    badge: '<span class="badge ' + escapeHtml(kind.tone) + '">' + escapeHtml(mark.text || kind.label) + "</span>",
    lines: (mark.lines || []).map((l) => "<span>" + escapeHtml(l) + "</span>").join(""),
  };
}

// A live row wears its kind's frame and badge; the rest are dimmed with their reason; a row with no mark, plain.
function blockingRows(h, desk) {
  return desk.blocking.map((item) => {
    const meta = priority(item.priority) + "<span>blocks " + escapeHtml(item.blocks) + "</span>";
    if (!item.mark) return row(h, item, meta);
    const { badge, lines } = markParts(h, item.mark);
    if (isFirst(h, item.mark)) return row(h, item, meta + lines, "", { cls: h.kind(item.mark.kind).tone, mark: badge });
    return row(h, item, meta + lines, "", { cls: "off", mark: badge });
  });
}

function liveCount(h, desk) {
  const n = desk.blocking.filter((item) => isFirst(h, item.mark)).length;
  const kind = h.marks.kinds.find((k) => k.first);
  return n && kind ? ' <span class="' + escapeHtml(kind.tone) + '-count">' + n + " " + escapeHtml(String(kind.column || kind.label).toLowerCase()) + "</span>" : "";
}

function flaggedRows(h, desk) {
  return desk.flagged.map((item) => {
    const last = item.lastComment ? escapeHtml(item.lastComment.author) + ": " + escapeHtml(item.lastComment.text) : "";
    return row(h, item, flagBadge(h, item.flag, { long: true }), last);
  });
}

function reviewRows(h, desk) {
  return desk.reviews.map((item) => {
    const hand = item.handover ? escapeHtml(item.handover.author) + ": " + escapeHtml(item.handover.line) : "";
    return row(h, item, statusBadge("In Review") + who(h, item.assignee) + "<span>" + h.when(item.updatedAt) + "</span>" + labelChips(h, [], { reviewer: h.me, status: "In Review" }), hand);
  });
}

/** The desk's three blocks; one line instead when all three are empty. */
export function renderDesk(h, desk, error) {
  if (error) return '<p class="empty">Desk unavailable: ' + escapeHtml(error) + "</p>";
  const html =
    block("Blocking others", blockingRows(h, desk), liveCount(h, desk)) +
    block("Flagged", flaggedRows(h, desk)) +
    block("Waiting for your acceptance", reviewRows(h, desk));
  return html || '<p class="empty">Nothing waits on you: no task of yours blocks another, nothing is flagged, nothing is in review for you.</p>';
}

function countCell(h, row, status) {
  const n = row.counts[status];
  if (!n) return '<td><span class="z">0</span></td>';
  return '<td><a href="' + escapeHtml(boardHref(h, { view: "list", who: row.assignee }, "status", status)) + '">' + escapeHtml(n) + "</a></td>";
}

// A host's column: its number in the kind's tone, its title; unknown reads "—".
function columnCell(kind, cell) {
  if (!cell) return '<td><span class="z">—</span></td>';
  if (!cell.n) return '<td><span class="z">0</span></td>';
  return '<td><span class="' + escapeHtml(kind.tone) + '-n"' + (cell.title ? ' title="' + escapeHtml(cell.title) + '"' : "") + ">" + escapeHtml(cell.n) + "</span></td>";
}

/**
 * Assignees down, the host's columns then the open statuses across, Selected
 * first; each non-zero status cell opens the list filtered.
 */
export function renderCounts(h, counts, error, truncated = null, marksError = null) {
  const head = '<div class="section-label">' + escapeHtml(h.text.byActor) + "</div>";
  if (error) return head + '<p class="empty">Counts unavailable: ' + escapeHtml(error) + "</p>";
  if (!counts.length) return head + '<p class="empty">No open task.</p>';
  const cut = truncated
    ? '<p class="note">Counted from the first ' + escapeHtml(truncated.shown) + " of " + escapeHtml(truncated.total) + " open issues only.</p>"
    : "";
  const unknown = marksError ? '<p class="note">' + escapeHtml(h.text.countsWithoutMarks) + ": " + escapeHtml(marksError) + "</p>" : "";
  const kinds = h.marks.kinds.filter((k) => k.column);
  const columns = "<tr><th>" + escapeHtml(h.text.actor) + "</th>" + kinds.map((k) => "<th>" + escapeHtml(k.column) + "</th>").join("") +
    OPEN_STATUSES.map((s) => "<th>" + escapeHtml(s) + "</th>").join("") + "</tr>";
  const rows = counts.map((row) =>
    '<tr><td><a href="' + escapeHtml(boardHref(h, {}, "who", row.assignee)) + '">' + who(h, row.assignee) + "</a></td>" +
    kinds.map((k) => columnCell(k, row.columns[k.id])).join("") +
    OPEN_STATUSES.map((s) => countCell(h, row, s)).join("") + "</tr>");
  return head + cut + unknown + '<div class="table-wrap"><table class="counts"><thead>' + columns + "</thead><tbody>" + rows.join("") + "</tbody></table></div>";
}

export function renderDeskPage(h, props, { desk, deskError, counts, countsError, countsTruncated = null, marksError = null }) {
  return renderTrackerPage(h, {
    ...props,
    title: "Desk",
    current: "desk",
    body: renderDesk(h, desk, deskError) + renderCounts(h, counts || [], countsError, countsTruncated, marksError),
  });
}
