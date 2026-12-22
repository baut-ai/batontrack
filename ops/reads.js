/**
 * Every read: one issue, the views, and the reads over many issues (board,
 * epics, done, children, issues, resolve, inbox). The shapes are
 * domain/shapes.js; an archived task among an epic's children is
 * archivedRowShape. A full read adds the fields of ctx.fields (X4):
 * one side statement each, a chunk. The views are the policy's
 * table (ctx.views), the engine's VIEWS when it gives none.
 */
import { argError } from '../domain/refusal.js';
import { isoOf } from '../domain/vocab.js';
import { archivedRowShape, archivedShape, decodeCursor, encodeCursor, eventShape, issueShape, rowShape } from '../domain/shapes.js';
import { requiredText, unknownKey } from '../rules/general.js';
import * as q from '../queries/issues.js';
import { childRowsOf, lastComments, readEvents, readInbox, readView } from '../queries/views.js';
import { keyArg, live, liveOf } from './context.js';
import { projectArg } from './projects.js';

const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;
const EVENTS_IN_ISSUE = 20;

/** Each of ctx.fields' value for one issue, `rowsOf(i)` the rows of the i-th field's statement for it. */
const fieldValues = (ctx, rowsOf) => Object.fromEntries(ctx.fields.map((f, i) => [f.name, f.shape(rowsOf(i))]));

export async function fullIssue(ctx, row, { eventsLimit = EVENTS_IN_ISSUE } = {}) {
  const [checklist, comments, links, events, ...fields] = await Promise.all([
    q.checklistOf(ctx.db, row.id), q.commentsOf(ctx.db, row.id), q.linksOf(ctx.db, row.id), q.eventsOf(ctx.db, row.id, eventsLimit),
    ...ctx.fields.map((f) => f.statement(ctx.db, [row.id]).all()),
  ]);
  return issueShape(row, { checklist, comments, links, events, fields: fieldValues(ctx, (i) => fields[i].results) });
}

/** `rows` grouped by `column`, each group in the order the query gave. */
function grouped(rows, column) {
  const out = new Map();
  for (const r of rows) {
    if (!out.has(r[column])) out.set(r[column], []);
    out.get(r[column]).push(r);
  }
  return out;
}

/** `list` in slices of at most SIDE_CHUNK, under D1's 100 bound parameters a query. */
function chunks(list) {
  const out = [];
  for (let i = 0; i < list.length; i += q.SIDE_CHUNK) out.push(list.slice(i, i + q.SIDE_CHUNK));
  return out;
}

/** Every statement of `reads`, `{ name: [statement] }`, in one D1 batch: `{ name: rows }`, in statement order. */
async function batchRows(ctx, reads) {
  const names = Object.keys(reads);
  const out = Object.fromEntries(names.map((name) => [name, []]));
  const tagged = names.flatMap((name) => reads[name].map((st) => [name, st]));
  if (!tagged.length) return out;
  (await ctx.db.batch(tagged.map(([, st]) => st))).forEach((r, i) => out[tagged[i][0]].push(...r.results));
  return out;
}

/**
 * fullIssue for every row, in the order of `rows`, answering the same JSON:
 * each side table read once per SIDE_CHUNK issues, every read in one D1 batch,
 * instead of four reads per issue and one a field. A chunk's statements are
 * the four side tables', then one per field of ctx.fields. What board(),
 * epics(), done(), issues() and the full views of query() assemble.
 */
export async function fullIssues(ctx, rows, { eventsLimit = EVENTS_IN_ISSUE } = {}) {
  const ids = [...new Set(rows.map((r) => r.id))];
  if (!ids.length) return [];
  const sideReads = 4 + ctx.fields.length;
  const statements = [];
  for (let i = 0; i < ids.length; i += q.SIDE_CHUNK) {
    const chunk = ids.slice(i, i + q.SIDE_CHUNK);
    statements.push(q.checklistsOfMany(ctx.db, chunk), q.commentsOfMany(ctx.db, chunk), q.linksOfMany(ctx.db, chunk), q.eventsOfMany(ctx.db, chunk, eventsLimit),
      ...ctx.fields.map((f) => f.statement(ctx.db, chunk)));
  }
  const results = await ctx.db.batch(statements);
  const side = Array.from({ length: sideReads }, () => []);
  results.forEach((r, i) => side[i % sideReads].push(...r.results));
  const [checklist, comments, links, events, ...fields] = side.map((list) => grouped(list, 'issue_id'));
  return rows.map((row) => issueShape(row, {
    checklist: checklist.get(row.id) || [], comments: comments.get(row.id) || [], links: links.get(row.id) || [], events: events.get(row.id) || [],
    fields: fieldValues(ctx, (i) => fields[i].get(row.id) || []),
  }));
}

