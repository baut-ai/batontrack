// The create form: one form for a task or an epic. A refusal comes back as
// the verdict with what was typed, and the form re-fills from it. Owner only:
// the route answers a viewer before this renders.
import { PRIORITIES } from "../domain/vocab.js";
import { escapeHtml } from "./escape.js";
import { renderTrackerPage } from "./page.js";

// The labels set by hand at creation: the registry's, less those the host keeps from a hand (byHand).
const pickable = (h) => h.labelNames().filter((l) => h.byHand(l));

/** The form's first values: the viewer assigns and reviews by default. */
export const createDefaults = (h) => ({ kind: "task", priority: "Medium", assignee: h.me || "", reviewer: h.me || "", labels: [] });

function options(values, current, { blank = false } = {}) {
  return (blank ? '<option value="">—</option>' : "") +
    values.map((v) => {
      const [value, title] = Array.isArray(v) ? v : [v, v];
      return '<option value="' + escapeHtml(value) + '"' + (value === current ? " selected" : "") + ">" + escapeHtml(title) + "</option>";
    }).join("");
}

function select(name, label, values, current, opts) {
  return '<label class="field">' + escapeHtml(label) + '<select name="' + name + '">' + options(values, current, opts) + "</select></label>";
}

function input(name, label, value, extra = "") {
  return '<label class="field">' + escapeHtml(label) + '<input name="' + name + '" value="' + escapeHtml(value || "") + '"' + extra + "></label>";
}

function textarea(name, label, value, rows) {
  return '<label class="field">' + escapeHtml(label) + '<textarea name="' + name + '" rows="' + rows + '">' + escapeHtml(value || "") + "</textarea></label>";
}

function labelPicks(h, chosen) {
  const on = new Set(chosen || []);
  return (
    '<fieldset class="picks"><legend>Labels</legend>' +
    pickable(h).map((l) => '<label class="pick"><input type="checkbox" name="labels" value="' + escapeHtml(l) + '"' + (on.has(l) ? " checked" : "") + ">" + escapeHtml(l) + "</label>").join("") +
    "</fieldset>"
  );
}

function kindPicks(kind) {
  return (
    '<div class="btnrow" role="radiogroup" aria-label="Kind">' +
    ["task", "epic"].map((k) => '<label class="pick"><input type="radio" name="kind" value="' + k + '"' + (kind === k ? " checked" : "") + ">" + k + "</label>").join("") +
    "</div>"
  );
}

/**
 * The form. values: what was posted, or createDefaults with ?epic=; epics:
 * the open epics, [{ key, summary, project }]; projects: fetchProjects', of
 * which an epic may take one; none, no such field. The task-only fields are ignored for an
 * epic, whose labels go among the other labels.
 */
export function renderCreateForm(h, values, epics, projects = []) {
  const v = { ...createDefaults(h), ...values };
  const epicOptions = epics.map((e) => [e.key, e.key + " · " + e.summary + (e.project ? " (" + e.project + ")" : "")]);
  const projectOptions = projects.filter((p) => p.status !== "closed").map((p) => [p.id, p.org + " · " + p.name]);
  return (
    '<form class="edit" method="post" action="' + escapeHtml(h.href("/new")) + '">' +
    kindPicks(v.kind) +
    input("summary", "Summary", v.summary, " required maxlength=\"255\"") +
    '<div class="grid2">' +
    select("epic", "Epic (task)", epicOptions, v.epic, { blank: true }) +
    (projectOptions.length ? select("project", "Project (epic)", projectOptions, v.project, { blank: true }) : "") +
    select("assignee", "Assignee (task)", h.actors(), v.assignee) +
    select("reviewer", "Reviewer (task)", h.actors(), v.reviewer) +
    select("priority", "Priority", PRIORITIES, v.priority) +
    "</div>" +
    labelPicks(h, v.labels) +
    textarea("checklist", "Checklist, one item per line", v.checklist, 4) +
    textarea("description", "Description, Markdown", v.description, 6) +
    '<div class="grid2">' +
    input("blocks", "Blocks (task keys)", v.blocks, ' placeholder="t12 t14"') +
    input("blocked_by", "Blocked by (task keys)", v.blocked_by, ' placeholder="t9"') +
    input("start_at", "Start date (task)", v.start_at, ' type="date"') +
    "</div>" +
    '<div class="btnrow"><button type="submit" class="btn primary">Create</button></div></form>' +
    '<p class="note" style="margin-top:var(--sp-12)">' + escapeHtml(h.text.createNote) + "</p>"
  );
}

export function renderCreatePage(h, props, { values, epics, epicsError, projects = [] }) {
  const body =
    '<div class="head"><h1 class="title">New issue</h1></div>' +
    (epicsError ? '<p class="empty">Epics unavailable: ' + escapeHtml(epicsError) + "</p>" : "") +
    renderCreateForm(h, values, epics || [], projects);
  return renderTrackerPage(h, { ...props, title: "New", current: "new", body });
}
