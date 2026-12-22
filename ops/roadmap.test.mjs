// The roadmap on FakeD1: a rollover chain of three epics,
// a cancelled item, a blocker cycle, a cross-epic blocker, the 200 cut, the
// next turn on a reviewer in QA, an epic with no roadmap items and a task
// under no epic. The participants are made up: ana, ben, cleo, dora.
import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyDb } from '../queries/board.fixture.mjs';
import * as w from '../queries/writes.js';
import { createTracker, definePolicy } from '../index.js';
import { ANSWER_BLOCKERS_MAX, BLOCKERS_MAX, stateOf } from './roadmap.js';

const NOW = '2026-02-01T10:00:00Z';
const policy = (extra = {}) => definePolicy({ api: '1.0', actors: () => ({ type: 'human', level: 'viewer' }), ...extra });

let num = { epic: 0, task: 0 };
const issue = (db, r) => {
  num[r.kind] = Math.max(num[r.kind], r.num);
  const done = r.status === 'Done';
  return w.insertIssue(db, {
    description: '', status: 'Selected', priority: 'Medium', created_by: 'ana', created_at: NOW, updated_at: NOW,
    summary: `${r.kind} ${r.num}`, key: `${r.kind === 'epic' ? 'e' : 't'}${r.num}`, resolved_at: done ? NOW : null, ...r,
  });
};
const epic = (db, n, extra = {}) => issue(db, { kind: 'epic', num: n, ...extra });
const task = (db, n, extra = {}) => issue(db, { kind: 'task', num: n, assignee: 'ben', reviewer: 'cleo', ...extra });
const label = (db, key, name = 'roadmap') => w.addLabel(db, key, name, 'ana', NOW);
const link = (db, blocker, blocked) => w.insertLink(db, blocker, blocked, 'ana', NOW);

async function boardOf(build, labels = ['roadmap']) {
  num = { epic: 0, task: 0 };
  const db = emptyDb();
  db.rows(`INSERT OR IGNORE INTO labels (name, kinds, setters, removers) VALUES ${labels.map((l) => `('${l}', 'task', '[]', '[]')`).join(', ')} RETURNING name`);
  for (const step of build(db)) await db.batch(step);
  return db;
}

/**
 * Three epics in a chain, the first two Done; a fourth open with no roadmap
 * item; a fifth Done with one. Under the chain: an item done, one cancelled,
 * one in progress blocked across epics by an open task that an open and a
 * Done task block, one in QA, one blocked by a cycle of two; and an item
 * under no epic.
 */
const scenario = (db) => [
  [
    epic(db, 1, { status: 'Done', resolution: 'done', summary: 'Spring' }),
  ], [
    epic(db, 2, { status: 'Done', resolution: 'done', summary: 'Spring, 2', succeeds: 'e1' }),
  ], [
    epic(db, 3, { summary: 'Spring, 3', succeeds: 'e2' }),
    epic(db, 4, { summary: 'Fences' }),
    epic(db, 5, { status: 'Done', resolution: 'done', summary: 'Winter' }),
  ], [
    task(db, 1, { epic: 'e1', status: 'Done', resolution: 'done' }),
    task(db, 2, { epic: 'e2', status: 'Done', resolution: 'cancelled' }),
    task(db, 3, { epic: 'e3', status: 'In Progress' }),
    task(db, 4, { epic: 'e3', status: 'QA', assignee: 'cleo', reviewer: 'dora' }),
    task(db, 5, { epic: 'e4' }),
    task(db, 6, { epic: 'e5', status: 'Done', resolution: 'done' }),
    task(db, 7, { epic: 'e4', status: 'In Review', assignee: 'dora', reviewer: 'ana' }),
    task(db, 8, { epic: 'e4', assignee: 'cleo' }),
    task(db, 9, { epic: 'e4', status: 'Done', resolution: 'done' }),
    task(db, 10, { epic: 'e3' }),
    task(db, 11, { epic: 'e3' }),
    task(db, 12, { epic: 'e3' }),
    task(db, 13, {}),
  ], [
    ...['t1', 't2', 't3', 't4', 't6', 't10', 't13'].map((k) => label(db, k)),
    link(db, 't7', 't3'), link(db, 't8', 't7'), link(db, 't9', 't7'),
    link(db, 't11', 't10'), link(db, 't12', 't11'), link(db, 't11', 't12'),
  ],
];

test('states by status and resolution', () => {
  assert.equal(stateOf({ status: 'Selected' }), 'not-started');
  assert.equal(stateOf({ status: 'In Progress' }), 'in-progress');
  assert.equal(stateOf({ status: 'In Review' }), 'in-acceptance');
  assert.equal(stateOf({ status: 'QA' }), 'in-acceptance');
  assert.equal(stateOf({ status: 'Done', resolution: 'done' }), 'done');
  assert.equal(stateOf({ status: 'Done', resolution: 'cancelled' }), 'cancelled');
});

