// What a policy may add to a write's batch (batch.js): each statement read
// for the tables it writes, the engine's tables as the migrations make them,
// and the helpers' promises held until the batch is made.
import test from 'node:test';
import assert from 'node:assert/strict';
import { statementOf } from './batch.js';
import { emptyDb } from './queries/board.fixture.mjs';
import { createTracker, definePolicy } from './index.js';

test('a statement is read for the tables it writes, whatever its spelling', () => {
  const cases = [
    ['SELECT * FROM comments', 'read', []],
    ['  with x as (select 1) select * from x', 'read', []],
    ["SELECT 'DELETE FROM comments' AS text -- UPDATE issues", 'read', []],
    ['INSERT INTO item_links (task_id) VALUES ((SELECT id FROM issues WHERE key = ?))', 'policy', ['item_links']],
    ['INSERT INTO settings (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value', 'policy', ['settings']],
    ['DELETE FROM item_links WHERE task_id = 1', 'policy', ['item_links']],
    ["INSERT INTO labels (name, kinds, setters, removers) VALUES ('x', 'task', '[]', '[]')", 'policy', ['labels']],
    ['INSERT OR IGNORE INTO labels (name) VALUES (?)', 'policy', ['labels']],
    ['INSERT OR REPLACE INTO labels (name) VALUES (?)', 'engine', ['labels']],
    ['REPLACE INTO labels (name) VALUES (?)', 'engine', ['labels']],
    ["UPDATE labels SET kinds = 'both'", 'engine', ['labels']],
    ['update   issues set status = ?', 'engine', ['issues']],
    ['UPDATE OR IGNORE "checklist_items" SET item_key = ?', 'engine', ['checklist_items']],
    ['DELETE FROM main.[comments]', 'engine', ['comments']],
    ['DELETE FROM `events`', 'engine', ['events']],
    ['WITH gone AS (SELECT id FROM comments) DELETE FROM comment_acks WHERE comment_id IN gone', 'engine', ['comment_acks']],
    ['INSERT INTO notes SELECT body FROM comments', 'policy', ['notes']],
    ['INSERT INTO sqlite_sequence VALUES (1)', 'engine', ['sqlite_sequence']],
    ['DROP TABLE notes', 'schema', []],
    // A schema word in a quoted name names a column: the statement is read for what it writes.
    ['SELECT 1 AS "drop", 2 AS [analyze]', 'read', []],
    ["DELETE FROM labels WHERE name = (SELECT 'roadmap' AS \"drop\")", 'engine', ['labels']],
    ['WITH "create" AS (SELECT 1) DELETE FROM comments', 'engine', ['comments']],
    ['PRAGMA writable_schema = ON', 'schema', []],
    ['CREATE TRIGGER t AFTER INSERT ON notes BEGIN DELETE FROM comments; END', 'schema', []],
    ['SELECT 1; DELETE FROM comments', 'many', []],
    ['SELECT 1;', 'read', []],
    ['EXPLAIN SELECT 1', 'unknown', []],
  ];
  for (const [sql, kind, tables] of cases) assert.deepEqual(statementOf(sql), { kind, tables }, sql);
});

