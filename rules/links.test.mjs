// The link invariant V4: N1, a link joins two tasks; N2, it closes no cycle.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Refusal } from '../domain/refusal.js';
import { checkLinkEnds, checkLinkSet, checkNewTaskLinks, findCycle } from './links.js';

const t = (key, kind = 'task') => ({ key, kind });
const refuses = (fn, rule, re) => assert.throws(fn, (e) => e instanceof Refusal && e.rule === rule && re.test(e.text));

test('findCycle names a shortest path along the links, or null', () => {
  const edges = [['t1', 't2'], ['t2', 't3'], ['t1', 't3'], ['t3', 't4']];
  assert.deepEqual(findCycle(edges, 't1', 't4'), ['t1', 't3', 't4']);
  assert.equal(findCycle(edges, 't4', 't1'), null);
  assert.deepEqual(findCycle([], 't5', 't5'), ['t5']);
});

test('N1 refuses an epic at either end, by its key', () => {
  refuses(() => checkLinkEnds([t('t1'), t('e2', 'epic')]), 'N1', /^A link joins two tasks; e2 is an epic\.$/);
  assert.doesNotThrow(() => checkLinkEnds([t('t1'), t('t2')]));
});

test('N2 on link_set: no task blocks itself, and no link closes a ring', () => {
  refuses(() => checkLinkSet(t('t1'), t('t1'), []), 'N2', /^t1 cannot block itself\.$/);
  refuses(() => checkLinkSet(t('t3'), t('t1'), [['t1', 't2'], ['t2', 't3']]), 'N2', /^t3 blocks t1 would close a cycle: t3 -> t1 -> t2 -> t3\.$/);
  assert.doesNotThrow(() => checkLinkSet(t('t1'), t('t3'), [['t1', 't2'], ['t2', 't3']]));
});

test('N1 then N2 on a new task\'s links: it blocks some and is blocked by others', () => {
  refuses(() => checkNewTaskLinks([t('t1')], [t('t1')], []), 'N2', /blocks t1 and is blocked by t1, which would close a cycle: new -> t1 -> new\./);
  refuses(() => checkNewTaskLinks([t('t1')], [t('t3')], [['t1', 't2'], ['t2', 't3']]), 'N2', /new -> t1 -> t2 -> t3 -> new/);
  refuses(() => checkNewTaskLinks([t('e1', 'epic')], [t('t1')], [['e1', 't1']]), 'N1', /e1 is an epic/);
  assert.doesNotThrow(() => checkNewTaskLinks([t('t3')], [t('t1')], [['t1', 't2'], ['t2', 't3']]));
});
