// The reads over many issues assembled in batches (fullIssues, children, the
// full views of query) answer what the one-by-one reads answered (fullIssue,
// four reads an issue; children, five an epic), byte for byte: the same
// issues, in the same order, each in the same shape, archived links and the
// legacy fields of imported issues included. Over a board of more issues than
// one chunk holds, so the chunk seams are crossed, and under D1's 100 bound
// parameters a query. The participants are made up, the legacy keys OLD-<n>,
// the field a count of a comment's acks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyDb } from '../queries/board.fixture.mjs';
import { parseKey } from '../domain/keys.js';
import { archivedRowShape } from '../domain/shapes.js';
import { VIEWS } from '../queries/views.js';
import * as q from '../queries/issues.js';
import * as reads from './reads.js';
import { fullIssue } from './reads.js';
import { legacyForm, live } from './context.js';

const LEGACY = { pattern: /^old-([1-9]\d*)$/i, canonical: (m) => `OLD-${m[1]}` };
const keyOf = (input) => parseKey(input, LEGACY);
const byNumber = (a, b) => a.localeCompare(b, undefined, { numeric: true });

/** X4's field here: how many acks the issue's comments hold, absent at none. */
const fields = [{
  name: 'acks',
  statement: (db, ids) => db.prepare(`SELECT c.issue_id, count(*) AS n FROM comment_acks a JOIN comments c ON c.id = a.comment_id
    WHERE c.issue_id IN (${ids.map(() => '?').join(', ')}) GROUP BY c.issue_id`).bind(...ids),
  shape: (rows) => (rows.length ? rows[0].n : null),
}];

const NOW = '2026-10-26T12:00:00Z';
// Two in five Done, every other status among the rest.
const STATUSES = ['Selected', 'Done', 'In Review', 'QA', 'Done', 'In Progress', 'Done', 'In Review', 'QA', 'Done'];
const PEOPLE = ['ana', 'ben', 'cleo', 'dora', 'eli', 'fay'];
const REVIEWERS = ['ben', 'cleo', 'ana', 'eli', 'fay'];
const TASKS = 320;
const EPICS = 6;

/** A deterministic sequence: the board is the same on every run. */
function prng(seed) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

const at = (minutes) => new Date(Date.parse('2026-10-01T00:00:00Z') + minutes * 60_000).toISOString().replace('.000Z', 'Z');

/** `value` where `cond` holds, else null: the nullable columns of the fixture. */
const when = (cond, value) => (cond ? value : null);

