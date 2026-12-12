// The issue page's controls, rendered for an owner only: a viewer's markup
// holds none. The action row (Accept, Return, Flag, Move) and the comment box
// share one form, `act`: whatever is typed in the box goes with the action,
// and no action asks for it. The checklist, the OK mark, the field editor and
// the links' Remove and Add link are forms of their own. Every form answers 303 back to the issue.
import { PRIORITIES } from "../domain/vocab.js";
import { escapeHtml } from "./escape.js";
import { addableLabels } from "./model.js";
import { avatar, statusBadge } from "./parts.js";

const action = (h, issue, path) => h.issueHref(issue.key) + "/" + path;
const ACT = "act";

// A button of the `act` form. `cls` is its class: "btn" and its variant in a
// row, "" or "danger" inside a menu, whose own rules style its buttons.
function submit(h, issue, path, text, { cls = "btn", name = "", value = "" } = {}) {
  return (
    '<button type="submit" form="' + ACT + '" formaction="' + action(h, issue, path) + '"' + (cls ? ' class="' + cls + '"' : "") +
    (name ? ' name="' + name + '" value="' + escapeHtml(value) + '"' : "") + ">" + escapeHtml(text) + "</button>"
  );
}

// The moves the tracker offers (task_get's `moves`), as a menu. Done is two
// entries: Done, and Cancel task (Done with resolution cancelled).
function moveMenu(h, issue) {
  const moves = issue.moves || [];
  if (!moves.length) return "";
  const items = moves.flatMap((to) => to === "Done"
    ? ['<div class="sep"></div>', submit(h, issue, "move", "Done", { cls: "", name: "to", value: "Done:done" }),
      submit(h, issue, "move", "Cancel task", { cls: "danger", name: "to", value: "Done:cancelled" })]
    : [submit(h, issue, "move", to, { cls: "", name: "to", value: to })]);
  return '<details class="menu"><summary class="btn quiet">Move <span class="caret">&#9660;</span></summary><div class="menu-list">' + items.join("") + "</div></details>";
}

/** Clear flag, in the flag's bar on the task card; a `act` button like the row's. */
export function renderClearFlag(h, issue) {
  return issue.kind === "task" && issue.flag ? submit(h, issue, "flag", "Clear flag", { name: "flag", value: "clear" }) : "";
}

/**
 * The action row under the title. Accept and Return when the viewer reviews it
 * and it is in review; Flag when it has none (Clear flag sits in the flag's bar).
 */
export function renderActions(h, issue) {
  const reviewing = issue.kind === "task" && h.isYourTurn(issue.reviewer, issue.status);
  const flag = issue.kind === "task" && !issue.flag ? submit(h, issue, "flag", "Flag", { name: "flag", value: "set" }) : "";
  return (
    '<form id="' + ACT + '" method="post" action="' + action(h, issue, "comment") + '"></form>' +
    '<div class="btnrow">' +
    (reviewing ? submit(h, issue, "accept", "Accept", { cls: "btn primary" }) + submit(h, issue, "return", "Return") : "") +
    flag + moveMenu(h, issue) + "</div>"
  );
}

/** The comment box at the end of the comments, beside the viewer's avatar; its text also goes with any action above. */
export function renderComposer(h, issue) {
  return (
    '<div class="reply">' + avatar(h, h.me, { large: true }) + '<div class="composer"><textarea id="composer" name="body" form="' + ACT + '" aria-label="Comment" ' +
    'placeholder="Comment. Optional; sent with any action above when filled."></textarea>' +
    '<div class="bar"><span class="hint">Markdown</span>' + submit(h, issue, "comment", "Comment") + "</div></div></div>"
  );
}

// The comments the viewer neither wrote nor marked: what OK marks.
export function unseenIds(h, issue) {
  return ((issue.comments && issue.comments.items) || [])
    .filter((c) => c.author !== h.me && !(c.acks || []).some((a) => a.actor === h.me))
    .map((c) => c.id);
}

/** "Mark N seen", a form of its own beside the comments' heading. */
export function renderAckButton(h, issue) {
  const ids = unseenIds(h, issue);
  if (!ids.length) return "";
  return (
    '<form method="post" action="' + action(h, issue, "ack") + '" style="margin:0 0 0 auto">' +
    ids.map((id) => '<input type="hidden" name="id" value="' + escapeHtml(id) + '">').join("") +
    '<button type="submit" class="btn quiet">Mark ' + ids.length + " seen</button></form>"
  );
}

