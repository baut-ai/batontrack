// The base rules and the invariants V4, V5, on neutral
// participants: alice a human owner, bob an agent member, cy a human member,
// vic a human viewer, svc a service member.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Refusal } from '../domain/refusal.js';
import { BASE, OPERATIONS, REPLACEABLE, STEPS } from './base.js';

const PEOPLE = {
  alice: { type: 'human', level: 'owner' },
  bob: { type: 'agent', level: 'member' },
  cy: { type: 'human', level: 'member' },
  vic: { type: 'human', level: 'viewer' },
  svc: { type: 'service', level: 'member' },
};
const actors = (id) => PEOPLE[id] ?? null;

const refuses = (fn, rule, name, re) => assert.throws(fn, (e) => {
  assert.ok(e instanceof Refusal, String(e));
  assert.equal(e.rule, rule, e.text);
  assert.equal(e.ruleName, name, e.text);
  if (re) assert.match(e.text, re);
  return true;
});

const op = (name, actor) => ({ name, actor });
const task = (over = {}) => ({ key: 't1', kind: 'task', status: 'In Review', assignee: 'bob', reviewer: 'cy', ...over });

test('the steps run V4, V5, then B1-B4; only B2-B4 are replaceable; the writes are named', () => {
  assert.deepEqual(STEPS, ['V4', 'V5', 'B1', 'B2', 'B3', 'B4']);
  assert.deepEqual(REPLACEABLE, ['B2', 'B3', 'B4']);
  assert.deepEqual(Object.keys(BASE), STEPS);
  assert.ok(OPERATIONS.includes('task.create') && OPERATIONS.includes('epic.rollover'));
  assert.equal(OPERATIONS.length, 16);
});

test('B1: a task is created with an assignee and a reviewer, each a human or agent at member or owner level', () => {
  const create = (args) => BASE.B1(op('task.create', 'bob'), { args }, actors);
  assert.doesNotThrow(() => create({ assignee: 'bob', reviewer: 'alice' }));
  assert.doesNotThrow(() => create({ assignee: ' Cy ', reviewer: 'BOB' }), 'named without case or spaces');
  refuses(() => create({ reviewer: 'alice' }), 'B1', 'assignee-at-creation', /^assignee is required: a human or agent at member or owner level\.$/);
  refuses(() => create({ assignee: 'svc', reviewer: 'alice' }), 'B1', 'assignee-at-creation', /^assignee svc is not a human or agent/);
  refuses(() => create({ assignee: 'vic', reviewer: 'alice' }), 'B1', 'assignee-at-creation', /vic is not/);
  refuses(() => create({ assignee: 'bob' }), 'B1', 'reviewer-at-creation', /^reviewer is required/);
  refuses(() => create({ assignee: 'bob', reviewer: 'nobody' }), 'B1', 'reviewer-at-creation', /reviewer nobody is not/);
  assert.doesNotThrow(() => BASE.B1(op('task.update', 'bob'), { args: {} }, actors), 'only a creation');
});

test('B2: the reviewer is not the assignee, at creation, on reviewer_set and on a reassignment', () => {
  const issue = task();
  refuses(() => BASE.B2(op('task.create', 'bob'), { args: { assignee: 'bob', reviewer: ' BOB' } }), 'B2', 'reviewer-not-assignee', /bob would review its own task/);
  refuses(() => BASE.B2(op('task.reviewer', 'cy'), { issue, args: { reviewer: 'bob' } }), 'B2', 'reviewer-not-assignee');
  refuses(() => BASE.B2(op('task.update', 'alice'), { issue, args: { assignee: 'cy' } }), 'B2', 'reviewer-not-assignee');
  assert.doesNotThrow(() => BASE.B2(op('task.update', 'alice'), { issue, args: { summary: 'x' } }));
  assert.doesNotThrow(() => BASE.B2(op('task.create', 'bob'), { args: { assignee: 'bob', reviewer: 'cy' } }));
});