const ISSUE_INSERT = `INSERT INTO issues (id, kind, num, key, legacy_key, legacy_updated, summary, description, desc_rev, status, resolution,
  resolved_at, priority, parent_id, assignee, reviewer, created_by, start_at, flagged_at, flagged_by, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
const LABEL_INSERT = 'INSERT INTO issue_labels (issue_id, label, set_by, set_at) VALUES (?, ?, ?, ?)';

/** Six epics: three imported (OLD-1001..1003), the last one Done. */
function seedEpics(raw, { pick }) {
  const issue = raw.prepare(ISSUE_INSERT);
  const label = raw.prepare(LABEL_INSERT);
  for (let n = 1; n <= EPICS; n += 1) {
    const legacy = when(n <= 3, `OLD-${1000 + n}`);
    const done = n === EPICS;
    issue.run(n, 'epic', n, `e${n}`, legacy, when(legacy, at(n)), `Epic ${n}`, `DoD ${n}`, 1, ['Selected', 'Done'][Number(done)], when(done, 'done'),
      when(done, at(900)), pick(['Highest', 'High', 'Medium']), null, null, null, 'ana', null, null, null, at(n), at(n + 1));
    label.run(n, ['north', 'south'][n % 2], 'ana', at(n));
  }
}

/** The tasks: every status, two in five Done (STATUSES), one in three imported, some flagged or deferred. */
function seedTasks(raw, { r, pick }) {
  const issue = raw.prepare(ISSUE_INSERT);
  const label = raw.prepare(LABEL_INSERT);
  for (let n = 1; n <= TASKS; n += 1) {
    const id = EPICS + n;
    const status = STATUSES[n % 10];
    const done = status === 'Done';
    const legacy = when(n % 3 === 0, `OLD-${2000 + n}`);
    const flagged = n % 11 === 0;
    issue.run(id, 'task', n, `t${n}`, legacy, when(legacy, at(100 + n)), `Task ${n}`, ['', `Body of ${n}`][Number(n % 7 > 0)], 1 + (n % 3), status,
      when(done, pick(['done', 'cancelled'])), when(done, at(5000 + Math.floor(r() * 30000))),
      pick(['Highest', 'High', 'Medium', 'Low', 'Lowest']), 1 + (n % EPICS), pick(PEOPLE), REVIEWERS[n % REVIEWERS.length], pick(['cleo', 'ana', 'ben']),
      when(n % 13 === 0, at(40000)), when(flagged, at(300 + n)), when(flagged, 'cleo'), at(200 + n), at(20000 + n));
    if (n % 4 === 0) label.run(id, 'chore', 'cleo', at(n));
    if (n % 6 === 0) label.run(id, 'drive', 'cleo', at(n));
  }
}

const allIds = () => Array.from({ length: EPICS + TASKS }, (_, i) => i + 1);

/** Checklist positions inserted out of order, so id order is not position order. */
function seedChecklists(raw, { pick }) {
  const item = raw.prepare(`INSERT INTO checklist_items (issue_id, position, text, state, legacy_local_id, created_by, created_at, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, 'cleo', ?, ?, ?)`);
  for (const id of allIds()) {
    for (const pos of [3, 1, 4, 2].filter((p) => p <= id % 5)) {
      item.run(id, pos, `item ${pos} of ${id}`, pick(['done', 'todo']), when(id % 2, `local-${id}-${pos}`), at(id), pick(PEOPLE), at(id + pos));
    }
  }
}

/** Comments interleaved across issues, so ids never run issue by issue; mentions, acks, imported ones. */
function seedComments(raw, { r, pick }) {
  const comment = raw.prepare('INSERT INTO comments (issue_id, author, body, created_at, legacy_id, legacy_author) VALUES (?, ?, ?, ?, ?, ?)');
  const mention = raw.prepare('INSERT OR IGNORE INTO comment_mentions (comment_id, actor) VALUES (?, ?)');
  const ack = raw.prepare('INSERT OR IGNORE INTO comment_acks (comment_id, actor, at) VALUES (?, ?, ?)');
  for (let round = 0; round < 6; round += 1) {
    for (const id of allIds().filter((i) => i % 6 >= round)) {
      const imported = r() < 0.3;
      const cid = Number(comment.run(id, pick(PEOPLE), `comment ${round} on ${id}`, at(1000 + round * 300 + id), when(imported, `j-${id}-${round}`), when(imported, 'Someone')).lastInsertRowid);
      if (r() < 0.4) mention.run(cid, pick(PEOPLE));
      if (r() < 0.2) mention.run(cid, pick(PEOPLE));
      if (r() < 0.4) ack.run(cid, pick(PEOPLE), at(2000 + cid));
      if (r() < 0.3) ack.run(cid, pick(PEOPLE), at(2000 + (cid % 7)));
    }
  }
}

/** How many events an issue gets: epics and every seventh task past the 20 task_get keeps, some none. */
function eventCount(id) {
  if (id <= EPICS) return 45;
  if (id % 7 === 0) return 30;
  return id % 9;
}

/** field, item, from, to of one event of each kind. */
const EVENT_FIELDS = {
  status: () => [null, null, 'Selected', 'In Progress'],
  label_add: (round, pick) => ['labels', null, null, pick(['south', 'chore'])],
  comment: (round) => [null, String(round), null, null],
  priority: () => [null, null, null, null],
  checklist_set: () => [null, null, null, null],
};

function seedEvents(raw, { pick }) {
  const event = raw.prepare('INSERT INTO events (at, actor, kind, issue_id, field, item, from_value, to_value) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  for (let round = 0; round < 45; round += 1) {
    for (const id of allIds().filter((i) => round < eventCount(i))) {
      const kind = pick(Object.keys(EVENT_FIELDS));
      event.run(at(3000 + round * 400 + id), pick(PEOPLE), kind, id, ...EVENT_FIELDS[kind](round, pick));
    }
  }
}

function seedLinks(raw, { r }) {
  const link = raw.prepare("INSERT OR IGNORE INTO links (blocker_id, blocked_id, created_by, created_at) VALUES (?, ?, 'cleo', ?)");
  const task = () => EPICS + 1 + Math.floor(r() * TASKS);
  for (let i = 0; i < 160; i += 1) {
    const [a, b] = [task(), task()];
    if (a !== b) link.run(a, b, at(i));
  }
}

/** The links an archived task holds: to live rows' legacy keys both ways, to a key no row has, to an epic. */
function archiveLinks(n, r) {
  const legacyOf = (k) => `OLD-${2000 + 3 * k}`;
  const links = [];
  if (n % 2 === 0) links.push({ blocks: legacyOf(1 + Math.floor(r() * 100)) });
  if (n % 3 === 0) links.push({ blocked_by: legacyOf(1 + Math.floor(r() * 100)) });
  if (n % 5 === 0) links.push({ blocks: `OLD-${9000 + n}` });
  if (n % 17 === 0) links.push({ blocks: 'OLD-1001' });
  return links;
}

/** The archive: tasks closed before the import, one a live row again (its links are the live row's). */
function seedArchive(raw, { r, pick }) {
  const archive = raw.prepare(`INSERT INTO archive_issues (key, kind, summary, status, resolution, priority, parent_key, assignee, created_by, labels, links, checklist, created_at, resolved_at, imported_at)
    VALUES (?, 'task', ?, 'Done', 'done', 'Medium', ?, ?, 'cleo', ?, ?, '[{"text":"a","state":"done"}]', ?, ?, ?)`);
  for (let n = 1; n <= 300; n += 1) {
    archive.run(`OLD-${n}`, `old ${n}`, ['OLD-1002', 'OLD-1001'][Number(n % 4 > 0)], pick(PEOPLE), ['[]', '["chore"]'][Number(n % 8 === 0)],
      JSON.stringify(archiveLinks(n, r)), at(n), at(30000 + n * 10), NOW);
  }
  archive.run('OLD-2003', 'reopened', 'OLD-1001', 'ben', '[]', JSON.stringify([{ blocks: 'OLD-2015' }]), at(1), at(30000), NOW);
}

const LABELS = "INSERT INTO labels (name, kinds, setters, removers) VALUES ('north', 'epic', '[]', '[]'), ('south', 'epic', '[]', '[]'), "
  + "('chore', 'task', '[]', '[]'), ('drive', 'task', '[]', '[]')";

function world() {
  const db = emptyDb();
  db.exec(LABELS);
  const r = prng(7);
  const rnd = { r, pick: (list) => list[Math.floor(r() * list.length)] };
  for (const seed of [seedEpics, seedTasks, seedChecklists, seedComments, seedEvents, seedLinks, seedArchive]) seed(db.db, rnd);
  return db;
}

/** The db as D1 holds it: a query binding more than 100 parameters is refused. `calls` counts the reads outside a batch. */
function d1Limits(db) {
  const seen = { maxBound: 0, batches: 0, statements: 0, calls: 0 };
  const counted = (fn) => (...args) => { seen.calls += 1; return fn(...args); };
  const wrap = (st) => ({
    bind: (...p) => {
      if (p.length > 100) throw new Error(`D1 refuses ${p.length} bound parameters`);
      seen.maxBound = Math.max(seen.maxBound, p.length);
      return wrap(st.bind(...p));
    },
    all: counted(() => st.all()), first: counted((c) => st.first(c)), run: counted(() => st.run()), exec: () => st.exec(),
  });
  return {
    seen,
    db: {
      prepare: (sql) => wrap(db.prepare(sql)),
      batch: async (list) => { seen.batches += 1; seen.statements += list.length; return db.batch(list.map((s) => ({ exec: () => s.exec() }))); },
    },
  };
}

const json = (v) => JSON.stringify(v);

/** What the tracker gives a read: here the legacy keys OLD-<n>, the engine's views and the field above. */
const ctxOf = (db) => {
  const policy = { legacyKeys: LEGACY };
  return { db, now: () => NOW, fields, policy, views: VIEWS, legacyForm: legacyForm(policy) };
};

const setup = () => {
  const db = world();
  const limited = d1Limits(db);
  return { db, seen: limited.seen, ctx: ctxOf(limited.db), ref: ctxOf(db) };
};

test('the fixture crosses the chunk seams and holds every case the shapes carry', () => {
  const db = world();
  const open = db.rows("SELECT count(*) AS n FROM issues WHERE status <> 'Done'")[0].n;
  assert.ok(open > 2 * q.SIDE_CHUNK, `${open} open issues`);
  assert.ok(db.rows("SELECT count(*) AS n FROM issues WHERE status = 'Done'")[0].n > q.SIDE_CHUNK);
  assert.ok(db.rows('SELECT max(n) AS m FROM (SELECT count(*) AS n FROM events GROUP BY issue_id)')[0].m > 20);
});

test('board(): batched answers what the reads an issue answered, in the same order', async () => {
  const { ctx, ref, seen } = setup();
  const expected = await Promise.all((await q.openIssueRows(ref.db)).map((row) => fullIssue(ref, row)));
  const got = await reads.board(ctx);
  assert.equal(json(got), json(expected));
  assert.ok(expected.some((i) => i.blocked_by.some((l) => l.key.startsWith('OLD-'))), 'an archived link is in the comparison');
  assert.ok(expected.some((i) => i.blocks.some((l) => l.key.startsWith('OLD-'))), 'both directions');
  assert.ok(expected.some((i) => i.legacy_updated) && expected.some((i) => i.comments.items.some((c) => c.legacy_id && c.legacy_author)));
  assert.ok(expected.some((i) => i.checklist.some((c) => c.legacy_local_id)) && expected.some((i) => i.events.length === 20));
  assert.equal(seen.batches, 1, 'one D1 batch for the whole board');
  assert.equal(seen.statements, 5 * Math.ceil(got.length / q.SIDE_CHUNK), 'five side reads a chunk: checklist, comments, links, events, the field');
  assert.ok(got.some((i) => i.acks > 0) && got.some((i) => !('acks' in i)), 'the field where it has a value, absent where it has none');
  assert.ok(seen.maxBound <= q.SIDE_CHUNK + 1);
});

test('epics(): batched answers the per-issue read, events whole', async () => {
  const { ctx, ref } = setup();
  const expected = await Promise.all((await q.epicRows(ref.db)).map((row) => fullIssue(ref, row, { eventsLimit: 1000 })));
  const got = await reads.epics(ctx);
  assert.equal(json(got), json(expected));
  assert.ok(got.every((e) => e.events.length === 45));
  assert.ok(got.some((e) => e.blocked_by.some((l) => l.key.startsWith('OLD-'))), "an epic's archived link (OLD-1001) is in the comparison");
});

test('done(filter): every filter, the live rows as the per-issue read assembled them', async () => {
  const { ctx, ref } = setup();
  const filters = [{}, { days: 365 }, { days: 365, limit: 500 }, { assignees: ['ana', 'ben'], limit: 500 }, { epics: ['e2', 'e3'], not_created_by: 'ana', not_label: 'chore', limit: 20 }];
  for (const filter of filters) {
    const since = filter.days ? new Date(Date.parse(NOW) - filter.days * 864e5).toISOString().replace('.000Z', 'Z') : null;
    const rows = await q.doneRows(ref.db, { ...filter, since, limit: Math.min(500, Number(filter.limit) || 100) });
    const expected = await Promise.all(rows.map((row) => fullIssue(ref, row, { eventsLimit: 1000 })));
    assert.equal(json(await reads.done(ctx, filter)), json(expected), json(filter));
  }
});

test('done(filter) joins no archive: a policy that keeps one joins it itself', async () => {
  const { ctx } = setup();
  const filter = { epics: ['e2', 'OLD-1002'], limit: 80 };
  const got = await reads.done(ctx, { ...filter, archive: true });
  assert.ok(got.length && !got.some((i) => i.archived));
  assert.equal(json(got), json(await reads.done(ctx, filter)));
});

test('issues(keys): one pass over every key form answers what the key-by-key read did', async () => {
  const { ctx, ref } = setup();
  const keys = ['t1', 'T2', 'e1', 'OLD-2003', 't3', 'OLD-1001', 'OLD-5', 'OLD-99999', 't99999', 'nonsense', '', 't1', 't7', 't14', 't210', 'OLD-2210'];
  const expected = {};
  for (const k of keys) {
    const row = await live(ref, k, { write: false }).catch(() => null);
    expected[k] = row ? await fullIssue(ref, row, { eventsLimit: 1000 }) : null;
  }
  const got = await reads.issues(ctx, keys);
  assert.equal(json(got), json(expected));
  assert.equal(got['OLD-2003'].key, 't3', 'a legacy key names its live row');
  assert.equal(got['OLD-5'], null, 'an archived key answers null');
  assert.equal(json(await reads.issues(ctx, [])), '{}');
});

test('issues(keys): 50 keys at most, as before', async () => {
  const { ctx } = setup();
  await assert.rejects(reads.issues(ctx, Array.from({ length: 51 }, (_, i) => `t${i + 1}`)), /at most 50 keys/);
  const fifty = await reads.issues(ctx, Array.from({ length: 50 }, (_, i) => `t${i + 1}`));
  assert.equal(Object.keys(fifty).length, 50);
});

/**
 * query(full: true) as it read before the batch: a page of rows, each re-read
 * by key (one query for every key) and assembled by four reads (fullIssue).
 */
async function viewOneByOne(ref, args) {
  const light = await reads.query(ref, 'ben', { ...args, full: false });
  const byKey = new Map((await q.issuesByKeys(ref.db, light.items.map((it) => it.key))).map((r) => [r.key, r]));
  const items = await Promise.all(light.items.map(async (it) => {
    const issue = await fullIssue(ref, byKey.get(it.key));
    return args.view === 'flagged' ? { ...issue, last_comment: it.last_comment } : issue;
  }));
  return { ...light, items };
}

test('query(full: true): a page of 200 spends the D1 calls a page of 5 does and answers the per-row JSON', async () => {
  const { ctx, ref, seen } = setup();
  const spend = async (limit) => {
    const args = { view: 'search', text: 'Task', full: true, limit };
    const before = { ...seen };
    const got = await reads.query(ctx, 'ben', args);
    assert.equal(json(got), json(await viewOneByOne(ref, args)), `limit ${limit}`);
    return { items: got.items.length, calls: seen.calls - before.calls, batches: seen.batches - before.batches };
  };
  const small = await spend(5);
  const large = await spend(reads.MAX_LIMIT);
  assert.deepEqual([small.items, large.items], [5, reads.MAX_LIMIT]);
  assert.equal(large.batches, 2, 'one batch for the re-read by key, one for the side tables');
  assert.deepEqual(large, { ...small, items: reads.MAX_LIMIT }, 'the calls do not grow with the page');
  assert.ok(seen.maxBound <= q.SIDE_CHUNK + 1, 'no statement binds the 200 keys at once');
});

test('query(full: true): the flagged view keeps its last_comment; the search view reads live issues only', async () => {
  const { ctx, ref } = setup();
  const flagged = { view: 'flagged', full: true, limit: reads.MAX_LIMIT };
  const gotFlagged = await reads.query(ctx, 'ben', flagged);
  assert.ok(gotFlagged.items.length > 1 && gotFlagged.items.every((i) => i.last_comment?.body), 'every flagged issue carries its last comment');
  assert.equal(json(gotFlagged), json(await viewOneByOne(ref, flagged)));
  const search = { view: 'search', text: '1', full: true, limit: reads.MAX_LIMIT };
  const gotSearch = await reads.query(ctx, 'ben', search);
  assert.ok(gotSearch.items.length && !('archived' in gotSearch), 'no archived list: a policy that searches its archive adds one');
  assert.equal(json(gotSearch), json(await viewOneByOne(ref, search)));
});

/** children() as it read before the batch: the epic_children view and the archive, epic by epic, about five reads an epic. */
async function childrenOneByOne(ctx, epicKeys) {
  const parents = new Map();
  for (const input of epicKeys) {
    const k = keyOf(input);
    if (!k) continue;
    if (k.form === 'legacy') { parents.set(k.key, input); continue; }
    const row = await q.issueByKey(ctx.db, k.key);
    if (row && row.legacy_key) parents.set(row.legacy_key, input);
  }
  const parentOf = new Map([...parents].map(([legacy, input]) => [input, legacy]));
  const out = {};
  for (const k of epicKeys) {
    const liveRows = (await reads.query(ctx, 'board', { view: 'epic_children', epic: k, limit: reads.MAX_LIMIT })).items;
    const legacy = parentOf.get(k);
    const taken = new Set(liveRows.map((r) => r.legacy_key).filter(Boolean));
    const archived = legacy ? (await q.archivedTasksOfMany(ctx.db, [legacy]).all()).results.filter((row) => !taken.has(row.key))
      .map((row) => archivedRowShape(row, k)).sort((a, b) => byNumber(a.key, b.key)) : [];
    out[k] = [...liveRows, ...archived];
  }
  return out;
}

const BIG_EPIC_TASKS = 230;

/**
 * What children() meets beyond the world: an epic past the view's page, the
 * seventh, of BIG_EPIC_TASKS tasks in every status; an archived task live
 * again under its own epic (OLD-2006, the sixth task, under the first epic);
 * and two archived epics, one with archived tasks.
 */
function seedChildrenCases(raw) {
  const issue = raw.prepare(`INSERT INTO issues (id, kind, num, key, summary, status, resolution, priority, parent_id, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'Medium', ?, 'cleo', ?, ?)`);
  issue.run(1000, 'epic', 7, 'e7', 'Epic 7', 'Selected', null, null, at(1), at(2));
  for (let n = 1; n <= BIG_EPIC_TASKS; n += 1) {
    const status = STATUSES[(n * 7) % 10];
    issue.run(2000 + n, 'task', 1000 + n, `t${1000 + n}`, `Big ${n}`, status, when(status === 'Done', 'done'), 1000, at(n), at(n + 1));
  }
  const archive = raw.prepare(`INSERT INTO archive_issues (key, kind, summary, status, resolution, parent_key, created_by, created_at, resolved_at, imported_at)
    VALUES (?, ?, ?, 'Done', 'done', ?, 'cleo', ?, ?, ?)`);
  archive.run('OLD-2006', 'task', 'reopened under its epic', 'OLD-1001', at(1), at(30000), NOW);
  archive.run('OLD-3000', 'epic', 'archived epic', null, at(1), at(30000), NOW);
  archive.run('OLD-3002', 'task', 'under the archived epic', 'OLD-3000', at(1), at(30001), NOW);
  archive.run('OLD-3001', 'task', 'under the archived epic', 'OLD-3000', at(1), at(30002), NOW);
  archive.run('OLD-3100', 'epic', 'archived epic, no tasks', null, at(1), at(30000), NOW);
}

const childrenSetup = () => {
  const s = setup();
  seedChildrenCases(s.db.db);
  return s;
};

test('children(epics): two batches answer what five reads an epic answered, epic by epic', async () => {
  const { ctx, ref, seen } = childrenSetup();
  const inputs = [
    ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7'],
    ['OLD-1001', 'E2', ' e3 ', 'OLD-1002', 'e1', 'old-1003'],
    ['OLD-5', 'OLD-3000', 'OLD-3100', 't3', 'OLD-2003', 'e6'],
    [...Array.from({ length: 110 }, (_, i) => `t${i + 1}`), 'e1', 'OLD-1002'],
    [],
  ];
  for (const keys of inputs) {
    const expected = await childrenOneByOne(ref, keys);
    const before = seen.batches;
    const got = await reads.children(ctx, keys);
    for (const k of keys) assert.equal(json(got[k]), json(expected[k]), `${k} of ${json(keys.slice(0, 8))}`);
    assert.equal(json(got), json(expected));
    assert.ok(seen.batches - before <= 2, 'two D1 batches at most');
  }
  assert.ok(seen.maxBound <= q.SIDE_CHUNK);
  const first = await reads.children(ctx, inputs[0]);
  assert.equal(first.e7.length, reads.MAX_LIMIT, 'an epic past the page is cut where the view cut it');
  assert.ok(first.e1.some((r) => r.archived) && !first.e1.some((r) => r.key === 'OLD-2006'), 'archived tasks follow, one live again left out');
  const archivedOfE1 = first.e1.filter((r) => r.archived).map((r) => r.key);
  assert.deepEqual(archivedOfE1.slice(0, 12), ['OLD-1', 'OLD-2', 'OLD-3', 'OLD-5', 'OLD-6', 'OLD-7', 'OLD-9', 'OLD-10', 'OLD-11', 'OLD-13', 'OLD-14', 'OLD-15'],
    'by the number in the key, OLD-9 before OLD-10');
  assert.deepEqual(archivedOfE1.slice(-4), ['OLD-297', 'OLD-298', 'OLD-299', 'OLD-2003'], 'OLD-299 before OLD-2003');
  assert.ok(first.e4.length && !first.e4.some((r) => r.archived), 'no legacy_key, no archive');
  const third = await reads.children(ctx, inputs[2]);
  assert.equal(json([third['OLD-5'], third['OLD-3100']]), '[[],[]]');
});

test('children(epics): a bad key refused as the epic-by-epic read refused it, the first in order', async () => {
  const { ctx, ref } = childrenSetup();
  const refusal = (p) => p.then(() => 'answered', (e) => json({ name: e.name, message: e.message, ...e }));
  const cases = [['e1', 't99999'], ['e1', 'OLD-99999'], ['e1', 'nonsense'], ['e2', ''], ['t99999', ''], ['e1', 5], [' ', 'e1']];
  for (const keys of cases) {
    const expected = await refusal(childrenOneByOne(ref, keys));
    assert.notEqual(expected, 'answered', json(keys));
    assert.equal(await refusal(reads.children(ctx, keys)), expected, json(keys));
  }
});
