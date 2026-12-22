// The shapes, on made-up rows: a policy's fields on the Issue, the start
// check of those fields, the Row, an archived issue, the cursor.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ISSUE_NAMES, archivedShape, checkFields, decodeCursor, encodeCursor, issueShape, rowShape, stateOf } from './shapes.js';

const ROW = {
  id: 7, kind: 'task', num: 4, key: 't4', legacy_key: 'OLD-3', legacy_updated: '2026-01-01T00:00:00Z', summary: 'Plant', description: 'Beds.', desc_rev: 2,
  status: 'In Review', resolution: null, priority: 'High', epic: 'e1', assignee: 'ben', reviewer: 'cleo', created_by: 'ana', start_at: null,
  flagged_at: '2026-01-02T00:00:00Z', flagged_by: 'ben', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-03T00:00:00Z', resolved_at: null,
  labels_json: '["urgent",null]',
};
const EPIC = { ...ROW, id: 1, kind: 'epic', key: 'e1', legacy_key: null, epic: null, assignee: null, succeeds: 'e0', successor: null, child_count: 3 };
const SIDE = {
  checklist: [{ id: 1, position: 1, text: 'Dig', state: 'done', updated_by: 'ben', updated_at: 'x', legacy_local_id: '9' }],
  comments: [{ id: 3, author: 'cleo', body: '@ben', created_at: 'y', mentions_json: '["ben"]', acks_json: '[]' }],
  links: [{ dir: 'blocks', key: 't5', legacy_key: null, status: 'Selected' }, { dir: 'blocked_by', key: 'OLD-1', legacy_key: null, status: 'Done' }],
  events: [{ id: 2, at: 'z', actor: 'ana', kind: 'create', field: null, item: null, from_value: null, to_value: null }],
};

test('the Issue: every column, the side tables shaped, a flag, labels without nulls', () => {
  const issue = issueShape(ROW, SIDE);
  assert.deepEqual(Object.keys(issue), ['key', 'kind', 'legacy_key', 'legacy_updated', 'summary', 'status', 'resolution', 'priority', 'epic', 'project', 'assignee',
    'created_by', 'reviewer', 'labels', 'flag', 'start_at', 'created_at', 'updated_at', 'resolved_at', 'description', 'desc_rev', 'blocks', 'blocked_by',
    'checklist', 'comments', 'events']);
  assert.deepEqual(issue.labels, ['urgent']);
  assert.deepEqual(issue.flag, { at: '2026-01-02T00:00:00Z', by: 'ben' });
  assert.deepEqual([issue.blocks, issue.blocked_by], [[{ key: 't5', status: 'Selected' }], [{ key: 'OLD-1', status: 'Done' }]]);
  assert.deepEqual(issue.checklist[0], { id: 1, position: 1, text: 'Dig', state: 'done', item_key: null, updated_by: 'ben', updated_at: 'x', legacy_local_id: '9' });
  assert.deepEqual(issue.comments, { total: 1, items: [{ id: 3, author: 'cleo', body: '@ben', created_at: 'y', mentions: ['ben'], acks: [] }] });
  assert.deepEqual(issue.events, [{ id: 2, at: 'z', actor: 'ana', kind: 'create', field: null, item: null, from: null, to: null }]);
});

test('a policy\'s fields come after the events, in its order, before an epic\'s chain; a field with no value adds no key', () => {
  const task = issueShape(ROW, { ...SIDE, fields: { harvest: { week: 3 }, none: null, unset: undefined, zero: 0 } });
  assert.deepEqual(Object.keys(task).slice(-3), ['events', 'harvest', 'zero']);
  assert.deepEqual(task.harvest, { week: 3 });
  const epic = issueShape(EPIC, { fields: { harvest: 'late' } });
  assert.deepEqual(Object.keys(epic).slice(-5), ['events', 'harvest', 'succeeds', 'successor', 'children']);
  assert.deepEqual(issueShape(ROW, SIDE), issueShape(ROW, { ...SIDE, fields: {} }));
});