test('B3: Done by the task\'s reviewer or an owner, either resolution; an epic\'s status by an owner', () => {
  const move = (actor, issue, to) => BASE.B3(op('task.transition', actor), { issue, args: { to } }, actors);
  assert.doesNotThrow(() => move('cy', task(), 'Done'), 'the reviewer');
  assert.doesNotThrow(() => move('alice', task(), 'Done'), 'an owner');
  refuses(() => move('bob', task(), 'Done'), 'B3', 'reviewer-sets-done', /bob may not set t1 Done: its reviewer or an owner does/);
  assert.doesNotThrow(() => move('bob', task(), 'In Progress'), 'another move is B4\'s');
  refuses(() => move('cy', task({ key: 'e1', kind: 'epic' }), 'Done'), 'B3', 'owner-moves-epic', /an epic's status is an owner's/);
  assert.doesNotThrow(() => move('alice', task({ key: 'e1', kind: 'epic' }), 'Selected'));
});

test('B3 holds a rollover too: it closes an epic, so it is an owner\'s', () => {
  const rollover = (actor, issue) => BASE.B3(op('epic.rollover', actor), { issue, args: { key: issue.key } }, actors);
  const epic = task({ key: 'e1', kind: 'epic', status: 'Selected', assignee: null, reviewer: null });
  assert.doesNotThrow(() => rollover('alice', epic));
  for (const actor of ['bob', 'cy', 'svc']) refuses(() => rollover(actor, epic), 'B3', 'owner-moves-epic', new RegExp(`${actor} may not move e1`));
  assert.doesNotThrow(() => rollover('bob', task()), 'a task named for a rollover is the operation\'s to refuse');
  for (const name of ['task.update', 'epic.update', 'epic.create']) assert.doesNotThrow(() => BASE.B3(op(name, 'bob'), { issue: epic, args: {} }, actors), name);
});

test('B4: every write by a member or an owner; a service at member level writes, an unknown actor does not', () => {
  for (const actor of ['alice', 'bob', 'cy', 'svc']) assert.doesNotThrow(() => BASE.B4(op('comment.add', actor), {}, actors), actor);
  refuses(() => BASE.B4(op('comment.add', 'nobody'), {}, actors), 'B4', 'member-writes', /nobody may not write: a member or an owner does/);
});

test('V5: a viewer reads only, whatever the write', () => {
  for (const name of OPERATIONS) refuses(() => BASE.V5(op(name, 'vic'), {}, actors), 'V5', 'viewer-reads', /vic reads only/);
  assert.doesNotThrow(() => BASE.V5(op('comment.add', 'nobody'), {}, actors), 'an unknown actor is B4\'s');
});

test('V4: a link joins two tasks and closes no cycle, on link_set and on a creation\'s links', () => {
  const t = (key, kind = 'task') => ({ key, kind });
  const edges = [['t2', 't3'], ['t3', 't4']];
  refuses(() => BASE.V4(op('link.set', 'bob'), { link: { blocker: t('e1', 'epic'), blocked: t('t2') }, edges }), 'N1', 'task-to-task');
  refuses(() => BASE.V4(op('link.set', 'bob'), { link: { blocker: t('t4'), blocked: t('t2') }, edges }), 'N2', 'no-cycle', /t4 -> t2 -> t3 -> t4/);
  refuses(() => BASE.V4(op('task.create', 'bob'), { blocks: [t('t2')], blocked: [t('t4')], edges }), 'N2', 'no-cycle', /new -> t2 -> t3 -> t4 -> new/);
  refuses(() => BASE.V4(op('task.create', 'bob'), { blocks: [], blocked: [t('e2', 'epic')], edges }), 'N1', 'task-to-task');
  assert.doesNotThrow(() => BASE.V4(op('task.create', 'bob'), { args: {} }), 'a creation without links');
  assert.doesNotThrow(() => BASE.V4(op('comment.add', 'bob'), {}));
});