/**
 * A waived checklist item: its own mark and the word, no box. The pages set
 * no waiver and lift none, so the item is the same plate to a viewer and to
 * the owner, and the form posts nothing for it.
 */
export function renderWaivedItem(item) {
  return (
    '<li class="waived"><span class="state" title="waived" aria-label="waived">&#8856;</span><span>' + escapeHtml(item.text) +
    ' <span class="label">waived</span></span></li>'
  );
}

/** The checklist with a box per item; a tick saves it (the host's script), the button saves without the script. A waived item has no box. */
export function renderChecklistForm(h, issue) {
  const items = issue.checklist.map((item) => item.state === "waived" ? renderWaivedItem(item) :
    '<li><label><input type="checkbox" name="done" value="' + escapeHtml(item.id) + '"' + (item.state === "done" ? " checked" : "") +
    " data-autosubmit><span>" + escapeHtml(item.text) + "</span></label>" +
    '<input type="hidden" name="item" value="' + escapeHtml(item.id) + '"><input type="hidden" name="was-' + escapeHtml(item.id) + '" value="' + escapeHtml(item.state) + '"></li>').join("");
  return (
    '<form class="check" method="post" action="' + action(h, issue, "checklist") + '"><ul>' + items + "</ul>" +
    '<noscript><button type="submit" class="btn">Save checklist</button></noscript></form>'
  );
}

function select(name, label, values, current) {
  return (
    '<label class="field">' + escapeHtml(label) + '<select name="' + name + '">' +
    values.map((v) => '<option value="' + escapeHtml(v) + '"' + (v === current ? " selected" : "") + ">" + escapeHtml(v) + "</option>").join("") +
    "</select></label>"
  );
}

/**
 * The labels as chips (forms.js, labelChanges). A label the
 * issue carries is a checked box beside a hidden `labels_shown`: its cross
 * unticks it, the chip greys out, a second click brings it back, and Save
 * removes what stays unticked of what the page showed. The plus
 * opens the labels it may still take, never one it carries: a pick ticks its
 * box there, and the host's script shows the label's chip in the row (hidden until
 * then), whose cross unticks the same box. Without the script a pick is saved
 * all the same.
 */
function labelEditor(h, issue) {
  const has = issue.labels || [];
  const free = addableLabels(h, issue.kind, has);
  const id = (l) => "label-add-" + escapeHtml(l);
  const kept = has.map((l) => '<input type="hidden" name="labels_shown" value="' + escapeHtml(l) + '">' +
    '<label class="chip"><input type="checkbox" name="labels_keep" value="' + escapeHtml(l) + '" checked>' +
    "<span>" + escapeHtml(l) + '</span><span class="x" aria-label="Remove ' + escapeHtml(l) + '">&times;</span></label>');
  const added = free.map((l) => '<label class="chip new" for="' + id(l) + '" data-label-chip="' + escapeHtml(l) + '" hidden>' +
    "<span>" + escapeHtml(l) + '</span><span class="x" aria-label="Drop ' + escapeHtml(l) + '">&times;</span></label>');
  const menu = free.length
    ? '<details class="menu"><summary class="chip plus" aria-label="Add a label">+</summary><div class="menu-list label-picks">' +
      free.map((l) => '<label class="opt"><input type="checkbox" id="' + id(l) + '" name="labels_add" value="' + escapeHtml(l) + '" data-label-add>' +
        escapeHtml(l) + "</label>").join("") + "</div></details>"
    : "";
  return (
    '<div class="field">Labels<div class="chips">' +
    kept.join("") + added.join("") + menu + "</div></div>"
  );
}

/**
 * Remove on a link card: a menu holding the question and the button, so a
 * removal is two clicks and needs no script. `pair` is the link as the
 * tracker holds it, { blocker, blocked }.
 */
export function renderUnlink(h, issue, pair) {
  return (
    '<details class="menu unlink"><summary class="btn quiet">Remove</summary><div class="menu-list right">' +
    '<form method="post" action="' + action(h, issue, "unlink") + '">' +
    '<input type="hidden" name="blocker" value="' + escapeHtml(pair.blocker) + '"><input type="hidden" name="blocked" value="' + escapeHtml(pair.blocked) + '">' +
    '<p class="ask">Remove: ' + escapeHtml(pair.blocker) + " blocks " + escapeHtml(pair.blocked) + "?</p>" +
    '<button type="submit" class="danger">Remove link</button></form></div></details>'
  );
}

