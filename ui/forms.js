// The tracker pages' writes as plans: each form's fields in, the tracker calls
// it makes out, in order. Pure. client.js runs a plan and stops at the first refused step, so
// the order here is the guarantee: a comment goes before the flag it answers
// and before the move it explains.
//
// A plan is { steps: [{ call, args }] } or { invalid: text } when the form
// itself is incomplete; the tracker's own rules decide everything else.
// `form` is a FormData, or anything with get(name) and getAll(name).
import { PRIORITIES, RESOLUTIONS, STATUSES } from "../domain/vocab.js";
import { LINK_DIRS } from "./links.js";

const text = (form, name) => String(form.get(name) ?? "").trim();
// A body keeps its own line breaks; only its ends are trimmed.
const body = (form, name) => String(form.get(name) ?? "").replace(/\r\n?/g, "\n").trim();
const words = (value) => String(value || "").split(/[\s,]+/).map((w) => w.trim()).filter(Boolean);
const lines = (value) => String(value || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

const comment = (key, value) => ({ call: "comment", args: { key, body: value } });

export function planComment(key, form) {
  const value = body(form, "body");
  if (!value) return { invalid: "Write the comment first." };
  return { steps: [comment(key, value)] };
}


// A move button's value: a status, or "Done:<resolution>".
export function parseMove(value) {
  const [to, resolution] = String(value || "").split(":");
  if (!STATUSES.includes(to)) return null;
  if (to !== "Done") return resolution ? null : { to };
  return RESOLUTIONS.includes(resolution) ? { to, resolution } : null;
}

export function planMove(key, form) {
  const move = parseMove(form.get("to"));
  if (!move) return { invalid: "Pick one of the moves shown." };
  return withComment(key, form, [{ call: "transition", args: { key, ...move } }]);
}

// The composer's text, when filled, goes first: the comment explains the action after it.
const withComment = (key, form, steps) => {
  const value = body(form, "body");
  return { steps: [...(value ? [comment(key, value)] : []), ...steps] };
};

/** Accept a task in review: Done with resolution done, the comment optional. */
export function planAccept(key, form) {
  return withComment(key, form, [{ call: "transition", args: { key, to: "Done", resolution: "done" } }]);
}

/** Return it to In Progress, the comment optional. */
export function planReturn(key, form) {
  return withComment(key, form, [{ call: "transition", args: { key, to: "In Progress" } }]);
}

/** Set or clear the flag (`flag`: set or clear), the comment optional and first. */
export function planFlag(key, form) {
  const value = text(form, "flag");
  if (value !== "set" && value !== "clear") return { invalid: "Pick Flag or Clear flag." };
  return withComment(key, form, [{ call: "update", args: { key, flag: value === "set" } }]);
}

/**
 * The checklist switches: one checklist_set for the items whose switch moved.
 * The form carries every item shown (`item`), the ones switched on (`done`)
 * and each item's state when the page was drawn (`was-<id>`).
 */
export function planChecklist(key, form) {
  const on = new Set(form.getAll("done").map(String));
  const items = [];
  for (const id of form.getAll("item").map(String)) {
    if (!/^\d+$/.test(id)) continue;
    const state = on.has(id) ? "done" : "todo";
    if (state !== text(form, "was-" + id)) items.push({ id: Number(id), state });
  }
  if (!items.length) return { invalid: "No switch moved." };
  return { steps: [{ call: "checklistSet", args: { key, items } }] };
}

/** OK on the comments shown: one comment_ack with their ids. */
export function planAck(key, form) {
  const ids = form.getAll("id").map(String).filter((id) => /^\d+$/.test(id)).map(Number);
  if (!ids.length) return { invalid: "No comment to mark." };
  return { steps: [{ call: "ack", args: ids }] };
}

// The label chips: each label the page showed comes back as `labels_shown`,
// and as `labels_keep` while its chip stays; one picked from the add menu
// comes as `labels_add`. Only a shown chip crossed out is removed, so a label
// another actor added after the page rendered survives the Save. An add the
// issue already carries, or named twice, is one label: never a duplicate.
function labelChanges(issue, form) {
  const has = new Set(issue.labels || []);
  const add = [...new Set(form.getAll("labels_add").map(String))].filter((l) => l && !has.has(l));
  const keep = new Set(form.getAll("labels_keep").map(String));
  const remove = [...new Set(form.getAll("labels_shown").map(String))].filter((l) => has.has(l) && !keep.has(l));
  return { ...(add.length ? { labels_add: add } : {}), ...(remove.length ? { labels_remove: remove } : {}) };
}

// The update's own fields: summary, priority, start date and labels that differ from the issue's.
function fieldChanges(issue, form) {
  const changes = { ...labelChanges(issue, form) };
  const summary = text(form, "summary");
  const priority = text(form, "priority");
  if (summary && summary !== issue.summary) changes.summary = summary;
  if (PRIORITIES.includes(priority) && priority !== issue.priority) changes.priority = priority;
  // An empty field clears the date (the tracker takes "" as null); a task only.
  if (issue.kind === "task" && form.has("start_at") && text(form, "start_at") !== String(issue.start_at || "").slice(0, 10)) changes.start_at = text(form, "start_at");
  return changes;
}

/**
 * The fields form, against the issue as it stands now: one update for the
 * fields that changed (task_update, or epic_update on an epic), the reviewer
 * (reviewer_set, one of `actors`), then the description.
 */
export function planFields(issue, form, { actors = [] } = {}) {
  const key = issue.key;
  const changes = fieldChanges(issue, form);
  const steps = [];
  if (Object.keys(changes).length) steps.push({ call: issue.kind === "epic" ? "epicUpdate" : "update", args: { key, ...changes } });
  const reviewer = text(form, "reviewer");
  if (issue.kind === "task" && actors.includes(reviewer) && reviewer !== (issue.reviewer || "")) steps.push({ call: "reviewerSet", args: { key, reviewer } });
  if (form.has("description") && body(form, "description") !== String(issue.description || "").trim()) {
    steps.push({ call: "descriptionSet", args: { key, description: body(form, "description") } });
  }
  if (!steps.length) return { invalid: "Nothing changed." };
  return { steps };
}

/**
 * Add link: one link_set, the blocker first. `dir` blocks makes this issue
 * the blocker of `other`; blocked_by makes `other` its blocker. `hit` is what
 * the tracker resolved `other` to: a key the tracker does not hold, or holds
 * only in the archive, is refused here, before any write. Whatever else is
 * wrong with the pair (an epic, a cycle) is the tracker's to refuse.
 */
export function planLink(key, form, hit) {
  const dir = text(form, "dir");
  const other = text(form, "other");
  if (!LINK_DIRS.includes(dir)) return { invalid: "Pick This task blocks or This task is blocked by." };
  if (!other) return { invalid: "Pick a task from the results." };
  if (!hit) return { invalid: "No issue " + other + ": pick a task from the results." };
  if (hit.archived) return { invalid: other + " is archived: a link joins two live tasks." };
  const args = dir === "blocks" ? { blocker: key, blocked: hit.key } : { blocker: hit.key, blocked: key };
  return { steps: [{ call: "linkSet", args }] };
}

/** Remove on a link card: one link_remove of the pair the card shows, one end this issue. */
export function planUnlink(key, form) {
  const blocker = text(form, "blocker");
  const blocked = text(form, "blocked");
  if (!blocker || !blocked) return { invalid: "The link to remove is missing." };
  if (blocker !== key && blocked !== key) return { invalid: "That link is not " + key + "'s." };
  return { steps: [{ call: "linkRemove", args: { blocker, blocked } }] };
}

/** What the create form posted, as it re-fills the form after a refusal. */
export function readCreateValues(form) {
  return {
    kind: text(form, "kind") === "epic" ? "epic" : "task",
    epic: text(form, "epic"),
    project: text(form, "project"),
    summary: text(form, "summary"),
    assignee: text(form, "assignee"),
    reviewer: text(form, "reviewer"),
    priority: text(form, "priority"),
    labels: form.getAll("labels").map(String),
    checklist: body(form, "checklist"),
    description: body(form, "description"),
    blocks: text(form, "blocks"),
    blocked_by: text(form, "blocked_by"),
    start_at: text(form, "start_at"),
  };
}

const optional = (name, value) => (value && value.length ? { [name]: value } : {});

/** task_create's or epic_create's arguments from the create form. */
export function planCreate(values) {
  if (!values.summary) return { invalid: "A summary is required." };
  const common = {
    summary: values.summary,
    priority: values.priority,
    checklist: lines(values.checklist),
    ...optional("description", values.description),
  };
  if (values.kind === "epic") return { steps: [{ call: "epicCreate", args: { ...common, labels: values.labels, ...optional("project", values.project) } }] };
  const args = {
    ...common,
    epic: values.epic,
    assignee: values.assignee,
    reviewer: values.reviewer,
    labels: [...new Set(values.labels)],
    ...optional("blocks", words(values.blocks)),
    ...optional("blocked_by", words(values.blocked_by)),
    ...optional("start_at", values.start_at),
  };
  return { steps: [{ call: "create", args }] };
}

// The verdict's words for each write that went through.
const DONE_TEXT = {
  comment: "Comment added.",
  move: "Moved.",
  accept: "Accepted: Done.",
  flag: "Flag updated.",
  return: "Returned to In Progress.",
  checklist: "Checklist saved.",
  ack: "Marked as seen.",
  fields: "Saved.",
  create: "Created.",
  link: "Link added.",
  unlink: "Link removed.",
};

/**
 * The verdict a write leaves for the page it returns to: the tracker's
 * refusal text unchanged, with its rule and what went through before it.
 */
export function verdictOf(form, outcome) {
  if (outcome.invalid) return { ok: false, text: outcome.invalid };
  // link_set on a pair already linked writes nothing and says so (unchanged).
  if (outcome.ok && form === "link" && outcome.last && outcome.last.unchanged) return { ok: true, text: "Already linked: nothing changed." };
  if (outcome.ok) return { ok: true, text: DONE_TEXT[form] || "Done." };
  const refusal = outcome.refusal || {};
  return {
    ok: false,
    text: refusal.text || outcome.error || "The tracker refused the write.",
    ...(refusal.rule ? { rule: refusal.rule } : {}),
    ...(outcome.done && outcome.done.length ? { done: outcome.done } : {}),
  };
}
