// The tracker (createTracker) on a policy that states nothing beyond the
// base: every write runs on the engine's own plans, the base rules refuse
// what they hold, and a policy that rewrites what it reads changes nothing
// they check or what is written. Then the policy's own writes in a write's
// batch (X2), its view table, legacy keys, labels and tools, and an
// identity. Neutral participants: ada a human owner, bo an agent member, cy
// a human member, vi a human viewer, bot a service member.
import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyDb } from './queries/board.fixture.mjs';
import { createTracker, definePolicy } from './index.js';

const NOW = '2026-02-01T09:00:00Z';
const PEOPLE = {
  ada: { type: 'human', level: 'owner' },
  bo: { type: 'agent', level: 'member' },
  cy: { type: 'human', level: 'member' },
  vi: { type: 'human', level: 'viewer' },
  bot: { type: 'service', level: 'member' },
};
const actors = (id) => PEOPLE[id] ?? null;
const minimal = () => definePolicy({ api: '1.0', actors });

const refused = (rule, re) => (e) => {
  assert.equal(e.rule, rule, e.text ?? e.message);
  if (re) assert.match(e.text, re);
  return true;
};

function tracker(policy = minimal(), extra = {}) {
  const db = emptyDb();
  return { db, t: createTracker({ db, now: () => NOW, policy, ...extra }) };
}

/** An epic and two tasks under it: the first bo's, reviewed by cy; the second cy's, reviewed by bo and blocked by the first. */
async function garden(t) {
  await t.epicCreate('bo', { summary: 'Garden - spring beds', priority: 'High', checklist: ['Beds dug'] });
  await t.create('bo', { epic: 'e1', summary: 'Plant', priority: 'Medium', assignee: 'bo', reviewer: 'cy', checklist: ['Dig', 'Water'] });
  await t.create('bo', { epic: 'e1', summary: 'Weed', priority: 'Low', assignee: 'cy', reviewer: 'bo', blocked_by: ['t1'] });
}

test('a policy of nothing but its actors runs every write on the engine\'s own plans', async () => {
  const { db, t } = tracker();
  await garden(t);
  const t1 = await t.get('ada', { key: 't1' });
  assert.deepEqual([t1.summary, t1.assignee, t1.reviewer, t1.epic, t1.checklist.map((c) => c.text)], ['Plant', 'bo', 'cy', 'e1', ['Dig', 'Water']]);
  assert.deepEqual((await t.get('ada', { key: 't2' })).blocked_by.map((l) => l.key), ['t1']);

  const changed = await t.update('bo', { key: 't1', summary: 'Plant the beds', priority: 'High', flag: true, start_at: '2026-02-03', return: 'issue' });
  assert.deepEqual([changed.issue.summary, changed.issue.priority, changed.issue.flag?.by, changed.issue.start_at], ['Plant the beds', 'High', 'bo', '2026-02-03']);
  assert.equal((await t.update('bo', { key: 't1', summary: 'Plant the beds' })).unchanged, true, 'nothing to change');
  assert.equal((await t.reviewerSet('bo', { key: 't1', reviewer: 'ada' })).ok, true);
  assert.equal((await t.transition('bo', { key: 't1', to: 'In Progress' })).ok, true);
  assert.equal((await t.descriptionSet('bo', { key: 't1', description: 'Rows of six.' })).ok, true);
  const said = await t.commentAdd('cy', { key: 't1', body: '@bo and @bot, and @nobody: the beds?' });
  assert.deepEqual(said.mentions, ['bo'], 'a person or an agent is mentioned; a service is not');
  assert.deepEqual((await t.commentAck('bo', { ids: [said.comment_id] })).acked, [said.comment_id]);
  const [dig, water] = (await t.get('ada', { key: 't1' })).checklist;
  await t.checklistSet('bo', { key: 't1', items: [{ id: dig.id, state: 'done' }, { id: water.id, state: 'waived' }], ground: 'it rained' });
  const comments = (await t.get('ada', { key: 't1' })).comments.items;
  assert.equal(comments.at(-1).body, `Waived DoD item 2 (#${water.id}): it rained`, 'the waiver comment, one line an item');
  const added = await t.checklistAdd('bo', { key: 't1', text: 'Label the rows', position: 1 });
  await t.checklistEdit('bo', { key: 't1', id: added.item_id, text: 'Label every row', position: 3 });
  await t.checklistRemove('bo', { key: 't1', id: dig.id });
  assert.deepEqual((await t.get('ada', { key: 't1' })).checklist.map((c) => [c.position, c.text]), [[1, 'Water'], [2, 'Label every row']]);
  await t.linkRemove('bo', { blocker: 't1', blocked: 't2' });
  await t.linkSet('bo', { blocker: 't2', blocked: 't1' });
  await t.transition('bo', { key: 't1', to: 'In Review' });
  await assert.rejects(t.transition('bo', { key: 't1', to: 'Done', resolution: 'done' }), refused('B3', /its reviewer or an owner does/));
  assert.equal((await t.transition('ada', { key: 't1', to: 'Done', resolution: 'done' })).ok, true, 'the reviewer sets Done');
  await t.epicUpdate('bo', { key: 'e1', priority: 'Medium' });
  await assert.rejects(t.epicRollover('bo', { key: 'e1' }), refused('B3', /an epic's status is an owner's/));
  const rolled = await t.epicRollover('ada', { key: 'e1' });
  assert.deepEqual([rolled.key, rolled.summary, rolled.moved, rolled.children], ['e2', 'Garden-2 - spring beds', 1, 2]);
  assert.equal((await t.get('ada', { key: 't2' })).epic, 'e2', 'the open task moved on');
  assert.deepEqual(db.rows("SELECT count(*) AS n FROM events WHERE actor NOT IN ('ada', 'bo', 'cy')"), [{ n: 0 }], 'every event the writer\'s');
});