test('a chain of three epics is one entry under its last; an epic with no roadmap item and a task under no epic are on none', async () => {
  const db = await boardOf(scenario);
  const map = await createTracker({ db, policy: policy() }).roadmap('ana');
  assert.deepEqual(Object.keys(map), ['epics', 'completed']);
  assert.deepEqual(map.epics.map((e) => [e.key, e.keys, e.summary, e.status]), [['e3', ['e1', 'e2', 'e3'], 'Spring, 3', 'Selected']]);
  assert.deepEqual(map.completed.map((e) => [e.key, e.keys]), [['e5', ['e5']]]);
  const [entry] = map.epics;
  assert.deepEqual(entry.items.map((i) => [i.key, i.state]),
    [['t1', 'done'], ['t2', 'cancelled'], ['t3', 'in-progress'], ['t4', 'in-acceptance'], ['t10', 'not-started']]);
  assert.deepEqual(entry.progress, { done: 1, cancelled: 1, total: 5, share: 0.25 });
  assert.deepEqual(map.completed[0].progress, { done: 1, cancelled: 0, total: 1, share: 1 });
  assert.ok(!JSON.stringify(map).includes('"t13"'), 'a task under no epic is on no entry');
  assert.ok(!JSON.stringify(map).includes('"e4"'), 'an epic with no roadmap item is no entry');
});

test('blockers across epics, open ones only, by number; next: the first unblocked link, depth first', async () => {
  const db = await boardOf(scenario);
  const items = Object.fromEntries((await createTracker({ db, policy: policy() }).roadmap('ana')).epics[0].items.map((i) => [i.key, i]));
  assert.deepEqual(items.t3.blockers, [
    { key: 't7', summary: 'task 7', status: 'In Review', assignee: 'dora', reviewer: 'ana', blocked_by: ['t8'] },
    { key: 't8', summary: 'task 8', status: 'Selected', assignee: 'cleo', reviewer: 'cleo', blocked_by: [] },
  ]);
  assert.equal(items.t3.blockers_cut, false);
  assert.deepEqual(items.t3.next, { actor: 'cleo', key: 't8', as: 'assignee' });
  assert.deepEqual(items.t4.next, { actor: 'dora', key: 't4', as: 'reviewer' }, 'in QA, its reviewer');
  assert.equal(items.t1.next, null, 'none on a Done item');
  assert.equal(items.t2.next, null);
  assert.deepEqual(items.t1.blockers, []);
});

test('a blocker cycle ends the walk: each blocker once, and no next', async () => {
  const db = await boardOf(scenario);
  const t10 = (await createTracker({ db, policy: policy() }).roadmap('ana')).epics[0].items.find((i) => i.key === 't10');
  assert.deepEqual(t10.blockers.map((b) => [b.key, b.blocked_by]), [['t11', ['t12']], ['t12', ['t11']]]);
  assert.equal(t10.next, null);
});

test(`the walk stops at ${BLOCKERS_MAX} blockers and says so`, async () => {
  const many = BLOCKERS_MAX + 5;
  const db = await boardOf((d) => [
    [epic(d, 1)],
    [task(d, 1, { epic: 'e1' }), ...Array.from({ length: many }, (_, i) => task(d, i + 2, { epic: 'e1' }))],
    [label(d, 't1'), ...Array.from({ length: many }, (_, i) => link(d, `t${i + 2}`, 't1'))],
  ]);
  const [item] = (await createTracker({ db, policy: policy() }).roadmap('ana')).epics[0].items;
  assert.equal(item.blockers.length, BLOCKERS_MAX);
  assert.equal(item.blockers_cut, true);
  assert.deepEqual(item.blockers.slice(0, 2).map((b) => b.key), ['t2', 't3']);
  assert.deepEqual(item.next, { actor: 'ben', key: 't2', as: 'assignee' });
});

test("the label is the policy's: roadmap.label, roadmap by default; a wrong one is refused at the start", async () => {
  const db = await boardOf((d) => [[epic(d, 1)], [task(d, 1, { epic: 'e1' }), task(d, 2, { epic: 'e1' })], [label(d, 't1'), label(d, 't2', 'plan')]], ['roadmap', 'plan']);
  const keys = async (p) => (await createTracker({ db, policy: p }).roadmap('ana')).epics[0].items.map((i) => i.key);
  assert.deepEqual(await keys(policy()), ['t1']);
  assert.deepEqual(await keys(policy({ roadmap: { label: 'plan' } })), ['t2']);
  assert.equal(policy().roadmap.label, 'roadmap');
  assert.throws(() => policy({ roadmap: { label: '' } }), /roadmap.label/);
  assert.throws(() => policy({ roadmap: { colour: 'red' } }), /roadmap takes no colour/);
});

test('an empty board: no entries', async () => {
  const db = await boardOf(() => []);
  assert.deepEqual(await createTracker({ db, policy: policy() }).roadmap('ana'), { epics: [], completed: [] });
});

