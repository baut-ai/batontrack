// The engine's write statements, sent in one batch as an operation sends
// them, on the made-up board of board.fixture.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as w from './writes.js';
import { NOW, board, idOf } from './board.fixture.mjs';

test('an update sets the columns given and moves updated_at; a column it does not know is the caller\'s defect', async () => {
  const db = await board();
  await db.batch([w.updateIssue(db, 't1', { summary: 'Plant the long beds', epic: 'e2' }, NOW)]);
  assert.deepEqual(db.rows("SELECT summary, updated_at, parent_id FROM issues WHERE key = 't1'"), [{ summary: 'Plant the long beds', updated_at: NOW, parent_id: idOf(db, 'e2') }]);
  assert.throws(() => w.updateIssue(db, 't1', { kind: 'epic' }, NOW), /no column kind/);
});

test('a reorder parks every item past the end, then sets each position; an edit and a tick keep who wrote them', async () => {
  const db = await board();
  const [dig, water] = db.rows("SELECT id FROM checklist_items WHERE issue_id = ? ORDER BY position", idOf(db, 't1')).map((r) => r.id);
  await db.batch([w.parkPositions(db, 't1'), w.setPosition(db, water, 1), w.setPosition(db, dig, 2),
    w.setChecklistText(db, water, 'Water well', 'cleo', NOW), w.setChecklistState(db, dig, 'waived', 'cleo', NOW)]);
  assert.deepEqual(db.rows('SELECT text, position, state, updated_by FROM checklist_items WHERE issue_id = ? ORDER BY position', idOf(db, 't1')),
    [{ text: 'Water well', position: 1, state: 'todo', updated_by: 'cleo' }, { text: 'Dig', position: 2, state: 'waived', updated_by: 'cleo' }]);
});

test('an event names the row inserted before it in the same batch: the last comment, the item at a position', async () => {
  const db = await board();
  const [, comment, , item] = await db.batch([
    w.insertComment(db, { key: 't2', author: 'ben', body: 'Ordered.', created_at: NOW }),
    w.insertEventOfNew(db, { at: NOW, actor: 'ben', kind: 'comment', key: 't2' }, 'last_comment'),
    w.insertChecklistItem(db, 't2', 1, 'Pay', 'todo', 'ben', NOW),
    w.insertEventOfNew(db, { at: NOW, actor: 'ben', kind: 'checklist_add', key: 't2' }, 'item_at', 1),
  ]);
  const ids = db.rows("SELECT (SELECT max(id) FROM comments) AS c, (SELECT max(id) FROM checklist_items) AS i")[0];
  assert.deepEqual([comment.results[0].item, item.results[0].item], [String(ids.c), String(ids.i)]);
});

test('a rollover moves the open tasks alone, an epic event each; an imported event lands once', async () => {
  const db = await board();
  await db.batch([w.insertMoveEvents(db, 'e1', 'e2', 'ana', NOW), w.moveOpenTasks(db, 'e1', 'e2', NOW)]);
  assert.deepEqual(db.rows("SELECT key FROM issues WHERE parent_id = ? ORDER BY num", idOf(db, 'e2')).map((r) => r.key), ['t1', 't2', 't3']);
  assert.equal(db.rows("SELECT count(*) AS n FROM events WHERE kind = 'epic' AND from_value = 'e1' AND to_value = 'e2'")[0].n, 2);
  const imported = { at: NOW, actor: 'ana', kind: 'mirror', key: 't1', legacy_id: 'old:1' };
  await db.batch([w.insertEvent(db, imported), w.insertEvent(db, imported)]);
  assert.equal(db.rows("SELECT count(*) AS n FROM events WHERE legacy_id = 'old:1'")[0].n, 1);
});

test('labels, links, acks and revisions: set once, removed by name, a sequence moving only from the number read', async () => {
  const db = await board();
  await db.batch([w.addLabel(db, 't1', 'urgent', 'ben', NOW), w.removeLabel(db, 't2', 'docs'), w.deleteLink(db, 't2', 't1'),
    w.insertLink(db, 't1', 't3', 'ana', NOW), w.insertRevision(db, 't1', 2, 'New text', 'ana', NOW), w.touchIssue(db, 't3', NOW),
    w.bumpSequence(db, 't', 1), w.bumpSequence(db, 't', 1)]);
  assert.deepEqual(db.rows('SELECT label, set_by FROM issue_labels ORDER BY issue_id, label'), [{ label: 'urgent', set_by: 'ana' }, { label: 'urgent', set_by: 'ana' }]);
  assert.deepEqual(db.rows('SELECT blocker_id, blocked_id FROM links'), [{ blocker_id: idOf(db, 't1'), blocked_id: idOf(db, 't3') }]);
  assert.equal(db.rows("SELECT next FROM sequences WHERE name = 't'")[0].next, 2);
  assert.equal(db.rows("SELECT updated_at FROM issues WHERE key = 't3'")[0].updated_at, NOW);
  const [{ id }] = db.rows("SELECT id FROM comments WHERE body = 'Dug.'");
  await db.batch([w.insertAck(db, id, 'cleo', NOW), w.deleteChecklistItem(db, db.rows('SELECT max(id) AS id FROM checklist_items')[0].id)]);
  assert.deepEqual(db.rows('SELECT actor FROM comment_acks'), [{ actor: 'cleo' }]);
  assert.equal(db.rows('SELECT count(*) AS n FROM checklist_items')[0].n, 1);
});