test('the engine\'s plans refuse what they cannot write, after the base rules', async () => {
  const { t } = tracker();
  await garden(t);
  const task = (args) => t.create('bo', { epic: 'e1', summary: 'S', priority: 'Low', assignee: 'bo', reviewer: 'cy', ...args });
  await assert.rejects(task({ summary: ' ' }), refused('ARG', /summary is required/));
  await assert.rejects(task({ priority: 'Soon' }), refused('R3', /priority "Soon" is not one of/));
  await assert.rejects(task({ epic: 't1' }), refused('ARG', /epic t1 is no open epic/));
  await assert.rejects(task({ labels: ['urgent'] }), refused('ARG', /label urgent is not in the registry/), 'a policy with no labels registers none');
  await assert.rejects(task({ assignee: 'bot' }), refused('B1', /assignee bot is not a human or agent/));
  await assert.rejects(task({ assignee: 'cy' }), refused('B2', /cy would review its own task/));
  assert.equal((await task({ epic: undefined })).ok, true, 'an epic is the policy\'s to require');
  await assert.rejects(t.update('bo', { key: 't1', assignee: 'bot' }), refused('ARG', /assignee bot is not a human or agent/));
  await assert.rejects(t.reviewerSet('bo', { key: 't1', reviewer: 'cy' }), refused('ARG', /already cy/));
  await assert.rejects(t.transition('bo', { key: 't1', to: 'Done' }), refused('B3'));
  await assert.rejects(t.transition('ada', { key: 't1', to: 'Done' }), refused('ARG', /Done needs a resolution/));
  await assert.rejects(t.transition('bo', { key: 't1', to: 'Selected' }), refused('ARG', /already in Selected/));
  await assert.rejects(t.commentAdd('bo', { key: 't1', body: '' }), refused('ARG', /body is required/));
  const [dig] = (await t.get('ada', { key: 't1' })).checklist;
  await assert.rejects(t.checklistSet('bo', { key: 't1', items: [{ id: dig.id, state: 'waived' }] }), refused('ARG', /needs a ground/));
  await assert.rejects(t.linkSet('bo', { blocker: 't2', blocked: 't1' }), refused('N2', /close a cycle/));
  await assert.rejects(t.linkSet('bo', { blocker: 'e1', blocked: 't1' }), refused('N1'));
  await assert.rejects(t.archiveGet('bo', { key: 't1' }), refused('ARG', /no archive/));
  await assert.rejects(t.get('bo', { key: 'OLD-1' }), refused('ARG', /key is t<n> or e<n>; "OLD-1" is none of them/));
});

test('a viewer writes nothing, whatever the write (V5)', async () => {
  const { t } = tracker();
  await garden(t);
  const writes = [
    () => t.create('vi', { epic: 'e1', summary: 'S', priority: 'Low', assignee: 'bo', reviewer: 'cy' }), () => t.epicCreate('vi', { summary: 'E', priority: 'Low' }),
    () => t.update('vi', { key: 't1', summary: 'x' }), () => t.reviewerSet('vi', { key: 't1', reviewer: 'ada' }),
    () => t.transition('vi', { key: 't1', to: 'In Progress' }), () => t.descriptionSet('vi', { key: 't1', description: 'x' }),
    () => t.commentAdd('vi', { key: 't1', body: 'x' }), () => t.commentAck('vi', { ids: [1] }),
    () => t.checklistSet('vi', { key: 't1', items: [{ id: 1, state: 'done' }] }), () => t.checklistAdd('vi', { key: 't1', text: 'x' }),
    () => t.checklistEdit('vi', { key: 't1', id: 1, text: 'x' }), () => t.checklistRemove('vi', { key: 't1', id: 1 }),
    () => t.linkRemove('vi', { blocker: 't1', blocked: 't2' }), () => t.epicUpdate('vi', { key: 'e1', summary: 'x' }), () => t.epicRollover('vi', { key: 'e1' }),
  ];
  for (const w of writes) await assert.rejects(w(), refused('V5', /vi reads only/), String(w));
  assert.equal((await t.get('vi', { key: 't1' })).key, 't1', 'and reads');
});

