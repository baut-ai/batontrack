// The board: a kanban by default, a column per status, and the List view of
// the same filters as a table. The toolbar's filters are links: avatars for
// the assignee, a menu each for status (List only), epic and label. Whole
// cards and whole rows open the issue. A host's tags (marks.tags) ride on
// each card and row; the first one tints the card.
import { STATUSES } from "../domain/vocab.js";
import { escapeHtml } from "./escape.js";
import { boardHref, labelsOnBoard } from "./model.js";
import { renderTrackerPage } from "./page.js";
import { avatar, cardLabels, cover, epicChip, flagBadge, priority, statusBadge, tagBadges, who } from "./parts.js";

function viewToggle(h, filters) {
  const list = filters.view === "list";
  return (
    '<span class="viewtoggle" role="group" aria-label="View">' +
    '<a href="' + escapeHtml(boardHref(h, filters, "view", null)) + '"' + (list ? "" : ' aria-current="page"') + ">Board</a>" +
    '<a href="' + escapeHtml(boardHref(h, filters, "view", "list")) + '"' + (list ? ' aria-current="page"' : "") + ">List</a></span>"
  );
}

function avatarFilter(h, filters) {
  return (
    '<span class="avatars" role="group" aria-label="Assignee">' +
    h.actors().map((actor) => {
      const on = filters.who === actor;
      return '<a href="' + escapeHtml(boardHref(h, filters, "who", on ? null : actor)) + '" title="' + escapeHtml(actor) + '"' +
        (on ? ' aria-current="true"' : "") + ">" + avatar(h, actor) + "</a>";
    }).join("") + "</span>"
  );
}

// A filter as a menu button: "<name> <value> ▾", its options links.
function filterMenu(h, filters, name, title, options) {
  return linkMenu(title, filters[name], options, (value) => boardHref(h, filters, name, value));
}

// The menu itself: `current` the value picked, `href(value)` where each option leads.
function linkMenu(title, current, options, href) {
  const shown = current ? (options.find((o) => o.value === current) || { title: current }).title : "any";
  const items = [{ value: null, title: "Any" }, ...options].map((o, i) =>
    (i === 1 ? '<div class="sep"></div>' : "") +
    '<a href="' + escapeHtml(href(o.value)) + '"' + ((o.value || null) === (current || null) ? ' aria-current="true"' : "") + ">" + escapeHtml(o.title) + "</a>");
  return (
    '<details class="menu"><summary class="btn' + (current ? " on" : "") + '"><span class="k">' + escapeHtml(title) + "</span> " + escapeHtml(shown) +
    ' <span class="caret">&#9660;</span></summary><div class="menu-list">' + items.join("") + "</div></details>"
  );
}

/**
 * The project switcher: every project not closed, and the one picked. ""
 * without a project, so a tracker that has none shows no menu.
 */
export function projectMenu(projects, current, href) {
  const shown = projects.filter((p) => p.status !== "closed" || p.id === current);
  return shown.length ? linkMenu("Project", current, shown.map((p) => ({ value: p.id, title: p.org + " · " + p.name })), href) : "";
}

/** The toolbar both views share. epics: [{ key, summary, project }]; labels: what the shown rows carry; projects: fetchProjects'. */
export function renderToolbar(h, filters, { epics = [], labels = [], total = 0, projects = [] }) {
  const any = ["project", "who", "status", "epic", "label"].some((k) => filters[k]);
  const labelOptions = [...new Set([...labels, ...(filters.label ? [filters.label] : [])])].sort();
  return (
    '<div class="toolbar">' + viewToggle(h, filters) +
    // Another project's epic would leave the board empty, so a switch drops it.
    projectMenu(projects, filters.project, (id) => boardHref(h, { ...filters, epic: null }, "project", id)) + avatarFilter(h, filters) +
    (filters.view === "list" ? filterMenu(h, filters, "status", "Status", STATUSES.filter((s) => s !== "Done").map((s) => ({ value: s, title: s }))) : "") +
    filterMenu(h, filters, "epic", "Epic", epics.filter((e) => !filters.project || e.project === filters.project).map((e) => ({ value: e.key, title: e.key + " · " + e.summary }))) +
    filterMenu(h, filters, "label", "Label", labelOptions.map((l) => ({ value: l, title: l }))) +
    (any ? '<a class="btn quiet" href="' + escapeHtml(boardHref(h, { view: filters.view }, "view", filters.view || null)) + '">Clear</a>' : "") +
    '<span class="total">' + escapeHtml(total) + " open</span></div>"
  );
}

/**
 * A checklist's counts as one line: done of total, and once an item is waived
 * the waived and the open ones apart, so a waiver never reads as done or open.
 * counts: { done, waived, total }; a view row's `checklist` is one.
 */
export function checklistLabel({ done = 0, waived = 0, total = 0 }) {
  return done + "/" + total + (waived ? " · " + waived + " waived · " + (total - done - waived) + " open" : "");
}

