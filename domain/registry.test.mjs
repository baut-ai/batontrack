// The label registry's mechanism on made-up rows: how a row is held, the
// added rows beside the core ones, the kind a label fits, who a list names,
// and the names offered for an unknown label.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRegistry, labelFitsKind, labelRow, listAllows, nearestLabels } from './registry.js';

const ROWS = [
  { name: 'triage', kinds: 'task', setters: ['creator', 'editor'], removers: ['editor'], rule: 'Q1' },
  { name: 'theme-red', kinds: 'epic', setters: [], removers: [] },
  { name: 'shared', kinds: 'both', setters: ['crew'], removers: ['assignee'], rule: null },
];

test('a row keeps its five fields, frozen, its lists copied, and a rule it lacks reads null', () => {
  const setters = ['editor'];
  const row = labelRow({ name: 'quiet', kinds: 'task', setters, removers: [], server: 'x' });
  assert.deepEqual(row, { name: 'quiet', kinds: 'task', setters: ['editor'], removers: [], rule: null });
  assert.ok(Object.isFrozen(row) && Object.isFrozen(row.setters) && Object.isFrozen(row.removers));
  setters.push('guest');
  assert.deepEqual(row.setters, ['editor']);
});

test('the core rows in their order; with nothing added, the current registry holds them alone', () => {
  const { core, current } = createRegistry({ rows: ROWS });
  assert.deepEqual(Object.keys(core), ['triage', 'theme-red', 'shared']);
  assert.ok(Object.isFrozen(core));
  assert.deepEqual(current(), core);
  assert.equal(current(), current(), 'built once');
});

test('added rows follow the core ones and never replace one', () => {
  let added = [
    { name: 'triage', kinds: 'both', setters: ['guest'], removers: ['guest'], rule: null },
    { name: 'pinned', kinds: 'task', setters: ['guest'], removers: [], rule: null },
  ];
  const { core, current } = createRegistry({ rows: ROWS, added: () => added });
  const first = current();
  assert.deepEqual(Object.keys(first), ['triage', 'theme-red', 'shared', 'pinned']);
  assert.equal(first.triage, core.triage, 'an added row never replaces a core one');
  assert.ok(Object.isFrozen(first));
  added = [];
  assert.deepEqual(Object.keys(current()), ['triage', 'theme-red', 'shared']);
});

test("the registry follows what the added rows hold, not the list's identity", () => {
  const added = [{ name: 'pinned', kinds: 'task', setters: ['guest'], removers: [], rule: null }];
  let list = added;
  const { current } = createRegistry({ rows: ROWS, added: () => list });
  const first = current();
  assert.equal(current(), first, 'nothing changed: the same registry');
  list = added.map((row) => ({ ...row, setters: [...row.setters] }));
  assert.equal(current(), first, 'another list holding the same rows: the same registry');
  list.push({ name: 'parked', kinds: 'epic', setters: [], removers: [] });
  assert.deepEqual(Object.keys(current()), ['triage', 'theme-red', 'shared', 'pinned', 'parked'], 'a row pushed onto the list');
  list[0].setters.push('editor');
  assert.deepEqual(current().pinned.setters, ['guest', 'editor'], 'a row changed in place');
  assert.deepEqual(first.pinned.setters, ['guest'], 'a registry already handed out keeps its rows');
});

test('a label fits a kind its row takes; both takes either; no row fits none', () => {
  const { core } = createRegistry({ rows: ROWS });
  assert.ok(labelFitsKind(core, 'triage', 'task'));
  assert.ok(!labelFitsKind(core, 'triage', 'epic'));
  assert.ok(labelFitsKind(core, 'theme-red', 'epic'));
  assert.ok(labelFitsKind(core, 'shared', 'task') && labelFitsKind(core, 'shared', 'epic'));
  assert.ok(!labelFitsKind(core, 'unknown', 'task'));
});

test('a list names an actor by id, creator at creation only, assignee when it is the assignee', () => {
  assert.ok(listAllows(['editor'], 'editor'));
  assert.ok(!listAllows(['editor'], 'guest'));
  assert.ok(listAllows(['creator'], 'guest', { atCreate: true }));
  assert.ok(!listAllows(['creator'], 'guest'));
  assert.ok(listAllows(['assignee'], 'guest', { assignee: 'guest' }));
  assert.ok(!listAllows(['assignee'], 'guest', { assignee: 'editor' }));
  assert.ok(!listAllows([], 'guest', { atCreate: true, assignee: 'guest' }));
});

test('a policy token holds when the caller answers it true; an owner passes every list', () => {
  assert.ok(listAllows(['crew'], 'guest', { tokens: { crew: true } }));
  assert.ok(!listAllows(['crew'], 'guest', { tokens: { crew: false } }));
  assert.ok(!listAllows(['crew'], 'guest'));
  assert.ok(!listAllows(['toString'], 'guest', { tokens: {} }), 'only the caller\'s own tokens');
  assert.ok(listAllows([], 'guest', { owner: true }));
});

test('an unknown label is offered at most three names, by shared prefix then containment', () => {
  const names = ['triage', 'theme-red', 'theme-blue', 'shared', 'share-out'];
  assert.deepEqual(nearestLabels(names, 'theme'), ['theme-blue', 'theme-red']);
  assert.deepEqual(nearestLabels(names, 'TRIAGED'), ['triage']);
  assert.deepEqual(nearestLabels(names, 'shar'), ['share-out', 'shared']);
  assert.deepEqual(nearestLabels(names, 'zzz'), []);
  assert.deepEqual(nearestLabels(['ta', 'tb'], 'tz'), [], 'one shared letter is no match');
  assert.deepEqual(nearestLabels(['tae', 'tad', 'tac', 'tab'], 'ta'), ['tab', 'tac', 'tad']);
});
