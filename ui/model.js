// The tracker pages' pure reads: the desk's three blocks, the counts table,
// the board's filters, the kanban's columns, an epic's children by status,
// the labels the field editor offers, an epic's colour. Views' answers in,
// plain rows out; no fetch, no markup. What a host adds (its actors, its
// labels, its marks) comes through `h` (host.js).
import { STATUSES } from "../domain/vocab.js";

/** The open statuses, in board order: the counts' columns. */
export const OPEN_STATUSES = STATUSES.filter((s) => s !== "Done");

export const EXCERPT = 140;

/** The first `max` characters of a text on one line. */
export function excerpt(text, max = EXCERPT) {
  const flat = String(text || "").replace(/\s+/g, " ").trim();
  return flat.length > max ? flat.slice(0, max - 1) + "…" : flat;
}

function firstLine(text) {
  return excerpt(String(text || "").split("\n").find((line) => line.trim()) || "");
}

// The handover is the assignee's last comment; failing that, the last one.
function handover(issue) {
  const items = (issue.comments && issue.comments.items) || [];
  const own = items.filter((c) => c.author === issue.assignee);
  const pick = own.length ? own[own.length - 1] : items[items.length - 1];
  return pick ? { author: pick.author, line: firstLine(pick.body), at: pick.created_at } : null;
}

const openCount = (links) => (links || []).filter((l) => l.status !== "Done").length;

/** Whether a host's mark says the row may be taken now: its kind comes `first`. */
export const isFirst = (h, mark) => Boolean(mark && h.kind(mark.kind).first);

/**
 * The desk, each block in its order:
 * blocking - the rows the host marks `first` (live) first, then by how many
 *   open tasks each blocks (the view's order), each with `mark`: the host's;
 * flagged - oldest flag first (the view's order), with the last comment;
 * reviews - the viewer's reviews in In Review, oldest first, with the handover.
 */
export function buildDesk(h, { blocking = [], flagged = [], reviews = [] }, { today, state = null } = {}) {
  const blockingRows = blocking.map((row) => ({
    key: row.key,
    summary: row.summary,
    priority: row.priority,
    blocks: row.blocks_open ?? openCount(row.blocks),
    mark: h.marks.of(row, state, today),
  }));
  return {
    blocking: [...blockingRows.filter((r) => isFirst(h, r.mark)), ...blockingRows.filter((r) => !isFirst(h, r.mark))],
    flagged: flagged.map((row) => ({
      key: row.key,
      summary: row.summary,
      flag: row.flag,
      lastComment: row.last_comment
        ? { author: row.last_comment.author, text: excerpt(row.last_comment.body), at: row.last_comment.created_at }
        : null,
    })),
    reviews: reviews
      .filter((issue) => issue.status === "In Review")
      .sort((a, b) => String(a.updated_at).localeCompare(String(b.updated_at)))
      .map((issue) => ({ key: issue.key, summary: issue.summary, assignee: issue.assignee, updatedAt: issue.updated_at, handover: handover(issue) })),
  };
}

const emptyCells = () => Object.fromEntries(OPEN_STATUSES.map((s) => [s, 0]));

/**
 * The counts: open tasks by assignee and status, the host's actors first in
 * their order, then any other assignee; one with no open task is left out
 * unless a column of the host's holds something for it. Epics are not
 * counted. `columns` is { kindId: { n, title } | null (unknown) } per row.
 */
export function buildCounts(h, rows, { today, state = null } = {}) {
  const cells = new Map();
  const tasks = rows.filter((row) => row.kind === "task" && OPEN_STATUSES.includes(row.status));
  for (const row of tasks) {
    const who = row.assignee || "unassigned";
    if (!cells.has(who)) cells.set(who, emptyCells());
    cells.get(who)[row.status] += 1;
  }
  const kinds = h.marks.kinds.filter((k) => k.column);
  const held = new Map(kinds.map((k) => [k.id, h.marks.cells(k, tasks, state, today)]));
  for (const map of held.values()) for (const who of (map ? map.keys() : [])) if (!cells.has(who)) cells.set(who, emptyCells());
  const known = h.actors();
  const order = [...known, ...[...cells.keys()].filter((who) => !known.includes(who)).sort()];
  return order.filter((who) => cells.has(who)).map((who) => ({
    assignee: who,
    columns: Object.fromEntries(kinds.map((k) => [k.id, held.get(k.id) ? held.get(k.id).get(who) || { n: 0 } : null])),
    counts: cells.get(who),
  }));
}