test('the same answer on every surface: the tool roadmap_get, the owner methods, a viewer as a member', async () => {
  const { DISPATCH, TOOL_DEFS } = await import('../routes/tools.js');
  const { ownerMethods } = await import('../worker.js');
  const db = await boardOf(scenario);
  const tracker = createTracker({ db, policy: policy() });
  const answer = await tracker.roadmap('ana');
  assert.deepEqual(await DISPATCH.roadmap_get(tracker, 'ana', {}), answer);
  assert.deepEqual(await ownerMethods('ana')(tracker).roadmap(), answer);
  const member = createTracker({ db, policy: policy({ actors: () => ({ type: 'agent', level: 'member' }) }) });
  assert.deepEqual(await member.roadmap('bo'), answer);
  const { inputSchema } = TOOL_DEFS.find((t) => t.name === 'roadmap_get');
  assert.deepEqual([Object.keys(inputSchema.properties), inputSchema.required], [['project'], []]);
});

// 201 tasks block the item; one task blocks the first 200 of them and is
// itself blocked by another. The kept 200 hold none of that side: next was null.
test('next is found on the whole graph, past the kept 200', async () => {
  const build = (cycle) => (d) => [
    [epic(d, 1)],
    [...Array.from({ length: 202 }, (_, i) => task(d, i + 1, { epic: 'e1' })), task(d, 300, { epic: 'e1' }), task(d, 301, { epic: 'e1' })],
    [label(d, 't1'), ...Array.from({ length: 201 }, (_, i) => link(d, `t${i + 2}`, 't1')),
      ...Array.from({ length: 200 }, (_, i) => link(d, 't300', `t${i + 2}`)), link(d, 't301', 't300'), ...(cycle ? [link(d, 't300', 't301')] : [])],
  ];
  const first = async (cycle) => (await createTracker({ db: await boardOf(build(cycle)), policy: policy() }).roadmap('ana')).epics[0].items[0];
  const item = await first(false);
  assert.equal(item.blockers_cut, true);
  assert.ok(!item.blockers.some((b) => ['t202', 't300', 't301'].includes(b.key)), 'beyond the kept list');
  assert.deepEqual(item.next, { actor: 'ben', key: 't301', as: 'assignee' }, 'depth first by number: t2, t300, then t301 which nothing blocks');
  assert.deepEqual((await first(true)).next, { actor: 'ben', key: 't202', as: 'assignee' }, 'with t300 and t301 in a cycle, t202');
});

test(`a path of 2,000 roadmap tasks: the answer carries at most ${ANSWER_BLOCKERS_MAX} blockers and stays small`, async () => {
  const n = 2000;
  const db = await boardOf((d) => [
    [epic(d, 1)],
    Array.from({ length: n }, (_, i) => task(d, i + 1, { epic: 'e1' })),
    [...Array.from({ length: n }, (_, i) => label(d, `t${i + 1}`)), ...Array.from({ length: n - 1 }, (_, i) => link(d, `t${i + 2}`, `t${i + 1}`))],
  ]);
  const answer = await createTracker({ db, policy: policy() }).roadmap('ana');
  const items = answer.epics[0].items;
  assert.equal(items.reduce((sum, i) => sum + i.blockers.length, 0), ANSWER_BLOCKERS_MAX);
  assert.deepEqual(items.slice(0, 10).map((i) => i.blockers.length), Array(10).fill(BLOCKERS_MAX));
  assert.equal(items[10].blockers.length, 0);
  assert.equal(items[10].blockers_cut, true);
  assert.equal(items[n - 1].blockers_cut, false, 'the last link has nothing to cut');
  assert.deepEqual(items[10].next, { actor: 'ben', key: `t${n}`, as: 'assignee' }, 'next still found past the budget');
  const bytes = JSON.stringify(answer).length;
  assert.ok(bytes < 1_000_000, `${bytes} bytes`);
});

test('a blocker is an open task: an epic in a link is not one, and the walk stops at a Done task', async () => {
  const db = await boardOf((d) => [
    [epic(d, 1), epic(d, 2)],
    [task(d, 1, { epic: 'e1' }), task(d, 2, { epic: 'e1', status: 'Done', resolution: 'done' }), task(d, 3, { epic: 'e1', assignee: null })],
    [label(d, 't1'), link(d, 'e2', 't1'), link(d, 't2', 't1'), link(d, 't3', 't2')],
  ]);
  const [item] = (await createTracker({ db, policy: policy() }).roadmap('ana')).epics[0].items;
  assert.deepEqual(item.blockers, []);
  assert.deepEqual(item.next, { actor: 'ben', key: 't1', as: 'assignee' });
});

test('next on a link nobody is assigned: actor null', async () => {
  const db = await boardOf((d) => [
    [epic(d, 1)],
    [task(d, 1, { epic: 'e1' }), task(d, 2, { epic: 'e1', assignee: null })],
    [label(d, 't1'), link(d, 't2', 't1')],
  ]);
  const [item] = (await createTracker({ db, policy: policy() }).roadmap('ana')).epics[0].items;
  assert.deepEqual(item.next, { actor: null, key: 't2', as: 'assignee' });
});
