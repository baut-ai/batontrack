// The Roadmap page: each epic chain with its roadmap items,
// their state, who acts next and what blocks them; the completed chains
// folded below. Read only, for every level. Drawn from the board's parts: the
// list table, the status badges, the epic chip, avatars and key links.
import { escapeHtml } from "./escape.js";
import { projectMenu } from "./board.js";
import { renderTrackerPage } from "./page.js";
import { epicChip, keyLink, statusBadge, who } from "./parts.js";

const STATES = {
  "not-started": ["s-selected", "Not started"],
  "in-progress": ["s-in-progress", "In progress"],
  "in-acceptance": ["s-in-review", "In acceptance"],
  done: ["s-done", "Done"],
  cancelled: ["s-cancelled", "Cancelled"],
};

/** An item's state as a badge. */
export function stateBadge(state) {
  const [cls, text] = STATES[state] || ["s-selected", state];
  return '<span class="badge ' + cls + '">' + escapeHtml(text) + "</span>";
}

/** Who acts next and on what: the reviewer of an issue in acceptance, else its assignee; unassigned when there is none. */
function nextCell(h, next) {
  if (!next) return '<span class="faint">—</span>';
  return (next.actor ? who(h, next.actor) : '<span class="dim">unassigned</span>') + ' <span class="dim">on</span> ' + keyLink(h, next.key) + (next.as === "reviewer" ? ' <span class="dim">to accept</span>' : "");
}

function blockersCell(h, item) {
  if (!item.blockers.length) return '<span class="faint">—</span>';
  const keys = item.blockers.map((b) => keyLink(h, b.key)).join(" ");
  return '<span class="rm-blockers">' + keys + (item.blockers_cut ? ' <span class="dim">and more</span>' : "") + "</span>";
}

function itemRow(h, item) {
  return (
    "<tr><td>" + keyLink(h, item.key) + '</td><td class="sum">' + escapeHtml(item.summary) + "</td>" +
    "<td>" + stateBadge(item.state) + "</td><td>" + who(h, item.assignee) + "</td>" +
    "<td>" + nextCell(h, item.next) + "</td><td>" + blockersCell(h, item) + "</td></tr>"
  );
}

/** done of what counts, as a bar and its words; nothing to count says so. */
function progress({ done, cancelled, total, share }) {
  const counted = total - cancelled;
  const words = done + " of " + counted + " done" + (cancelled ? " · " + cancelled + " cancelled" : "");
  if (share === null) return '<span class="rm-progress dim">' + escapeHtml(words) + "</span>";
  return '<span class="rm-progress"><progress class="rm-bar" max="1" value="' + escapeHtml(share) + '">' + escapeHtml(Math.round(share * 100) + "%") + "</progress>" +
    '<span class="dim">' + escapeHtml(words) + "</span></span>";
}

function entry(h, e) {
  const chain = e.keys.length > 1 ? '<span class="faint rm-chain">' + escapeHtml(e.keys.join(" → ")) + "</span>" : "";
  return (
    '<section class="rm-entry" aria-label="' + escapeHtml(e.key) + '"><div class="rm-head">' + epicChip(e.key, e.summary) + statusBadge(e.status) + chain + progress(e.progress) + "</div>" +
    '<div class="table-wrap"><table class="list"><thead><tr><th>Key</th><th>Summary</th><th>State</th><th>Assignee</th><th>Next</th><th>Blocked by</th></tr></thead><tbody>' +
    e.items.map((i) => itemRow(h, i)).join("") + "</tbody></table></div></section>"
  );
}

/** The page. data: { roadmap: { epics, completed } } or { error }; projects, fetchProjects', and the one picked. */
export function renderRoadmapPage(h, props, { roadmap = null, error = null, projects = [], project = null }) {
  const menu = projectMenu(projects, project, (id) => h.href("/roadmap") + (id ? "?project=" + encodeURIComponent(id) : ""));
  let body;
  if (error) body = '<p class="empty">Roadmap unavailable: ' + escapeHtml(error) + "</p>";
  else {
    const { epics, completed } = roadmap;
    const open = epics.length ? epics.map((e) => entry(h, e)).join("") : '<p class="empty">' + escapeHtml(h.text.noRoadmap) + "</p>";
    const done = completed.length
      ? '<details class="fold"><summary>Completed <span class="count">' + completed.length + "</span></summary>" + completed.map((e) => entry(h, e)).join("") + "</details>"
      : "";
    body = '<div class="section-label">Roadmap <span class="count">' + epics.length + "</span></div>" + open + done;
  }
  return renderTrackerPage(h, { ...props, title: "Roadmap", current: "roadmap", body: (menu ? '<div class="toolbar">' + menu + "</div>" : "") + body });
}