const EPIC_KEY = /^e\d+$/i;
const PROJECT_ID = /^[a-z][a-z0-9-]{0,39}$/;

/** The project a page's address names, or null. */
export function readProject(params) {
  const id = String(params.get("project") || "").trim().toLowerCase();
  return PROJECT_ID.test(id) ? id : null;
}

/**
 * The board's filters from the query string, each checked against the
 * vocabulary: a value outside it is dropped, so the page never asks the
 * tracker for something it would refuse. `who` filters by assignee, read
 * from the host's actor parameter.
 */
export function readBoardFilters(h, params) {
  const get = (name) => String(params.get(name) || "").trim();
  const filters = {};
  if (STATUSES.includes(get("status"))) filters.status = get("status");
  if (h.actors().includes(get(h.actorParam).toLowerCase())) filters.who = get(h.actorParam).toLowerCase();
  if (EPIC_KEY.test(get("epic"))) filters.epic = get("epic").toLowerCase();
  if (readProject(params)) filters.project = readProject(params);
  if (h.labelNames().includes(get("label"))) filters.label = get("label");
  if (get("view") === "list") filters.view = "list";
  return filters;
}

/** The board view's arguments for those filters. */
export function boardViewArgs(filters) {
  return {
    view: "board",
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.who ? { assignee: filters.who } : {}),
    ...(filters.epic ? { epic: filters.epic } : {}),
    ...(filters.project ? { project: filters.project } : {}),
    ...(filters.label ? { label: filters.label } : {}),
  };
}

/** The board's address with one filter changed (null removes it). */
export function boardHref(h, filters, name, value) {
  const next = { ...filters, [name]: value };
  const search = new URLSearchParams();
  for (const key of ["view", "project", "who", "status", "epic", "label"]) if (next[key]) search.set(key === "who" ? h.actorParam : key, next[key]);
  const query = search.toString();
  return h.base + "/board" + (query ? "?" + query : "");
}

/** The labels the shown rows carry, for the board's label filter. */
export function labelsOnBoard(rows) {
  return [...new Set(rows.flatMap((row) => row.labels || []))].sort();
}

/** An epic's children grouped by status, in board order, empty groups left out. */
export function childrenByStatus(children) {
  return STATUSES.map((status) => ({ status, items: children.filter((c) => c.status === status) })).filter((g) => g.items.length);
}

/** The labels an issue of `kind` carrying `has` may still take by hand: the registry's for its kind, none twice. */
export function addableLabels(h, kind, has) {
  const on = new Set(has || []);
  return h.labelNames().filter((l) => h.fitsKind(l, kind) && h.byHand(l) && !on.has(l));
}

/** An epic's colour, one of six, fixed by its key's number so it never moves between pages. */
export function epicTone(key) {
  const n = Number(String(key || "").replace(/\D/g, ""));
  return Number.isFinite(n) ? n % 6 : 0;
}

/** The Done column's window, in days. */
export const DONE_DAYS = 7;
/** Cards a kanban column shows before its "more" link to the list view. */
export const COLUMN_LIMIT = 30;

/** Whether a row passes the board's filters: the Done column's rows come unfiltered from done_recent. */
export function passesFilters(row, filters) {
  if (filters.who && row.assignee !== filters.who) return false;
  if (filters.epic && row.epic !== filters.epic) return false;
  if (filters.project && row.project !== filters.project) return false;
  if (filters.label && !(row.labels || []).includes(filters.label)) return false;
  return true;
}

/**
 * The kanban: a column per status, tasks only (an epic is not a card), Done
 * from the last DONE_DAYS. Each column: { status, total, items } with at most
 * COLUMN_LIMIT items; `total` counts them all. Cards run by key ascending, the
 * newest at the bottom. An open column past the limit shows its oldest and
 * links the rest to the list; Done keeps the view's most recent and orders those.
 */
export function buildKanban(openRows, doneRows, filters = {}) {
  return STATUSES.map((status) => {
    const source = status === "Done" ? doneRows.filter((r) => passesFilters(r, filters)) : openRows.filter((r) => r.status === status);
    const items = source.filter((r) => r.kind === "task");
    const shown = status === "Done" ? byKey(items.slice(0, COLUMN_LIMIT)) : byKey(items).slice(0, COLUMN_LIMIT);
    return { status, total: items.length, items: shown };
  });
}

const keyNumber = (key) => Number(String(key).slice(1)) || 0;
const byKey = (rows) => [...rows].sort((a, b) => keyNumber(a.key) - keyNumber(b.key));