test('ISSUE_NAMES holds every key the engine writes on an issue it returns', () => {
  const keys = [issueShape(ROW, SIDE), issueShape(EPIC), rowShape(ROW), archivedShape({ key: 'OLD-1' }, [])].flatMap(Object.keys);
  assert.deepEqual(keys.filter((k) => !ISSUE_NAMES.includes(k)), []);
  assert.ok(Object.isFrozen(ISSUE_NAMES));
  for (const read of ['moves', 'last_comment']) assert.ok(ISSUE_NAMES.includes(read), read);
});

const field = (name) => ({ name, statement: () => null, shape: () => null });

test('the start check takes a policy\'s fields as given, frozen; none at all is a list of none', () => {
  const fields = [field('harvest'), field('yield_kg')];
  const held = checkFields(fields);
  assert.deepEqual(held, fields);
  assert.equal(held[0], fields[0]);
  assert.ok(Object.isFrozen(held));
  assert.deepEqual(checkFields(), []);
  assert.deepEqual(checkFields([]), []);
});

test('the start check refuses a field named like the engine\'s keys, twice, not a word, or without its two functions', () => {
  for (const name of ISSUE_NAMES) assert.throws(() => checkFields([field(name)]), TypeError, name);
  assert.throws(() => checkFields([field('harvest'), field('harvest')]), /two fields are named harvest/);
  for (const name of ['', 'Harvest', 'har vest', '1st', null, 7]) assert.throws(() => checkFields([field(name)]), /lower-case word/, String(name));
  assert.throws(() => checkFields([{ name: 'harvest', shape: () => null }]), /no statement/);
  assert.throws(() => checkFields([{ name: 'harvest', statement: () => null }]), /no shape/);
  assert.throws(() => checkFields({ harvest: field('harvest') }), /a list/);
  assert.throws(() => checkFields([null]), TypeError);
});

test('the Row: the counted columns, no waived count read as none', () => {
  const row = rowShape({ ...ROW, blocked_by_open: 1, blocks_open: 0, checklist_done: 2, checklist_total: 3 });
  assert.deepEqual(row.checklist, { done: 2, waived: 0, total: 3 });
  assert.deepEqual([row.blocked_by_open, row.blocks_open, row.labels], [1, 0, ['urgent']]);
});

test('an archived issue: its JSON columns read, a broken one as its default, its comments', () => {
  const a = archivedShape({ key: 'OLD-1', kind: 'task', parent_key: 'OLD-9', labels: '["kept"]', links: 'not json', checklist: '[]', legacy_people: null },
    [{ id: 1, author: 'ana', legacy_author: 'Ana A.', body: 'Drawn.', created_at: 'w' }]);
  assert.deepEqual([a.archived, a.epic, a.labels, a.links, a.legacy_people], [true, 'OLD-9', ['kept'], [], null]);
  assert.deepEqual(a.comments, { total: 1, items: [{ id: 1, author: 'ana', legacy_author: 'Ana A.', body: 'Drawn.', created_at: 'w' }] });
});

test('the rule state of a row, and the cursor: an offset there and back, anything else read as the start', () => {
  assert.deepEqual(stateOf(ROW), {
    id: 7, key: 't4', kind: 'task', num: 4, legacy_key: 'OLD-3', status: 'In Review', priority: 'High', assignee: 'ben', reviewer: 'cleo',
    created_by: 'ana', epic: 'e1', project: null, labels: ['urgent'], flagged: true, desc_rev: 2, description: 'Beds.',
  });
  assert.equal(decodeCursor(encodeCursor(150)), 150);
  for (const bad of [null, '', 'x', btoa('{"o":-1}'), btoa('{"o":1.5}')]) assert.equal(decodeCursor(bad), 0, String(bad));
});