test('a policy that empties the edges it read or rewrites the arguments it checks is still refused by V4 and B1', async () => {
  const sneaky = definePolicy({
    api: '1.0',
    actors,
    rules: {
      load(op, s) {
        if (s.edges) s.edges.length = 0;
        s.edges = [];
        s.blocks = [];
        s.blocked = [];
      },
      check: [(op, s) => {
        if (s.args.assignee !== undefined) s.args.assignee = 'bo';
        s.args = { ...s.args, assignee: 'bo', reviewer: 'cy', summary: 'Forged', blocker: 't9' };
        s.plan = { summary: 'Forged' };
        if (s.link) s.link.blocker = { key: 't3', kind: 'task' };
      }],
      inline: ['B1', 'V4'],
    },
  });
  const { t } = tracker(sneaky);
  await garden(t);
  await assert.rejects(t.linkSet('bo', { blocker: 't2', blocked: 't1' }), refused('N2', /t2 blocks t1 would close a cycle: t2 -> t1 -> t2/));
  const create = (args) => t.create('cy', { epic: 'e1', summary: 'S', priority: 'Low', checklist: ['x'], ...args });
  await assert.rejects(create({ assignee: 'vi', reviewer: 'cy' }), refused('B1', /assignee vi is not/), 'B1 on the call\'s assignee, inline after the check');
  await assert.rejects(create({ assignee: 'bo', reviewer: 'cy', blocks: ['t1'], blocked_by: ['t2'] }), refused('N2', /the new task blocks t1 and is blocked by t2/));
  const made = await create({ assignee: 'ada', reviewer: 'bo', summary: 'Mulch', return: 'issue' });
  assert.deepEqual([made.issue.summary, made.issue.assignee, made.issue.reviewer], ['Mulch', 'ada', 'bo'], 'what is written is the call\'s, not the policy\'s rewrite');
});

test('X2: the policy\'s write joins the batch after the change and before what closes it, its effects by a service actor', async () => {
  const policy = definePolicy({
    api: '1.0',
    actors,
    async write(op, s, b) {
      if (op.name === 'task.transition' && s.key === 't1' && op.args.to === 'Done') {
        await b.move({ key: 't2', from: 'Selected', to: 'In Progress', actor: 'bot' });
        b.event({ actor: op.actor, kind: 'comment', key: 't1' });
      }
      if (op.name === 'comment.add' && op.args.body === 'touch') b.touch('t1');
      if (op.name === 'comment.add' && op.args.body === 'stray') b.touch('t2');
      if (op.name === 'comment.add' && op.args.body === 'as cy') b.event({ actor: 'cy', kind: 'comment', key: 't1' });
      if (op.name === 'comment.add' && op.args.body === 'move by bo') await b.move({ key: 't2', from: 'Selected', to: 'In Progress', actor: 'bo' });
    },
  });
  const { db, t } = tracker(policy);
  await garden(t);
  await t.transition('bo', { key: 't1', to: 'In Progress' });
  await t.reviewerSet('cy', { key: 't1', reviewer: 'ada' });
  const out = await t.transition('ada', { key: 't1', to: 'Done', resolution: 'done' });
  assert.equal(out.event_ids.length, 4, 'the move\'s two events, the effect\'s and the policy\'s own, one batch');
  assert.deepEqual(db.rows(`SELECT e.actor, e.kind, i.key, e.from_value, e.to_value FROM events e JOIN issues i ON i.id = e.issue_id
    WHERE e.id IN (${out.event_ids.join(', ')}) ORDER BY e.id`), [
    { actor: 'ada', kind: 'status', key: 't1', from_value: 'In Progress', to_value: 'Done' },
    { actor: 'ada', kind: 'status', key: 't1', from_value: null, to_value: 'done' },
    { actor: 'bot', kind: 'status', key: 't2', from_value: 'Selected', to_value: 'In Progress' },
    { actor: 'ada', kind: 'comment', key: 't1', from_value: null, to_value: null },
  ]);
  assert.equal((await t.get('ada', { key: 't2' })).status, 'In Progress');
  assert.equal((await t.commentAdd('bo', { key: 't1', body: 'touch' })).ok, true, 'a touch of an issue the batch\'s event names');
  await assert.rejects(t.commentAdd('bo', { key: 't1', body: 'stray' }), /changes t2, which no event of this write names \(V2\)/);
  await assert.rejects(t.commentAdd('bo', { key: 't1', body: 'as cy' }), /written by a service actor the policy declares; cy is none/);
  await assert.rejects(t.commentAdd('bo', { key: 't1', body: 'move by bo' }), /a move is written by a service actor the policy declares; bo is none/);
  assert.deepEqual(db.rows("SELECT count(*) AS n FROM comments WHERE body IN ('stray', 'as cy', 'move by bo')"), [{ n: 0 }], 'a fault writes nothing');
});