export async function archived(ctx, key) {
  const row = await q.archivedByKey(ctx.db, key);
  if (!row) throw unknownKey(key);
  return archivedShape(row, await q.archiveComments(ctx.db, key));
}

/** One issue, live or archived, as task_get answers it. */
export async function get(ctx, actor, args = {}) {
  const k = keyArg(ctx, args.key);
  const row = await live(ctx, args.key, { write: false });
  if (!row) return archived(ctx, k.key);
  return fullIssue(ctx, row);
}

export async function archiveGet(ctx, actor, args = {}) {
  if (ctx.legacyForm === null) throw argError('this board has no archive: its policy names no legacy keys.');
  const k = keyArg(ctx, args.key);
  if (!k || k.form !== 'legacy') throw argError(ctx.legacyForm ? `key is an archived ${ctx.legacyForm}.` : 'key is an archived legacy key.');
  return archived(ctx, k.key);
}

export const pageArgs = (args) => {
  const limit = Math.min(MAX_LIMIT, Math.max(1, Number(args.limit) || DEFAULT_LIMIT));
  return { limit, offset: decodeCursor(args.cursor) };
};

export const page = (view, total, items, { limit, offset }) =>
  ({ view, total, items, cursor: offset + items.length < total ? encodeCursor(offset + limit) : null });

/**
 * A page of view rows as the Row shape, or with `full` as the Issue shape. A
 * view row lacks the issue's own columns, so those are read again by key, at
 * most SIDE_CHUNK keys a statement, in one D1 batch; fullIssues does the rest.
 */
export async function rowsOut(ctx, rows, full) {
  if (!full) return rows.map(rowShape);
  const read = await batchRows(ctx, { issues: chunks(rows.map((r) => r.key)).map((c) => q.issueRowsOfKeys(ctx.db, c)) });
  const byKey = new Map(read.issues.map((r) => [r.key, r]));
  return fullIssues(ctx, rows.map((r) => byKey.get(r.key)));
}

async function inboxView(ctx, role, args, p) {
  const since = args.since ? String(args.since) : '1970-01-01T00:00:00Z';
  const { total, rows } = await readInbox(ctx.db, role, since, p);
  return page('inbox', total, rows.map((c) => ({ id: c.id, key: c.key, author: c.author, body: c.body, created_at: c.created_at,
    mentions: JSON.parse(c.mentions_json || '[]') })), p);
}

/**
 * The live row a view's filter names, or null when it names an archived issue:
 * the view then answers an empty page, since nothing live hangs on an
 * archived key. An unknown key is refused as anywhere else.
 */
const filterRow = (ctx, key) => live(ctx, key, { write: false });

const empty = (view, p) => page(view, 0, [], p);

async function eventsView(ctx, args, p) {
  const row = args.key ? await filterRow(ctx, args.key) : undefined;
  if (row === null) return empty('events', p);
  const { total, rows } = await readEvents(ctx.db, { issueId: row?.id, actor: args.who, since: args.since }, p);
  return page('events', total, rows.map(eventShape), p);
}

/** The parameters a named view reads, its filters resolved; null when a filter names an archived issue. */
async function viewParams(ctx, view, args, role) {
  const params = { ...args, role };
  const epicKey = view === 'epic_children' ? requiredText(args, 'epic') : view === 'board' ? args.epic : null;
  if (epicKey) {
    const row = await filterRow(ctx, epicKey);
    if (!row) return null;
    params.epic = row.key;
  }
  if (view === 'done_recent') params.since = isoOf(Date.parse(ctx.now()) - (Number(args.days) || 7) * 864e5);
  if (view === 'search') params.text = requiredText(args, 'text');
  return params;
}

export async function query(ctx, actor, args = {}) {
  const view = args.view;
  const p = pageArgs(args);
  const role = args.role ? String(args.role).toLowerCase() : actor;
  if (args.project !== undefined && ['inbox', 'events'].includes(view)) throw argError(`the view ${view} takes no project.`);
  if (view === 'inbox') return inboxView(ctx, role, args, p);
  if (view === 'events') return eventsView(ctx, args, p);
  if (!ctx.views[view]) throw argError(`view is one of: ${[...Object.keys(ctx.views), 'inbox', 'events'].join(', ')}.`);
  const project = args.project === undefined ? null : (await projectArg(ctx, args.project)).id;
  const params = await viewParams(ctx, view, args, role);
  if (!params) return empty(view, p);
  const { total, rows } = await readView(ctx.db, ctx.views[view], params, { today: ctx.now().slice(0, 10), project, ...p });
  const items = await rowsOut(ctx, rows, args.full === true);
  if (view === 'flagged') {
    const last = await lastComments(ctx.db, rows.map((r) => r.id));
    items.forEach((it, i) => { it.last_comment = last[rows[i].id] || null; });
  }
  return page(view, total, items, p);
}

