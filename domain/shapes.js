/**
 * The shapes every surface returns: Issue, Row, Page, and an archived issue.
 * Pure: database rows in, JSON out. One shape for MCP, RPC and REST.
 *
 * A policy adds fields to the Issue shape of every full read (`fields`): each
 * `{ name, statement(db, ids), shape(rows) }`, its statement sent once per
 * chunk of issues in the read's batch, its rows carrying `issue_id`, and
 * `shape` given one issue's rows. A field whose shape answers null or
 * undefined adds no key. A field named like a key the engine writes on an
 * issue is refused when the tracker starts (checkFields).
 */

const parseList = (json) => {
  try {
    const v = JSON.parse(json || '[]');
    return Array.isArray(v) ? v.filter((x) => x !== null) : [];
  } catch {
    return [];
  }
};

export const labelsOf = (row) => parseList(row.labels_json);

const flagOf = (row) => (row.flagged_at ? { at: row.flagged_at, by: row.flagged_by } : null);

/** The rule state of an issue: what the rules read. */
export function stateOf(row) {
  return {
    id: row.id,
    key: row.key,
    kind: row.kind,
    num: row.num,
    legacy_key: row.legacy_key,
    status: row.status,
    priority: row.priority,
    assignee: row.assignee,
    reviewer: row.reviewer ?? null,
    created_by: row.created_by,
    epic: row.epic,
    project: row.project ?? null,
    labels: labelsOf(row),
    flagged: Boolean(row.flagged_at),
    desc_rev: row.desc_rev,
    description: row.description,
  };
}

export const eventShape = (e) => ({
  id: e.id, at: e.at, actor: e.actor, kind: e.kind, ...(e.key ? { key: e.key } : {}),
  field: e.field, item: e.item, from: e.from_value, to: e.to_value,
});

const linkShape = ({ key, legacy_key, status }) => ({ key, ...(legacy_key ? { legacy_key } : {}), status });

/** The fields that answered a value, in the policy's order. */
const present = (fields) => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null && value !== undefined));

/**
 * The Issue: the row and everything that hangs on it. `fields` is
 * `{ name: value }` of the policy's fields, in their order, after the events.
 */
export function issueShape(row, { checklist = [], comments = [], links = [], events = [], fields = {} } = {}) {
  const labels = labelsOf(row);
  const items = comments.map((c) => ({
    id: c.id,
    author: c.author,
    ...(c.legacy_author ? { legacy_author: c.legacy_author } : {}),
    ...(c.legacy_id ? { legacy_id: c.legacy_id } : {}),
    body: c.body,
    created_at: c.created_at,
    mentions: parseList(c.mentions_json),
    acks: parseList(c.acks_json),
  }));
  return {
    key: row.key,
    kind: row.kind,
    legacy_key: row.legacy_key ?? null,
    ...(row.legacy_key ? { legacy_updated: row.legacy_updated ?? null } : {}),
    summary: row.summary,
    status: row.status,
    resolution: row.resolution ?? null,
    priority: row.priority,
    epic: row.epic ?? null,
    project: row.project ?? null,
    assignee: row.assignee ?? null,
    created_by: row.created_by,
    reviewer: row.reviewer ?? null,
    labels,
    flag: flagOf(row),
    start_at: row.start_at ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    resolved_at: row.resolved_at ?? null,
    description: row.description,
    desc_rev: row.desc_rev,
    blocks: links.filter((l) => l.dir === 'blocks').map(linkShape),
    blocked_by: links.filter((l) => l.dir === 'blocked_by').map(linkShape),
    checklist: checklist.map((c) => ({
      id: c.id, position: c.position, text: c.text, state: c.state, item_key: c.item_key ?? null, updated_by: c.updated_by, updated_at: c.updated_at,
      ...(c.legacy_local_id ? { legacy_local_id: c.legacy_local_id } : {}),
    })),
    comments: { total: items.length, items },
    events: events.map(eventShape),
    ...present(fields),
    ...(row.kind === 'epic' ? epicExtras(row) : {}),
  };
}

/**
 * An epic's rollover chain: the epic it continues and the one that continues
 * it; with the epics read, its tasks in every status.
 */
function epicExtras(row) {
  return {
    succeeds: row.succeeds ?? null,
    successor: row.successor ?? null,
    ...(row.child_count !== undefined ? { children: row.child_count } : {}),
  };
}

/** A view's row without `full`. */
export function rowShape(row) {
  const labels = labelsOf(row);
  return {
    key: row.key,
    kind: row.kind,
    legacy_key: row.legacy_key ?? null,
    summary: row.summary,
    status: row.status,
    priority: row.priority,
    epic: row.epic ?? null,
    project: row.project ?? null,
    assignee: row.assignee ?? null,
    reviewer: row.reviewer ?? null,
    labels,
    flag: flagOf(row),
    start_at: row.start_at ?? null,
    updated_at: row.updated_at,
    blocked_by_open: row.blocked_by_open,
    blocks_open: row.blocks_open,
    checklist: { done: row.checklist_done, waived: row.checklist_waived ?? 0, total: row.checklist_total },
  };
}

