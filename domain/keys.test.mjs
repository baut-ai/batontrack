// Issue keys: live keys alone by default, a policy's legacy form when given.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkLegacyKeys, keyOf, parseKey, sequenceOf } from './keys.js';

// A made-up legacy form: keys a team brought over from an older tracker.
const OLD = Object.freeze({ pattern: /^old-([1-9]\d*)$/i, canonical: (m) => `OLD-${m[1]}` });

test('a live key parses without regard to case or surrounding space, and is stored lower-case', () => {
  assert.deepEqual(parseKey('t12'), { form: 'live', kind: 'task', num: 12, key: 't12' });
  assert.deepEqual(parseKey(' E3 '), { form: 'live', kind: 'epic', num: 3, key: 'e3' });
  assert.deepEqual(parseKey('T1', OLD), { form: 'live', kind: 'task', num: 1, key: 't1' });
});

test('anything else is no key: zero, a leading zero, another letter, a suffix, nothing', () => {
  for (const input of ['t0', 't01', 'x1', 't1a', 'tt1', '', '   ', null, undefined, 12]) assert.equal(parseKey(input), null, String(input));
});

test('without a legacy form, a legacy-looking key is no key', () => {
  assert.equal(parseKey('OLD-7'), null);
  assert.equal(parseKey('OLD-7', null), null);
});

test('a legacy form parses to its canonical key, without regard to case', () => {
  assert.deepEqual(parseKey('old-7', OLD), { form: 'legacy', key: 'OLD-7' });
  assert.deepEqual(parseKey(' Old-42 ', OLD), { form: 'legacy', key: 'OLD-42' });
  assert.equal(parseKey('OLD-0', OLD), null);
  assert.equal(parseKey('OLD-', OLD), null);
});

test('a live key wins over a legacy form that would match it too', () => {
  const any = { pattern: /^(.+)$/, canonical: (m) => `ANY:${m[1]}` };
  assert.equal(parseKey('e9', any).form, 'live');
  assert.deepEqual(parseKey('whatever', any), { form: 'legacy', key: 'ANY:whatever' });
});

test('a pattern with the g or y flag is refused before it parses anything, since it would parse a key once and then not', () => {
  for (const flags of ['g', 'gi', 'y', 'iy']) {
    const stateful = { pattern: new RegExp(OLD.pattern.source, flags), canonical: OLD.canonical };
    assert.throws(() => parseKey('OLD-7', stateful), /g flag|y flag/, flags);
    assert.throws(() => parseKey('t1', stateful), /g flag|y flag/, `${flags}: a live key too`);
    assert.throws(() => checkLegacyKeys(stateful), TypeError, flags);
  }
  // What the refusal prevents: the same exec answers once, then misses.
  const g = new RegExp(OLD.pattern.source, 'gi');
  assert.ok(g.exec('OLD-7'));
  assert.equal(g.exec('OLD-7'), null);
});

test('a legacy form that is not a pattern and a canonical function is refused', () => {
  assert.throws(() => parseKey('OLD-7', { pattern: '^old-(\\d+)$', canonical: OLD.canonical }), /RegExp/);
  assert.throws(() => parseKey('OLD-7', { pattern: OLD.pattern }), /canonical/);
  assert.throws(() => parseKey('OLD-7', {}), /RegExp/);
  assert.doesNotThrow(() => checkLegacyKeys(OLD));
});

test('the same legacy key parses the same on every call', () => {
  const answers = Array.from({ length: 3 }, () => parseKey('old-7', OLD));
  assert.deepEqual(answers, Array(3).fill({ form: 'legacy', key: 'OLD-7' }));
});

test('keyOf and sequenceOf name the prefix of each kind', () => {
  assert.equal(keyOf('task', 5), 't5');
  assert.equal(keyOf('epic', 5), 'e5');
  assert.equal(sequenceOf('task'), 't');
  assert.equal(sequenceOf('epic'), 'e');
  const k = parseKey(keyOf('epic', 31));
  assert.deepEqual([k.kind, k.num], ['epic', 31]);
});