export const board = async (ctx) => fullIssues(ctx, await q.openIssueRows(ctx.db));
/** Every epic, its events whole: a reader can replay who set each of its labels. */
export const epics = async (ctx) => fullIssues(ctx, await q.epicRows(ctx.db), { eventsLimit: 1000 });

/**
 * The archive's side of an epic filter: the legacy keys a caller's epic keys
 * stand for, as `Map(legacy key -> the key the caller gave)`. A live epic
 * stands for its `legacy_key`; a legacy key for itself; an epic created here,
 * or an unknown key, for nothing, since no archived task hangs on it. Two
 * keys for one legacy key: the later one takes it. `legacyOf(key)` is the
 * `legacy_key` of the live row a `t`/`e` key names.
 */
function parentMap(ctx, epicKeys, legacyOf) {
  const out = new Map();
  for (const input of epicKeys) {
    const k = keyArg(ctx, input);
    const legacy = !k ? null : k.form === 'legacy' ? k.key : legacyOf(k.key);
    if (legacy) out.set(legacy, input);
  }
  return out;
}

/** done()'s window and length: since `days` ago, at most 500 issues, 100 unless asked. */
export const doneBounds = (ctx, filter = {}) => ({
  since: filter.days ? isoOf(Date.parse(ctx.now()) - Number(filter.days) * 864e5) : null,
  limit: Math.min(500, Number(filter.limit) || 100),
});

/** done(filter): issues in Done by every given filter, newest first, events whole. */
export async function done(ctx, filter = {}) {
  const rows = await q.doneRows(ctx.db, { ...filter, ...doneBounds(ctx, filter) });
  return fullIssues(ctx, rows, { eventsLimit: 1000 });
}

/** The widest window doneWindow reads: about two months, five weeks of counts and room to spare. */
export const DONE_WINDOW_DAYS = 62;

const instant = (value, name) => {
  const ms = Date.parse(String(value ?? ''));
  if (!value || Number.isNaN(ms)) throw argError(`${name} is an ISO instant.`);
  return ms;
};

