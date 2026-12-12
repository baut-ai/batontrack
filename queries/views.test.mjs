// The engine's views and the reads beside them, on the made-up board of
// board.fixture.mjs; a policy's view is read the same way.
import test from 'node:test';
import assert from 'node:assert/strict';
import { VIEWS, childRowsOf, lastComments, readEvents, readInbox, readView } from './views.js';
import { NOW, board, idOf } from './board.fixture.mjs';

const db = await board();
const PAGE = { today: NOW.slice(0, 10), limit: 50, offset: 0 };
const keysOf = ({ rows }) => rows.map((r) => r.key);

test('the engine\'s views, each one read with its count', () => {
  assert.deepEqual(Object.keys(VIEWS), ['my_queue', 'my_reviews', 'board', 'epics', 'epic_children', 'done_recent', 'flagged', 'search']);
});

test('board: open issues by status, then priority, kind and number; each filter narrows it, the count with it', async () => {
  assert.deepEqual(keysOf(await readView(db, VIEWS.board, {}, PAGE)), ['e1', 't1', 'e2', 't2']);
  const ben = await readView(db, VIEWS.board, { assignee: 'ben' }, PAGE);
  assert.deepEqual([ben.total, keysOf(ben)], [1, ['t1']]);
  assert.deepEqual(keysOf(await readView(db, VIEWS.board, { label: 'docs' }, PAGE)), ['t2']);
  assert.deepEqual(keysOf(await readView(db, VIEWS.board, { epic: 'e1', reviewer: 'ben' }, PAGE)), ['t2']);
  const page = await readView(db, VIEWS.board, {}, { ...PAGE, limit: 1, offset: 1 });
  assert.deepEqual([page.total, keysOf(page)], [4, ['t1']]);
});

test('a queue, reviews, an epic\'s tasks, what closed lately, the flagged, a search', async () => {
  assert.deepEqual(keysOf(await readView(db, VIEWS.my_queue, { role: 'ben' }, PAGE)), ['t1']);
  assert.deepEqual(keysOf(await readView(db, VIEWS.my_reviews, { role: 'ben' }, PAGE)), ['t2']);
  assert.deepEqual(keysOf(await readView(db, VIEWS.epic_children, { epic: 'e1' }, PAGE)), ['t1', 't2']);
  assert.deepEqual(keysOf(await readView(db, VIEWS.done_recent, { since: '2026-01-01T00:00:00Z' }, PAGE)), ['t3']);
  assert.deepEqual(keysOf(await readView(db, VIEWS.flagged, {}, PAGE)), ['t2']);
  assert.deepEqual(keysOf(await readView(db, VIEWS.search, { text: 'old-2' }, PAGE)), ['t1']);
  assert.deepEqual(keysOf(await readView(db, VIEWS.epics, { status: 'Selected' }, PAGE)), ['e1', 'e2']);
});

test('a policy\'s view is read like the engine\'s, its where naming the Row\'s counted columns', async () => {
  const blocking = () => ({ where: "i.status <> 'Done' AND blocks_open > 0", binds: [], order: 'i.num' });
  const read = await readView(db, blocking, {}, PAGE);
  assert.deepEqual([read.total, keysOf(read), read.rows[0].blocks_open], [1, ['t2'], 1]);
});

test('a row carries its counts: open blockers, the checklist done and in all', async () => {
  const [t1] = (await readView(db, VIEWS.board, { assignee: 'ben' }, PAGE)).rows;
  assert.deepEqual([t1.blocked_by_open, t1.checklist_done, t1.checklist_waived, t1.checklist_total], [1, 1, 0, 2]);
});

test('an actor\'s inbox: comments after since, not its own and not acked, on its tasks or mentioning it', async () => {
  const ben = await readInbox(db, 'ben', '1970-01-01T00:00:00Z', PAGE);
  assert.deepEqual(ben.rows.map((c) => [c.key, c.author, JSON.parse(c.mentions_json)]), [['t1', 'cleo', ['ben']]]);
  assert.equal((await readInbox(db, 'cleo', '1970-01-01T00:00:00Z', PAGE)).total, 0, 'its own, and the one it acked');
  assert.equal((await readInbox(db, 'ben', '2026-01-05T10:15:00Z', PAGE)).total, 0, 'the mention came before since');
});

test('the events by issue, actor and time; each epic\'s tasks at once; the last comment of each issue', async () => {
  assert.deepEqual((await readEvents(db, { actor: 'ben' }, PAGE)).rows.map((e) => [e.key, e.kind]), [['t3', 'status']]);
  assert.equal((await readEvents(db, { issueId: idOf(db, 't1') }, PAGE)).total, 2);
  const [children] = await db.batch([childRowsOf(db, [idOf(db, 'e1'), idOf(db, 'e2')])]);
  assert.deepEqual(children.results.map((r) => [r.key, r.epic]), [['t1', 'e1'], ['t2', 'e1'], ['t3', 'e2']]);
  const last = await lastComments(db, [idOf(db, 't1'), idOf(db, 't2')]);
  assert.deepEqual(Object.values(last).map((c) => c.body), ['Dug.']);
  assert.deepEqual(await lastComments(db, []), {});
});