export const LINK_DIR_TEXT = { blocks: "This task blocks…", blocked_by: "This task is blocked by…" };
const PICK_TEXT = { blocks: "Pick the task this task blocks:", blocked_by: "Pick the task that blocks this task:" };

// One search result as a button of the pick form: key, summary, status, then who has it and what it is.
function pickButton(c) {
  const meta = [c.assignee || "no assignee", ...c.marks].map(escapeHtml).join(" &middot; ");
  return (
    '<button type="submit" class="lcard pick" name="other" value="' + escapeHtml(c.key) + '"><span class="key">' + escapeHtml(c.key) + "</span>" +
    '<span class="sum">' + escapeHtml(c.summary) + "</span>" + statusBadge(c.status) +
    '<span class="meta">' + meta + "</span></button>"
  );
}

// The results of a search: a form posting the picked key with the direction searched for.
function linkResults(h, issue, search) {
  if (search.error) return '<p class="empty">Search unavailable: ' + escapeHtml(search.error) + "</p>";
  if (!search.items.length) return '<p class="faint">Nothing matches ' + escapeHtml(search.query) + ".</p>";
  const cut = search.total > search.items.length
    ? '<p class="note">' + escapeHtml(search.items.length) + " of " + escapeHtml(search.total) + " shown: type more of the key or the title.</p>"
    : "";
  return (
    '<form method="post" action="' + action(h, issue, "link") + '"><input type="hidden" name="dir" value="' + escapeHtml(search.dir) + '">' +
    '<p class="field">' + escapeHtml(PICK_TEXT[search.dir]) + "</p>" + cut + '<div class="links">' + search.items.map(pickButton).join("") + "</div></form>"
  );
}

/**
 * Add link, folded under the links: the direction and the search (a GET of
 * this page with link_q and link_dir), then the results to pick from. Only a
 * picked result is posted; there is no field to type a key into the write.
 */
export function renderAddLink(h, issue, search) {
  const dir = search ? search.dir : "blocks";
  const options = Object.entries(LINK_DIR_TEXT)
    .map(([value, text]) => '<option value="' + value + '"' + (value === dir ? " selected" : "") + ">" + escapeHtml(text) + "</option>").join("");
  return (
    '<details class="fold" id="add-link"' + (search ? " open" : "") + '><summary>Add link</summary>' +
    '<form class="edit" method="get" action="' + h.issueHref(issue.key) + '#add-link">' +
    '<label class="field">Direction<select name="link_dir">' + options + "</select></label>" +
    '<label class="field">Task<input name="link_q" value="' + escapeHtml(search ? search.query : "") + '" placeholder="A key or the start of a title, e.g. t7" autocomplete="off"></label>' +
    '<div class="btnrow"><button type="submit" class="btn">Search</button></div></form>' +
    (search ? linkResults(h, issue, search) : "") + "</details>"
  );
}

/** Summary, priority, reviewer, labels and description, folded in the side panel. */
export function renderEditForm(h, issue) {
  return (
    '<details class="fold"><summary>Edit fields</summary><form class="edit" method="post" action="' + action(h, issue, "fields") + '">' +
    '<label class="field">Summary<input name="summary" value="' + escapeHtml(issue.summary) + '"></label>' +
    select("priority", "Priority", PRIORITIES, issue.priority) +
    // A task without a reviewer offers a blank first, so Save does not set one unasked.
    (issue.kind === "task" ? select("reviewer", "Reviewer", issue.reviewer ? h.actors() : ["", ...h.actors()], issue.reviewer || "") : "") +
    (issue.kind === "task"
      ? '<label class="field">Start date<input type="date" name="start_at" value="' + escapeHtml(String(issue.start_at || "").slice(0, 10)) + '"></label>'
      : "") +
    labelEditor(h, issue) +
    '<label class="field">Description, Markdown<textarea name="description" rows="8">' + escapeHtml(issue.description || "") + "</textarea></label>" +
    '<div class="btnrow"><button type="submit" class="btn primary">Save</button></div></form></details>'
  );
}