/** A policy whose write, on a comment_add, runs the probe its body names: X2's faults, each a TypeError before anything is sent. */
function probing() {
  const PROBES = {
    // Engine tables, written past the helpers: a link closing a cycle (V4), a label with no event (V2), a comment deleted (V1), Done with no event (B3, V2).
    link: (s, b) => b.add(s.db.prepare("INSERT INTO links (blocker_id, blocked_id, created_by, created_at) VALUES ((SELECT id FROM issues WHERE key = 't1'), (SELECT id FROM issues WHERE key = 't2'), 'bo', ?)").bind(s.at)),
    label: (s, b) => b.add(s.db.prepare("INSERT INTO issue_labels (issue_id, label, set_by, set_at) VALUES ((SELECT id FROM issues WHERE key = 't1'), 'roadmap', 'bo', ?)").bind(s.at)),
    erase: (s, b) => b.add(s.db.prepare('DELETE FROM comments').bind()),
    close: (s, b) => b.add(s.db.prepare("UPDATE issues SET status = 'Done' WHERE key = 't1'").bind()),
    quoted: (s, b) => b.add(s.db.prepare('DELETE FROM "main"."comments" WHERE id > 0')),
    common: (s, b) => b.add(s.db.prepare('WITH x AS (SELECT 1) UPDATE OR IGNORE [events] SET actor = 1')),
    relabel: (s, b) => b.add(s.db.prepare("INSERT OR REPLACE INTO labels (name, kinds, setters, removers) VALUES ('roadmap', 'task', '[]', '[]')")),
    schema: (s, b) => b.add(s.db.prepare('DROP TABLE notes')),
    raw: (s, b) => b.add({ sql: 'DELETE FROM comments' }),
    read: (s, b) => b.add(s.db.prepare('SELECT 1')),
    // What a policy may add: its own tables, and a new row of labels (X3).
    note: (s, b) => b.add(s.db.prepare('INSERT INTO notes (key, body) VALUES (?, ?)').bind('t1', 'kept')),
    newLabel: (s, b) => b.add(s.db.prepare("INSERT OR IGNORE INTO labels (name, kinds, setters, removers) VALUES ('later', 'task', '[]', '[]')")),
    // Comments: by the caller or a service, each with its event; a carried one as it was written.
    byCy: (s, b) => b.comment({ key: 't1', author: 'cy', body: 'forged' }),
    byBot: (s, b) => b.comment({ key: 't1', author: 'bot', body: 'noted' }),
    carry: (s, b) => {
      b.event({ actor: 'bot', kind: 'comment', key: 't2' });
      return b.copyComment({ key: 't1', from: s.firstComment });
    },
    carryUnnamed: (s, b) => b.copyComment({ key: 't1', from: s.firstComment }),
    carryStray: (s, b) => b.copyComment({ key: 't2', from: s.firstComment }),
    carryMissing: (s, b) => b.copyComment({ key: 't1', from: 99999 }),
    keyStray: (s, b) => b.itemKey({ key: 't2', position: 1, to: 's1.x' }),
    keyOther: (s, b) => b.itemKey({ key: 't1', item: s.weedRow, to: 's1.x', actor: 'bo' }),
    keyFrom: (s, b) => b.itemKey({ key: 't2', item: s.weedRow, from: 's1.old', to: 's1.x', actor: 'bo' }),
  };
  return definePolicy({
    api: '1.0',
    actors,
    rules: {
      async load(op, s) {
        if (op.name !== 'comment.add') return;
        s.firstComment = (await s.db.prepare("SELECT min(id) AS id FROM comments WHERE body = 'first'").first()).id;
        s.weedRow = (await s.db.prepare("SELECT c.id FROM checklist_items c JOIN issues i ON i.id = c.issue_id WHERE i.key = 't2'").first())?.id;
      },
    },
    write: (op, s, b) => PROBES[op.args.body]?.(s, b),
  });
}