const jsonList = (text) => {
  try {
    const v = JSON.parse(text || '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

/**
 * doneWindow({ since, until }): every task resolved in the window, live and
 * archived alike, as { key, legacy_key, archived, summary, labels, epic,
 * epic_labels, resolved_at }, oldest first and never cut short: what a count
 * of closed work by week reads. `until` defaults to now; the window is at
 * most DONE_WINDOW_DAYS.
 */
export async function doneWindow(ctx, args = {}) {
  const from = instant(args.since, 'since');
  const to = args.until === undefined || args.until === null ? Date.parse(ctx.now()) : instant(args.until, 'until');
  if (to <= from) throw argError('until is after since.');
  if (to - from > DONE_WINDOW_DAYS * 864e5) throw argError(`The window is at most ${DONE_WINDOW_DAYS} days.`);
  // Millisecond form: a stored instant with or without milliseconds compares in order against it.
  const { live, archived } = await q.doneWindowRows(ctx.db, new Date(from).toISOString(), new Date(to).toISOString());
  const shape = (row, isArchived) => ({
    key: row.key, legacy_key: row.legacy_key ?? null, archived: isArchived, summary: row.summary,
    labels: jsonList(row.labels_json), epic: row.epic ?? null, epic_labels: jsonList(row.epic_labels_json), resolved_at: row.resolved_at,
  });
  return [...live.map((r) => shape(r, false)), ...archived.map((r) => shape(r, true))]
    .sort((a, b) => Date.parse(a.resolved_at) - Date.parse(b.resolved_at));
}

/**
 * The live row each epic key names, `Map(input -> row | null)`, null for an
 * archived legacy key: what the epic_children view resolves one key at a time,
 * the first bad key in the caller's order refused as it refuses it. One D1 batch.
 */
async function epicRows(ctx, epicKeys) {
  const parsed = epicKeys.map((input) => {
    const text = typeof input === 'string' ? input.trim() : '';
    return { input, text, k: keyArg(ctx, text) };
  });
  const wanted = (form) => [...new Set(parsed.filter(({ k }) => k?.form === form).map(({ k }) => k.key))];
  const read = await batchRows(ctx, {
    byKey: chunks(wanted('live')).map((c) => q.issueIdsByKeys(ctx.db, c)),
    byLegacy: chunks(wanted('legacy')).map((c) => q.issueIdsByLegacyKeys(ctx.db, c)),
    archived: chunks(wanted('legacy')).map((c) => q.archivedKeys(ctx.db, c)),
  });
  const rowOf = new Map([...read.byKey.map((r) => [r.key, r]), ...read.byLegacy.map((r) => [`legacy:${r.legacy_key}`, r])]);
  const inArchive = new Set(read.archived.map((r) => r.key));
  const out = new Map();
  for (const { input, text, k } of parsed) {
    requiredText({ epic: input }, 'epic');
    const row = k && rowOf.get(k.form === 'live' ? k.key : `legacy:${k.key}`);
    out.set(input, liveOf(ctx, text, k, row, inArchive.has(k?.key), { write: false }));
  }
  return out;
}

/** Keys in the order of the numbers in them. */
const byNumber = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });

/**
 * Every task of each epic in every status, Row shape; the archive's tasks of
 * an epic that has a `legacy_key` included, by their keys' numbers. Two D1 batches however many epics:
 * the keys, then every epic's live and archived tasks, each list built here.
 */
export async function children(ctx, epicKeys = []) {
  const rows = await epicRows(ctx, epicKeys);
  const found = [...rows.values()].filter(Boolean);
  const legacyOf = new Map(found.map((r) => [r.key, r.legacy_key]));
  const parents = parentMap(ctx, epicKeys, (key) => legacyOf.get(key));
  const read = await batchRows(ctx, {
    live: chunks([...new Set(found.map((r) => r.id))]).map((c) => childRowsOf(ctx.db, c)),
    archived: chunks([...parents.keys()]).map((c) => q.archivedTasksOfMany(ctx.db, c)),
  });
  const liveOfEpic = grouped(read.live, 'epic');
  const archivedOf = grouped(read.archived, 'parent_key');
  const parentOf = new Map([...parents].map(([legacy, input]) => [input, legacy]));
  const out = {};
  for (const k of epicKeys) {
    const row = rows.get(k);
    // Cut where the view's page cut it: MAX_LIMIT live tasks an epic.
    const liveRows = (row ? liveOfEpic.get(row.key) || [] : []).slice(0, MAX_LIMIT).map(rowShape);
    // A task reopened in the tracker it came from after the archive was taken is a live row now, under its legacy key.
    const taken = new Set(liveRows.map((r) => r.legacy_key).filter(Boolean));
    const archived = (archivedOf.get(parentOf.get(k)) || []).filter((a) => !taken.has(a.key))
      .map((a) => archivedRowShape(a, k)).sort((a, b) => byNumber(a.key, b.key));
    out[k] = [...liveRows, ...archived];
  }
  return out;
}

/**
 * `{ key: issue | null }` for each key as given: the live row a `t`/`e` key or
 * a legacy key names, assembled whole; null for an archived, unknown or
 * malformed key. One read per key form and one batch for the issues.
 */
export async function issues(ctx, keys = []) {
  if (keys.length > 50) throw argError('issues takes at most 50 keys.');
  const parsed = keys.map((input) => [input, keyArg(ctx, input)]);
  const wanted = (form) => [...new Set(parsed.filter(([, k]) => k && k.form === form).map(([, k]) => k.key))];
  const [byKey, byLegacy] = await Promise.all([q.issuesByKeys(ctx.db, wanted('live')), q.issuesByLegacyKeys(ctx.db, wanted('legacy'))]);
  const rowOf = new Map([...byKey.map((r) => [r.key, r]), ...byLegacy.map((r) => [`legacy:${r.legacy_key}`, r])]);
  const found = (k) => (!k ? null : rowOf.get(k.form === 'live' ? k.key : `legacy:${k.key}`) || null);
  const rows = [...new Map(parsed.map(([, k]) => found(k)).filter(Boolean).map((r) => [r.id, r])).values()];
  const shaped = new Map((await fullIssues(ctx, rows, { eventsLimit: 1000 })).map((issue, i) => [rows[i].id, issue]));
  const out = {};
  for (const [input, k] of parsed) {
    const row = found(k);
    out[input] = row ? shaped.get(row.id) : null;
  }
  return out;
}

export async function resolve(ctx, keys = []) {
  const out = {};
  for (const input of keys) {
    const k = keyArg(ctx, input);
    if (!k) { out[input] = null; continue; }
    const row = k.form === 'live' ? await q.issueByKey(ctx.db, k.key) : await q.issueByLegacyKey(ctx.db, k.key);
    if (row) { out[input] = { key: row.key, status: row.status, archived: false }; continue; }
    const a = k.form === 'legacy' ? await q.archivedByKey(ctx.db, k.key) : null;
    out[input] = a ? { key: a.key, status: a.status, archived: true } : null;
  }
  return out;
}

export async function inbox(ctx, role, since) {
  const items = [];
  let cursor = null;
  do {
    const p = await query(ctx, role, { view: 'inbox', role, since, limit: MAX_LIMIT, cursor });
    items.push(...p.items);
    cursor = p.cursor;
  } while (cursor);
  return items;
}