/** An archived issue, as the archive's read and a read of an archived key return it. */
export function archivedShape(row, comments) {
  const json = (s, d) => {
    try { return JSON.parse(s); } catch { return d; }
  };
  return {
    key: row.key,
    archived: true,
    kind: row.kind,
    summary: row.summary,
    status: row.status,
    resolution: row.resolution,
    priority: row.priority,
    epic: row.parent_key,
    assignee: row.assignee,
    created_by: row.created_by,
    labels: json(row.labels, []),
    links: json(row.links, []),
    checklist: json(row.checklist, []),
    legacy_people: json(row.legacy_people, null),
    description: row.description,
    created_at: row.created_at,
    resolved_at: row.resolved_at,
    comments: { total: comments.length, items: comments.map((c) => ({ id: c.id, author: c.author, ...(c.legacy_author ? { legacy_author: c.legacy_author } : {}), body: c.body, created_at: c.created_at })) },
  };
}

/**
 * An archived task among live ones, as an epic's children list it: the Row
 * shape, or with `full` the Issue's, of what the archive holds. The archive
 * keeps no reviewer, so `reviewer` is null, and its labels are as it holds
 * them: a policy that reads more from them maps the answer.
 */
export function archivedRowShape(row, epic, { full = false } = {}) {
  const json = (s, d) => {
    try { return JSON.parse(s); } catch { return d; }
  };
  const checklist = json(row.checklist, []);
  const base = {
    key: row.key,
    kind: row.kind,
    legacy_key: null,
    archived: true,
    summary: row.summary,
    status: row.status,
    resolution: row.resolution ?? null,
    priority: row.priority,
    epic: epic ?? row.parent_key ?? null,
    project: null,
    assignee: row.assignee ?? null,
    created_by: row.created_by ?? null,
    reviewer: null,
    labels: json(row.labels, []),
    flag: null,
    start_at: null,
    created_at: row.created_at,
    updated_at: row.resolved_at ?? row.created_at,
    resolved_at: row.resolved_at ?? null,
  };
  if (!full) {
    const count = (state) => checklist.filter((c) => c.state === state).length;
    return { ...base, blocked_by_open: 0, blocks_open: 0, checklist: { done: count('done'), waived: count('waived'), total: checklist.length } };
  }
  return {
    ...base,
    description: row.description ?? '',
    desc_rev: 0,
    blocks: [],
    blocked_by: [],
    checklist: checklist.map((c, i) => ({ id: i + 1, position: i + 1, text: c.text, state: c.state })),
    comments: { total: 0, items: [] },
    events: [],
  };
}

/**
 * Every key the engine writes on an issue it returns: the Issue, the Row,
 * an archived issue, and what a read adds (`moves`, `last_comment`). A
 * policy's field takes none of them.
 */
export const ISSUE_NAMES = /* @__PURE__ */ Object.freeze([
  'key', 'kind', 'legacy_key', 'legacy_updated', 'summary', 'status', 'resolution', 'priority', 'epic', 'project', 'assignee', 'created_by',
  'reviewer', 'labels', 'flag', 'start_at', 'created_at', 'updated_at', 'resolved_at', 'description', 'desc_rev', 'blocks',
  'blocked_by', 'checklist', 'comments', 'events', 'succeeds', 'successor', 'children', 'blocked_by_open', 'blocks_open',
  'archived', 'links', 'legacy_people', 'moves', 'last_comment',
]);

/**
 * A policy's `fields` as the tracker holds them from its start, frozen: a
 * list of `{ name, statement, shape }`, each name a word the engine does not
 * write on an issue and no other field takes, `statement` and `shape`
 * functions. Anything else throws a TypeError, so the tracker does not start.
 */
export function checkFields(fields = []) {
  if (!Array.isArray(fields)) throw new TypeError('fields is a list of { name, statement, shape }.');
  const seen = new Set();
  for (const field of fields) {
    const name = field?.name;
    if (typeof name !== 'string' || !/^[a-z][a-z0-9_]*$/.test(name)) {
      throw new TypeError(`a field's name is a lower-case word; ${JSON.stringify(name ?? null)} is not one.`);
    }
    if (ISSUE_NAMES.includes(name)) throw new TypeError(`the field ${name} takes a key the engine writes on an issue.`);
    if (seen.has(name)) throw new TypeError(`two fields are named ${name}.`);
    if (typeof field.statement !== 'function') throw new TypeError(`the field ${name} has no statement(db, ids).`);
    if (typeof field.shape !== 'function') throw new TypeError(`the field ${name} has no shape(rows).`);
    seen.add(name);
  }
  return Object.freeze([...fields]);
}

/** The page cursor: an opaque offset. */
export const encodeCursor = (offset) => btoa(JSON.stringify({ o: offset }));

export function decodeCursor(cursor) {
  if (!cursor) return 0;
  try {
    const o = JSON.parse(atob(String(cursor))).o;
    return Number.isInteger(o) && o >= 0 ? o : 0;
  } catch {
    return 0;
  }
}