test('one reading, left to right: a quote or a comment mark inside a name, a string or a comment hides no write', () => {
  const cases = [
    // The review's: a name holding a comment mark or a quote.
    ["WITH \"--\" AS (SELECT 1) UPDATE issues SET summary='x'", 'engine', ['issues']],
    ["WITH \"q'\" AS (SELECT 1) DELETE FROM comments WHERE 'x'='x'", 'engine', ['comments']],
    ['WITH [/*] AS (SELECT 1) DELETE FROM comments WHERE 1 -- */', 'engine', ['comments']],
    ["WITH \"q'\" AS (SELECT 1) UPDATE issues SET summary = ' INSERT INTO notes ' WHERE key='t2'", 'engine', ['issues']],
    ['WITH `/*` AS (SELECT 1) DELETE FROM comments -- */', 'engine', ['comments']],
    ["WITH \"a\"\"--\" AS (SELECT 1) DELETE FROM events", 'engine', ['events']],
    // Strings and comments name nothing, whatever they hold.
    ["SELECT 'it''s; DELETE FROM comments' FROM \"a\"\"b\"", 'read', []],
    ["SELECT 1 /* ' \" [ */ FROM issues", 'read', []],
    ["INSERT INTO notes (body) VALUES ('UPDATE issues SET x = 1') -- DELETE FROM comments", 'policy', ['notes']],
    ['SELECT 1 -- a comment to the end', 'read', []],
    ['INSERT INTO "my notes" (body) VALUES (1)', 'policy', ['my_notes']],
    // A quote or a block comment left open is read as nothing at all.
    ["SELECT 'open", 'unclosed', []],
    ['SELECT "open', 'unclosed', []],
    ['SELECT [open', 'unclosed', []],
    ['SELECT `open', 'unclosed', []],
    ['SELECT 1 /* open', 'unclosed', []],
    ["UPDATE issues SET summary = 'x", 'unclosed', []],
    // X3: an insert into labels is plain or OR IGNORE; an upsert changes a row, so it is the engine's.
    ["INSERT INTO labels (name, kinds, setters, removers) VALUES ('x', 'task', '[]', '[]') ON CONFLICT (name) DO UPDATE SET kinds = 'both'", 'engine', ['labels']],
    ["INSERT INTO labels (name, kinds, setters, removers) VALUES ('x', 'task', '[]', '[]') ON CONFLICT DO NOTHING", 'engine', ['labels']],
    ["INSERT OR IGNORE INTO labels (name, kinds, setters, removers) VALUES ('x', 'task', '[]', '[]')", 'policy', ['labels']],
    ['INSERT INTO settings (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value', 'policy', ['settings']],
  ];
  for (const [sql, kind, tables] of cases) assert.deepEqual(statementOf(sql), { kind, tables }, sql);
});

test('a helper the policy did not await is done before the batch is made; one called after it is refused', async () => {
  const db = emptyDb();
  let kept = null;
  const policy = definePolicy({
    api: '1.0',
    actors: (id) => ({ ada: { type: 'human', level: 'owner' }, bo: { type: 'agent', level: 'member' }, bot: { type: 'service', level: 'member' } })[id] ?? null,
    write(op, s, b) {
      if (op.name !== 'comment.add') return;
      kept = b;
      b.move({ key: 't1', from: 'Selected', to: 'In Progress', actor: 'bot' });
    },
  });
  const t = createTracker({ db, now: () => '2026-03-01T00:00:00Z', policy });
  await t.epicCreate('ada', { summary: 'E', priority: 'Low' });
  await t.create('ada', { epic: 'e1', summary: 'T', priority: 'Low', assignee: 'bo', reviewer: 'ada' });
  const out = await t.commentAdd('ada', { key: 't1', body: 'go' });
  assert.equal(out.event_ids.length, 2, 'the comment\'s event and the move\'s, the move unawaited by the policy');
  assert.equal(db.rows("SELECT status FROM issues WHERE key = 't1'")[0].status, 'In Progress');
  assert.throws(() => kept.touch('t1'), /a touch came after the write's batch was made/);
  assert.throws(() => kept.move({ key: 't1', from: 'In Progress', to: 'QA', actor: 'bot' }), /a move came after the write's batch was made/);
});

test('a helper that fails unawaited refuses the write at settle, and leaves no rejection unhandled', async () => {
  const unhandled = [];
  const listen = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', listen);
  try {
    const db = emptyDb();
    const policy = definePolicy({
      api: '1.0',
      actors: (id) => ({ ada: { type: 'human', level: 'owner' }, bo: { type: 'agent', level: 'member' }, bot: { type: 'service', level: 'member' } })[id] ?? null,
      async write(op, s, b) {
        if (op.name !== 'comment.add') return;
        b.move({ key: 't1', from: 'Selected', to: 'Later', actor: 'bot' });
        // A turn of the event loop before the batch is made: the fault is out, and nobody has awaited it yet.
        await new Promise((resolve) => { setImmediate(resolve); });
      },
    });
    const t = createTracker({ db, now: () => '2026-03-01T00:00:00Z', policy });
    await t.epicCreate('ada', { summary: 'E', priority: 'Low' });
    await t.create('ada', { epic: 'e1', summary: 'T', priority: 'Low', assignee: 'bo', reviewer: 'ada' });
    await assert.rejects(t.commentAdd('ada', { key: 't1', body: 'go' }), (e) => e instanceof TypeError && /"Later" is none/.test(e.message));
    await new Promise((resolve) => { setImmediate(resolve); });
    assert.deepEqual(unhandled, [], 'the fault refused the write and went nowhere else');
    assert.deepEqual(db.rows("SELECT count(*) AS n FROM comments WHERE body = 'go'"), [{ n: 0 }]);
  } finally {
    process.off('unhandledRejection', listen);
  }
});