/** One issue as a table row; the key's link covers the whole row. `state` is the host's marks state, or null. */
export function listRow(h, row, epicNames = {}, state = null) {
  const tags = state ? h.marks.tags(row, state) : [];
  return (
    '<tr><td><a class="key" href="' + h.issueHref(row.key) + '">' + escapeHtml(row.key) + "</a></td>" +
    '<td class="sum">' + escapeHtml(row.summary) + (row.flag ? " " + flagBadge(h, row.flag) : "") + (tags.length ? " " + tagBadges(h, tags) : "") +
    (row.legacy_key ? '<span class="legacy">' + escapeHtml(row.legacy_key) + "</span>" : "") + "</td>" +
    "<td>" + statusBadge(row.status) + "</td><td>" + priority(row.priority) + "</td><td>" + who(h, row.assignee) + "</td>" +
    "<td>" + (row.epic ? epicChip(row.epic, epicNames[row.epic]) : "") + "</td>" +
    '<td class="num">' + (row.checklist && row.checklist.total ? escapeHtml(checklistLabel(row.checklist)) : "—") + "</td>" +
    '<td class="num">' + h.when(row.updated_at) + "</td></tr>"
  );
}

export function renderList(h, rows, epicNames = {}, empty = "No open issue matches.", state = null) {
  if (!rows.length) return '<p class="empty">' + escapeHtml(empty) + "</p>";
  return (
    '<div class="table-wrap"><table class="list"><thead><tr><th>Key</th><th>Summary</th><th>Status</th><th>Priority</th>' +
    "<th>Assignee</th><th>Epic</th><th>Checklist</th><th>Updated</th></tr></thead><tbody>" +
    rows.map((r) => listRow(h, r, epicNames, state)).join("") + "</tbody></table></div>"
  );
}

// A kanban card: summary, labels, epic, then key, priority and assignee.
// A tagged card takes its first tag's tone; the flag's red wins when both hold.
function card(h, row, epicNames, state) {
  const tags = row.status === "Done" || !state ? [] : h.marks.tags(row, state);
  const tone = row.status === "Done" ? " done" : row.flag ? " flagged" : tags.length ? " " + escapeHtml(h.kind(tags[0].kind).tone) : "";
  return (
    '<div class="card' + tone + '">' + cover(h, row.key) +
    '<div class="t">' + escapeHtml(row.summary) + "</div>" +
    cardLabels(h, row.labels, row.reviewer) +
    (row.epic ? "<div>" + epicChip(row.epic, epicNames[row.epic]) + "</div>" : "") +
    '<div class="foot"><span class="key"><i class="tk-ico"></i>' + escapeHtml(row.key) + "</span>" +
    '<span class="right">' + (row.flag ? flagBadge(h, row.flag) : "") + tagBadges(h, tags) + priority(row.priority, { iconOnly: true }) + avatar(h, row.assignee || "?") + "</span></div></div>"
  );
}

function column(h, col, filters, epicNames, doneDays, state) {
  const title = col.status === "Done" ? "Done · " + doneDays + " days" : col.status;
  // The List holds open issues only, so Done's remainder is a count, not a link.
  const rest = col.total - col.items.length;
  const more = rest <= 0 ? ""
    : col.status === "Done" ? '<span class="col-more">+ ' + rest + " more</span>"
    : '<a class="col-more" href="' + escapeHtml(boardHref(h, { ...filters, view: "list" }, "status", col.status)) + '">+ ' + rest + " more</a>";
  return (
    '<section class="col" aria-label="' + escapeHtml(col.status) + '"><div class="col-head">' + escapeHtml(title) +
    ' <span class="count">' + col.total + "</span></div>" + col.items.map((r) => card(h, r, epicNames, state)).join("") + more + "</section>"
  );
}

export function renderKanban(h, columns, filters, epicNames, doneDays, state = null) {
  return '<div class="kanban">' + columns.map((c) => column(h, c, filters, epicNames, doneDays, state)).join("") + "</div>";
}

/**
 * The page. data: { filters, rows (open, filtered), total, columns (kanban),
 * epics [{ key, summary }], projects (fetchProjects'), doneDays, error, state (the host's marks state,
 * or null), marksError }.
 */
export function renderBoardPage(h, props, { filters, rows = [], total = 0, columns = null, epics = [], projects = [], doneDays = 7, error = null, state = null, marksError = null }) {
  const epicNames = Object.fromEntries(epics.map((e) => [e.key, e.summary]));
  let body;
  if (error) body = '<p class="empty">Board unavailable: ' + escapeHtml(error) + "</p>";
  else {
    const toolbar = renderToolbar(h, filters, { epics, labels: labelsOnBoard(rows), total, projects });
    const cut = total > rows.length ? '<p class="note">Showing the first ' + escapeHtml(rows.length) + " of " + escapeHtml(total) + "; narrow the filters for the rest.</p>" : "";
    const unknown = marksError ? '<p class="note">' + escapeHtml(h.text.unknownMarks) + ": " + escapeHtml(marksError) + "</p>" : "";
    body = toolbar + cut + unknown + (filters.view === "list" || !columns ? renderList(h, rows, epicNames, undefined, state) : renderKanban(h, columns, filters, epicNames, doneDays, state));
  }
  return renderTrackerPage(h, { ...props, title: "Board", current: "board", body });
}
