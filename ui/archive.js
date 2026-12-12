// The archive page of one archived issue, and the search. An archived issue
// is read-only for everyone: no control on it at any level.
import { renderList } from "./board.js";
import { escapeHtml } from "./escape.js";
import { renderChecklistRead, renderThread, zone } from "./issue.js";
import { renderMarkdown } from "./markdown.js";
import { renderTrackerPage } from "./page.js";
import { keyLink, labelChips, priority, statusBadge, statusClass, who } from "./parts.js";

const label = (title, count) =>
  '<div class="section-label">' + escapeHtml(title) + (count !== undefined ? ' <span class="count">' + count + "</span>" : "") + "</div>";

function archivedLinks(h, links) {
  const list = (rel, keys) => (keys.length ? "<dt>" + rel + "</dt><dd>" + keys.map((k) => keyLink(h, k)).join(", ") + "</dd>" : "");
  const blocks = (links || []).filter((l) => l.blocks).map((l) => l.blocks);
  const blockedBy = (links || []).filter((l) => l.blocked_by).map((l) => l.blocked_by);
  return list("Blocks", blocks) + list("Blocked by", blockedBy);
}

function archivedDetails(h, issue) {
  return (
    '<section class="side">' + label("Details") + '<dl class="fields">' +
    "<dt>Kind</dt><dd>" + escapeHtml(issue.kind || "") + "</dd>" +
    "<dt>Priority</dt><dd>" + priority(issue.priority) + "</dd>" +
    "<dt>Assignee</dt><dd>" + who(h, issue.assignee) + "</dd>" +
    (issue.epic ? "<dt>Epic</dt><dd>" + keyLink(h, issue.epic) + "</dd>" : "") +
    "<dt>Resolved</dt><dd>" + h.when(issue.resolved_at) + "</dd>" +
    "<dt>Labels</dt><dd>" + labelChips(h, issue.labels) + "</dd>" +
    archivedLinks(h, issue.links) + "</dl></section>"
  );
}

export function renderArchivePage(h, props, { issue }) {
  const items = (issue.comments && issue.comments.items) || [];
  const description = renderMarkdown(issue.description);
  const body =
    '<div class="issue"><section class="task ' + statusClass(issue.status) + '" aria-label="' + escapeHtml(issue.key) + '">' +
    '<div class="head"><div class="line"><span class="key">' + escapeHtml(issue.key) + "</span>" + statusBadge(issue.status) +
    (issue.resolution ? '<span class="label">' + escapeHtml(issue.resolution) + "</span>" : "") + "</div>" +
    '<h1 class="title">' + escapeHtml(issue.summary) + '</h1><p class="note">' + escapeHtml(h.text.archived) + "</p></div>" +
    zone("Description", undefined, description ? '<div class="prose">' + description + "</div>" : '<p class="faint">No description.</p>') +
    ((issue.checklist || []).length ? zone("Checklist", undefined, renderChecklistRead(issue.checklist)) : "") + "</section>" +
    "<aside>" + archivedDetails(h, issue) + "</aside>" + renderThread(h, items) + "</div>";
  return renderTrackerPage(h, { ...props, title: issue.key, body });
}

function archivedRow(h, a) {
  return (
    '<tr><td><a class="key" href="' + escapeHtml(h.href("/archive/" + encodeURIComponent(a.key))) + '">' + escapeHtml(a.key) + "</a></td>" +
    '<td class="sum">' + escapeHtml(a.summary) + "</td><td>" + statusBadge(a.status) + "</td><td>" + who(h, a.assignee) + "</td></tr>"
  );
}

export function renderSearchPage(h, props, { query, rows = [], total = 0, archived = [], error = null }) {
  let body;
  if (!query) body = '<p class="empty">' + escapeHtml(h.text.searchHint) + "</p>";
  else if (error) body = '<p class="empty">Search failed: ' + escapeHtml(error) + "</p>";
  else {
    body =
      label("Live issues for “" + query + "”", total) + renderList(h, rows, {}, "No live issue matches.") +
      (archived.length
        ? label("Archive", archived.length) +
          '<div class="table-wrap"><table class="list"><thead><tr><th>Key</th><th>Summary</th><th>Status</th><th>Assignee</th></tr></thead><tbody>' +
          archived.map((a) => archivedRow(h, a)).join("") + "</tbody></table></div>"
        : "");
  }
  return renderTrackerPage(h, { ...props, title: "Search", query, body });
}
