// The engine's reads of issues, on the made-up board of board.fixture.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as q from './issues.js';
import { board, idOf } from './board.fixture.mjs';

const db = await board();
const ids = ['e1', 'e2', 't1', 't2', 't3'].map((key) => idOf(db, key));
const withoutIssue = ({ issue_id: _, ...row }) => row;

test('an issue reads whole by its key or its legacy key: its epic, its labels in order, its rollover chain', async () => {
  const t2 = await q.issueByKey(db, 't2');
  assert.equal(t2.epic, 'e1');
  assert.deepEqual(JSON.parse(t2.labels_json), ['docs', 'urgent']);
  assert.equal((await q.issueByLegacyKey(db, 'OLD-2')).key, 't1');
  assert.equal((await q.issueByKey(db, 'e1')).successor, 'e2');
  assert.equal((await q.issueByKey(db, 'e2')).succeeds, 'e1');
  assert.equal(await q.issueByKey(db, 't9'), null);
  assert.deepEqual((await q.issuesByKeys(db, ['t3', 't1'])).map((r) => r.key).sort(), ['t1', 't3']);
  assert.deepEqual(await q.issuesByKeys(db, []), []);
  assert.deepEqual((await q.issuesByLegacyKeys(db, ['OLD-2'])).map((r) => r.key), ['t1']);
});

test('the side reads of many issues answer each issue\'s own reads, in the same order', async () => {
  const many = await db.batch([q.checklistsOfMany(db, ids), q.commentsOfMany(db, ids), q.linksOfMany(db, ids), q.eventsOfMany(db, ids, 20)]);
  const single = [q.checklistOf, q.commentsOf, q.linksOf, (d, id) => q.eventsOf(d, id, 20)];
  for (const id of ids) {
    for (const [i, read] of single.entries()) {
      const own = many[i].results.filter((r) => r.issue_id === id).map(withoutIssue);
      assert.deepEqual(own, await read(db, id), `read ${i} of issue ${id}`);
    }
  }
  assert.ok(q.SIDE_CHUNK < 100, 'a chunk binds under D1\'s 100 parameters');
});

test('a link shows from both ends, and an archived issue that blocked a legacy key shows on the issue that took it over', async () => {
  assert.deepEqual(await q.linksOf(db, idOf(db, 't1')), [
    { dir: 'blocked_by', key: 'OLD-1', legacy_key: null, status: 'Done' },
    { dir: 'blocked_by', key: 't2', legacy_key: null, status: 'In Review' },
  ]);
  assert.deepEqual(await q.linksOf(db, idOf(db, 't2')), [{ dir: 'blocks', key: 't1', legacy_key: 'OLD-2', status: 'Selected' }]);
  assert.deepEqual(await q.linkEdges(db), [['t2', 't1']]);
  assert.ok(await q.linkExists(db, idOf(db, 't2'), idOf(db, 't1')));
  assert.equal(await q.linkExists(db, idOf(db, 't1'), idOf(db, 't2')), null);
});

test('a comment carries its mentions and its acks; eventsOfMany keeps each issue\'s last events, oldest first', async () => {
  const [first, second] = await q.commentsOf(db, idOf(db, 't1'));
  assert.deepEqual([JSON.parse(first.mentions_json), JSON.parse(second.acks_json).map((a) => a.actor)], [['ben'], ['cleo']]);
  const [last] = await db.batch([q.eventsOfMany(db, ids, 1)]);
  assert.deepEqual(last.results.filter((e) => e.issue_id === idOf(db, 't3')).map((e) => e.kind), ['status']);
  assert.deepEqual((await q.existingCommentIds(db, [first.id, 999])), new Set([first.id]));
});

test('the archive reads by key, with its comments; the legacy keys it holds; its tasks under many parents', async () => {
  assert.equal((await q.archivedByKey(db, 'OLD-1')).parent_key, 'OLD-9');
  assert.deepEqual((await q.archiveComments(db, 'OLD-1')).map((c) => c.body), ['Drawn.']);
  const [held, tasks] = await db.batch([q.archivedKeys(db, ['OLD-1', 'OLD-5']), q.archivedTasksOfMany(db, ['OLD-9'])]);
  assert.deepEqual(held.results, [{ key: 'OLD-1' }]);
  assert.deepEqual(tasks.results.map((r) => r.key), ['OLD-1']);
  const [byKey, byLegacy] = await db.batch([q.issueIdsByKeys(db, ['t1']), q.issueIdsByLegacyKeys(db, ['OLD-2'])]);
  assert.deepEqual([byKey.results[0].legacy_key, byLegacy.results[0].key], ['OLD-2', 't1']);
});

test('the board\'s reads: open issues, every epic with its count, Done by filter, a window live and archived', async () => {
  assert.deepEqual((await q.openIssueRows(db)).map((r) => r.key), ['e1', 'e2', 't1', 't2']);
  assert.deepEqual((await q.epicRows(db)).map((r) => [r.key, r.child_count]), [['e1', 2], ['e2', 1]]);
  assert.deepEqual((await q.doneRows(db, { limit: 10, assignees: ['ben'] })).map((r) => r.key), ['t3']);
  assert.deepEqual(await q.doneRows(db, { limit: 10, not_label: 'docs', epics: ['e1'] }), []);
  const window = await q.doneWindowRows(db, '2026-01-05T00:00:00Z', '2026-01-06T00:00:00Z');
  assert.deepEqual([window.live.map((r) => [r.key, r.epic]), window.archived.map((r) => [r.key, r.epic])], [[['t3', 'e2']], [['OLD-1', 'OLD-9']]]);
});

test('what the rules read around an issue: the open epics by priority, a count of tasks, the chain\'s end, labels, a sequence', async () => {
  assert.deepEqual(await q.openEpicsByPriority(db), { High: ['e1'], Medium: ['e2'] });
  assert.deepEqual(await q.openEpicsByPriority(db, idOf(db, 'e1')), { Medium: ['e2'] });
  assert.equal(await q.childCount(db, idOf(db, 'e1')), 2);
  assert.equal(await q.childCount(db, idOf(db, 'e2'), { open: true }), 0);
  assert.equal(await q.lastOfChain(db, idOf(db, 'e1')), 'e2');
  assert.equal(await q.lastOfChain(db, idOf(db, 'e2')), 'e2');
  assert.deepEqual((await q.labelRowsOf(db, idOf(db, 't2'))).map((r) => [r.label, r.set_by]), [['docs', 'ben'], ['urgent', 'ana']]);
  assert.equal(await q.sequenceNext(db, 't'), 1);
  assert.equal(await q.hasTransitioned(db, idOf(db, 't3')), true);
  assert.equal(await q.hasTransitioned(db, idOf(db, 't1')), false);
});