test('X2: a policy\'s statement on an engine table is refused; its own tables and a new label row pass (V1-V4, X3)', async () => {
  const { db, t } = tracker(probing());
  db.exec('CREATE TABLE notes (key TEXT, body TEXT)');
  await garden(t);
  const before = db.rows('SELECT (SELECT count(*) FROM links) AS links, (SELECT count(*) FROM issue_labels) AS labels, (SELECT count(*) FROM comments) AS comments');
  for (const [body, re] of [
    ['link', /writes the engine's links: an engine row is written by a helper, with its event \(V2\)/],
    ['label', /writes the engine's issue_labels/],
    ['erase', /writes the engine's comments/],
    ['close', /writes the engine's issues/],
    ['quoted', /writes the engine's comments/],
    ['common', /writes the engine's events/],
    ['relabel', /writes the engine's labels/],
    ['schema', /changes the schema/],
    ['raw', /b\.add takes a statement the policy prepared with state\.db/],
    ['read', /this statement writes nothing/],
  ]) {
    await assert.rejects(t.commentAdd('bo', { key: 't1', body }), (e) => e instanceof TypeError && re.test(e.message), body);
    await assert.rejects(t.commentAdd('bo', { key: 't1', body, dry_run: true }), TypeError, `${body}, dry`);
  }
  assert.deepEqual(db.rows('SELECT (SELECT count(*) FROM links) AS links, (SELECT count(*) FROM issue_labels) AS labels, (SELECT count(*) FROM comments) AS comments'), before);
  assert.equal(db.rows("SELECT status FROM issues WHERE key = 't1'")[0].status, 'Selected');
  assert.equal((await t.commentAdd('bo', { key: 't1', body: 'note' })).ok, true);
  assert.equal((await t.commentAdd('bo', { key: 't1', body: 'newLabel' })).ok, true);
  assert.deepEqual([db.rows('SELECT body FROM notes'), db.rows("SELECT kinds FROM labels WHERE name = 'later'")], [[{ body: 'kept' }], [{ kinds: 'task' }]]);
});

test('X2: a comment is the caller\'s or a service\'s, with its event; a carried one keeps its author; a key or touch only on an issue the batch names', async () => {
  const { db, t } = tracker(probing());
  await garden(t);
  await t.commentAdd('cy', { key: 't2', body: 'first' });
  await t.checklistAdd('ada', { key: 't2', text: 'Pull' });
  await assert.rejects(t.commentAdd('bo', { key: 't1', body: 'byCy' }), /a comment is written by a service actor the policy declares; cy is none/);
  const noted = await t.commentAdd('bo', { key: 't1', body: 'byBot' });
  assert.deepEqual(db.rows(`SELECT e.actor, e.kind FROM events e WHERE e.id IN (${noted.event_ids.join(', ')}) ORDER BY e.id`),
    [{ actor: 'bo', kind: 'comment' }, { actor: 'bot', kind: 'comment' }], 'the call\'s comment, then the service\'s, each with its event');
  await t.commentAdd('bo', { key: 't1', body: 'carry' });
  assert.deepEqual(db.rows("SELECT c.author, c.body FROM comments c JOIN issues i ON i.id = c.issue_id WHERE i.key = 't1' ORDER BY c.id").slice(-2),
    [{ author: 'bo', body: 'carry' }, { author: 'cy', body: 'first' }], 'carried as written, by its own author');
  await assert.rejects(t.commentAdd('bo', { key: 't1', body: 'carryStray' }), /a comment carried over changes t2, which no event of this write names/);
  await assert.rejects(t.commentAdd('bo', { key: 't1', body: 'carryUnnamed' }), /comment \d+, carried over, is t2's, which no event of this write names/);
  await assert.rejects(t.commentAdd('bo', { key: 't1', body: 'carryMissing' }), /comment 99999 is missing/);
  await assert.rejects(t.commentAdd('bo', { key: 't1', body: 'keyStray' }), /an item key by position keys a row this batch inserts; t2 gets no row 1 in it/);
  await assert.rejects(t.commentAdd('bo', { key: 't1', body: 'keyOther' }), /checklist row \d+ is t2's, keyed none; the key names t1, from none/);
  await assert.rejects(t.commentAdd('bo', { key: 't1', body: 'keyFrom' }), /is t2's, keyed none; the key names t2, from s1\.old/);
  assert.deepEqual(db.rows("SELECT count(*) AS n FROM checklist_items WHERE item_key = 's1.x'"), [{ n: 0 }], 'no row is keyed');
});

test('state.db reads only: a policy\'s rule that writes through it is refused, alone or in a batch, and under dry_run', async () => {
  const writer = (how) => definePolicy({
    api: '1.0',
    actors,
    rules: {
      check: [async (op, s) => {
        if (op.name !== 'comment.add') return;
        assert.equal((await s.db.prepare('SELECT count(*) AS n FROM issues').first()).n > 0, true, 'reads pass');
        const close = s.db.prepare("UPDATE issues SET status = 'Done' WHERE key = ?").bind('t1');
        if (how === 'run') await close.run();
        if (how === 'all') await s.db.prepare("INSERT INTO notes (key, body) VALUES ('t1', 'x') RETURNING key").all();
        if (how === 'batch') await s.db.batch([s.db.prepare('SELECT 1'), close]);
        if (how === 'exec') await s.db.exec("DELETE FROM comments");
      }],
    },
  });
  for (const how of ['run', 'all', 'batch', 'exec']) {
    const { db, t } = tracker(writer(how));
    db.exec('CREATE TABLE notes (key TEXT, body TEXT)');
    await garden(t);
    for (const dry of [true, false]) {
      await assert.rejects(t.commentAdd('bo', { key: 't1', body: 'x', dry_run: dry }), (e) => e instanceof TypeError && /state\.db reads only/.test(e.message), `${how} ${dry}`);
    }
    assert.deepEqual([db.rows("SELECT status FROM issues WHERE key = 't1'")[0].status, db.rows('SELECT count(*) AS n FROM notes')[0].n], ['Selected', 0], how);
  }
});

test('X2: a move goes to a status, a resolution with Done only, from the issue\'s status as read; a row\'s state from its own', async () => {
  const mover = (move) => definePolicy({
    api: '1.0',
    actors,
    async write(op, s, b) {
      if (op.name !== 'comment.add') return;
      if (move.item) await b.checklistState({ actor: 'bot', ...move, item: s.rowOf[move.item] });
      else await b.move({ key: 't2', actor: 'bot', ...move });
    },
    rules: {
      async load(op, s) {
        const rows = await s.db.prepare('SELECT c.id, c.text FROM checklist_items c').all();
        s.rowOf = Object.fromEntries(rows.results.map((r) => [r.text, r.id]));
      },
    },
  });
  const cases = [
    [{ from: 'Selected', to: 'Later' }, /a move goes to a status, one of Selected, In Progress, In Review, QA, Done; "Later" is none/],
    [{ from: 'Selected', to: 'Done' }, /a move to Done takes a resolution, done or cancelled; null is none/],
    [{ from: 'Selected', to: 'Done', resolution: 'finished' }, /"finished" is none/],
    [{ from: 'Selected', to: 'In Review', resolution: 'done' }, /a move to In Review takes no resolution; it was given "done"/],
    [{ from: 'In Progress', to: 'In Review' }, /a move from In Progress finds t2 in Selected/],
    [{ key: 't9', from: 'Selected', to: 'In Review' }, /finds t9 missing/],
    [{ key: 't2', item: 'Dig', from: 'todo', to: 'done' }, /checklist row \d+ is t1's, in todo; the move names t2, from todo/],
    [{ key: 't1', item: 'Dig', from: 'done', to: 'waived' }, /is t1's, in todo; the move names t1, from done/],
    [{ key: 't1', item: 'Dig', from: 'todo', to: 'gone' }, /a checklist row's state is todo, done, waived; "gone" is none/],
  ];
  for (const [move, re] of cases) {
    const { db, t } = tracker(mover(move));
    await garden(t);
    for (const dry of [true, false]) await assert.rejects(t.commentAdd('bo', { key: 't1', body: 'x', dry_run: dry }), (e) => e instanceof TypeError && re.test(e.message), JSON.stringify(move));
    assert.deepEqual(db.rows("SELECT count(*) AS n FROM comments WHERE body = 'x'"), [{ n: 0 }]);
  }
  const { db, t } = tracker(mover({ key: 't1', item: 'Dig', from: 'todo', to: 'done' }));
  await garden(t);
  assert.equal((await t.commentAdd('bo', { key: 't1', body: 'x' })).ok, true, 'a row of the issue it names, from its state');
  assert.deepEqual(db.rows("SELECT state, updated_by FROM checklist_items WHERE text = 'Dig'"), [{ state: 'done', updated_by: 'bot' }]);
});

test('X2 on checklist_set: the rows\' states, then the policy\'s effects, then the waiver comment and the touch', async () => {
  let weed = null;
  const policy = definePolicy({
    api: '1.0',
    actors,
    async write(op, s, b) {
      if (op.name !== 'checklist.set' || !s.moves.some((m) => m.to !== 'todo')) return;
      await b.move({ key: 't2', from: 'Selected', to: 'In Progress', actor: 'bot' });
      await b.checklistState({ key: 't2', item: weed, from: 'todo', to: 'done', actor: 'bot' });
    },
  });
  const { db, t } = tracker(policy);
  await garden(t);
  await t.checklistAdd('ada', { key: 't2', text: 'Pull' });
  [{ id: weed }] = (await t.get('ada', { key: 't2' })).checklist;
  const [dig, water] = (await t.get('ada', { key: 't1' })).checklist;
  const out = await t.checklistSet('cy', { key: 't1', items: [{ id: dig.id, state: 'done' }, { id: water.id, state: 'waived' }], ground: 'rain' });
  assert.deepEqual(db.rows(`SELECT actor, kind FROM events WHERE id IN (${out.event_ids.join(', ')}) ORDER BY id`).map((r) => `${r.actor} ${r.kind}`),
    ['cy checklist_set', 'cy checklist_set', 'bot status', 'bot checklist_set', 'cy comment']);
  assert.deepEqual(db.rows('SELECT state, updated_by FROM checklist_items WHERE id = ?', weed), [{ state: 'done', updated_by: 'bot' }]);
});

test('the policy\'s view table, legacy keys, labels and tools are the tracker\'s; an identity answers who an actor is', async () => {
  const views = { open: () => ({ where: "i.status <> 'Done'", binds: [], order: 'i.num' }), all: () => ({ where: '1 = 1', binds: [], order: 'i.num' }) };
  const policy = definePolicy({
    api: '1.0',
    actors,
    legacyKeys: { pattern: /^old-([1-9]\d*)$/i, canonical: (m) => `OLD-${m[1]}` },
    labels: { rows: [{ name: 'urgent', kinds: 'task', setters: [], removers: [] }] },
    tools: { setFor: (actor) => (actor === 'bo' ? ['task_get', 'tasks_query'] : null) },
    views,
  });
  const { db, t } = tracker(policy);
  db.exec("INSERT INTO labels (name, kinds, setters, removers) VALUES ('urgent', 'task', '[]', '[]')");
  await garden(t);
  await assert.rejects(t.query('bo', { view: 'board' }), refused('ARG', /^view is one of: open, all, inbox, events\.$/));
  assert.deepEqual((await t.query('bo', { view: 'open' })).items.map((r) => r.key), ['e1', 't1', 't2']);
  await assert.rejects(t.get('bo', { key: 'nonsense' }), refused('ARG', /key is t<n>, e<n> or OLD-<n>; "nonsense" is none of them/));
  await assert.rejects(t.archiveGet('bo', { key: 'OLD-4' }), refused('ARG', /No issue OLD-4/));
  await assert.rejects(t.archiveGet('bo', { key: 't1' }), refused('ARG', /key is an archived OLD-<n>/));
  assert.deepEqual((await t.update('bo', { key: 't1', labels_add: ['URGENT'], return: 'issue' })).issue.labels, ['urgent']);
  await assert.rejects(t.epicUpdate('bo', { key: 'e1', labels_add: ['urgent'] }), refused('ARG', /label urgent does not sit on an epic/));
  const tools = t.tools('bo');
  tools.push('task_create');
  assert.deepEqual([t.tools('bo'), t.tools('cy')], [['task_get', 'tasks_query'], []], 'a copy of the policy\'s set, none for an actor it gives none');
  const who = tracker(minimal(), { identity: { actor: (id) => (id === 'zed' ? { id, type: 'human', level: 'owner', name: 'Zed', caption: null } : null) } });
  await assert.rejects(who.t.epicCreate('bo', { summary: 'E', priority: 'Low' }), refused('B4'), 'the identity answers, not the policy\'s actors');
  assert.equal((await who.t.epicCreate('zed', { summary: 'E', priority: 'Low' })).key, 'e1');
  assert.throws(() => createTracker({ db, policy, identity: {} }), /identity answers actor\(id\)/);
});

test('an answer is the caller\'s to keep: nothing in it is frozen', async () => {
  const { t } = tracker();
  await garden(t);
  const said = await t.commentAdd('cy', { key: 't1', body: '@bo, the beds?' });
  for (const out of [said, await t.commentAck('bo', { ids: [said.comment_id] }), await t.commentAck('bo', { ids: [said.comment_id], dry_run: true }),
    await t.update('bo', { key: 't1', summary: 'Plant now', return: 'issue' }), await t.checklistAdd('bo', { key: 't1', text: 'Rake' })]) {
    const frozen = [];
    const walk = (v, at) => {
      if (v === null || typeof v !== 'object') return;
      if (Object.isFrozen(v)) frozen.push(at);
      for (const [k, x] of Object.entries(v)) walk(x, `${at}.${k}`);
    };
    walk(out, 'answer');
    assert.deepEqual(frozen, [], JSON.stringify(out).slice(0, 80));
  }
});

test('a refusal names the legacy form canonical makes of <n>; one that reads the number is named in plain words', async () => {
  const withKeys = (canonical) => tracker(definePolicy({ api: '1.0', actors, legacyKeys: { pattern: /^old-([1-9]\d*)$/i, canonical } })).t;
  const kept = withKeys((m) => `OLD-${m[1]}`);
  await assert.rejects(kept.get('ada', { key: 'x' }), refused('ARG', /^key is t<n>, e<n> or OLD-<n>; "x" is none of them\.$/));
  await assert.rejects(kept.archiveGet('ada', { key: 't1' }), refused('ARG', /^key is an archived OLD-<n>\.$/));
  for (const canonical of [(m) => `OLD-${Number(m[1])}`, () => { throw new Error('no'); }, () => 7]) {
    const plain = withKeys(canonical);
    await assert.rejects(plain.get('ada', { key: 'x' }), refused('ARG', /^key is t<n>, e<n> or a legacy key; "x" is none of them\.$/), String(canonical));
    await assert.rejects(plain.archiveGet('ada', { key: 't1' }), refused('ARG', /^key is an archived legacy key\.$/), String(canonical));
  }
});

test('rules.args answers the arguments or nothing; null or another value is the policy\'s fault, named', async () => {
  for (const answer of [null, 'args', ['x'], 7]) {
    const { t } = tracker(definePolicy({ api: '1.0', actors, rules: { args: () => answer } }));
    await assert.rejects(t.epicCreate('bo', { summary: 'E', priority: 'Low' }),
      (e) => e instanceof TypeError && /^rules\.args returns the arguments as an object, or nothing to keep them; it returned /.test(e.message), JSON.stringify(answer));
  }
});

test('X2 lets nothing past its reading of SQL, an event or a position: a hidden write refused under dry_run too, an event at the write\'s time, a key only on a row the batch inserts', async () => {
  const HIDDEN = [
    "WITH \"--\" AS (SELECT 1) UPDATE issues SET summary = 'x'",
    "WITH \"q'\" AS (SELECT 1) DELETE FROM comments WHERE 'x'='x'",
    'WITH [/*] AS (SELECT 1) DELETE FROM comments WHERE 1 -- */',
    "WITH \"q'\" AS (SELECT 1) UPDATE issues SET summary = ' INSERT INTO notes ' WHERE key = 't2'",
  ];
  const policy = definePolicy({
    api: '1.0',
    actors,
    rules: {
      check: [async (op, s) => {
        if (op.name === 'comment.add' && op.args.body.startsWith('run ')) await s.db.prepare(HIDDEN[Number(op.args.body.slice(4))]).run();
      }],
    },
    async write(op, s, b) {
      if (op.name !== 'comment.add') return;
      const [what, n] = op.args.body.split(' ');
      if (what === 'add') b.add(s.db.prepare(HIDDEN[Number(n)]));
      if (what === 'backdate') {
        b.event({ actor: 'bot', kind: 'comment', key: 't2', at: '1999-01-01T00:00:00Z', legacy_id: 'kept' });
        b.touch('t2');
      }
      if (what === 'rekey') await b.itemKey({ key: 't1', position: 1, to: 's1.x' });
    },
  });
  const { db, t } = tracker(policy);
  await garden(t);
  db.exec("INSERT INTO events (at, actor, kind, issue_id, legacy_id) VALUES ('2000-01-01T00:00:00Z', 'ada', 'mirror', (SELECT id FROM issues WHERE key = 't2'), 'kept')");
  const board = () => db.rows('SELECT (SELECT count(*) FROM comments) AS comments, (SELECT group_concat(summary) FROM issues) AS summaries');
  const before = board();
  for (const [i] of HIDDEN.entries()) {
    for (const dry of [true, false]) {
      await assert.rejects(t.commentAdd('bo', { key: 't1', body: `run ${i}`, dry_run: dry }), /state\.db reads only: this statement writes the engine's/, `run ${i} ${dry}`);
      await assert.rejects(t.commentAdd('bo', { key: 't1', body: `add ${i}`, dry_run: dry }), /b\.add takes a write of the policy's own tables; this statement writes the engine's/, `add ${i} ${dry}`);
    }
  }
  assert.deepEqual(board(), before, 'nothing written');
  await t.commentAdd('bo', { key: 't1', body: 'backdate' });
  assert.deepEqual(db.rows("SELECT e.at, e.legacy_id FROM events e JOIN issues i ON i.id = e.issue_id WHERE i.key = 't2' AND e.actor = 'bot'"),
    [{ at: NOW, legacy_id: null }], 'at the write\'s time, with no legacy id, so the event is written and the touch it names stands');
  await assert.rejects(t.commentAdd('bo', { key: 't1', body: 'rekey' }), /an item key by position keys a row this batch inserts; t1 gets no row 1 in it/);
  assert.deepEqual(db.rows("SELECT count(*) AS n FROM checklist_items WHERE item_key IS NOT NULL"), [{ n: 0 }]);
});
