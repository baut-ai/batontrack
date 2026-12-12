// The rules every write shares: R0, R3, A0 (V3), the unknown key, the text
// arguments and K4.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Refusal } from '../domain/refusal.js';
import { DESCRIPTION_MAX } from '../domain/vocab.js';
import {
  archivedRefusal, checkAckIds, checkDate, checkEnum, checkNoWriterArg, descriptionText, oneLine, requiredText, stringList, unknownKey,
} from './general.js';

const refuses = (fn, rule, re) => assert.throws(fn, (e) => {
  assert.ok(e instanceof Refusal, String(e));
  assert.equal(e.rule, rule, e.text);
  if (re) assert.match(e.text, re);
  return true;
});

test('R0: an argument naming the writer is refused, whichever of the three', () => {
  for (const name of ['actor', 'author', 'by']) refuses(() => checkNoWriterArg({ [name]: 'bob' }), 'R0', new RegExp(`argument ${name} is not accepted`));
  assert.doesNotThrow(() => checkNoWriterArg({ key: 't1' }));
  assert.doesNotThrow(() => checkNoWriterArg(undefined));
});

test('R3: a value outside its closed list, naming the list', () => {
  refuses(() => checkEnum('status', 'Backlog', ['Selected', 'Done']), 'R3', /status "Backlog" is not one of: Selected, Done\./);
  assert.doesNotThrow(() => checkEnum('status', 'Done', ['Selected', 'Done']));
});

test('A0 for an archived key and the answer for a key that names nothing', () => {
  assert.deepEqual(archivedRefusal('OLD-12').toJSON(), { error: { rule: 'A0', name: 'archived-read-only', text: 'OLD-12 is archived and read-only.' } });
  assert.deepEqual(unknownKey('t9').toJSON(), { error: { rule: 'ARG', name: 'unknown-key', text: 'No issue t9.' } });
});

test('the text arguments: required, one line, a date, a list of strings, a description', () => {
  assert.equal(requiredText({ summary: '  Ship it ' }, 'summary'), 'Ship it');
  refuses(() => requiredText({ summary: ' ' }, 'summary'), 'ARG', /^summary is required\.$/);
  refuses(() => oneLine('summary', 'a\nb', 10), 'ARG', /one line/);
  refuses(() => oneLine('summary', 'abcdef', 3), 'ARG', /at most 3 characters; this one is 6/);
  assert.equal(checkDate('start_at', ''), null);
  assert.equal(checkDate('start_at', '2026-02-28'), '2026-02-28');
  refuses(() => checkDate('start_at', '2026-02-30x'), 'ARG', /a date, YYYY-MM-DD/);
  assert.deepEqual(stringList({ labels: [' a', 'a', 'b'] }, 'labels'), ['a', 'b']);
  assert.deepEqual(stringList({}, 'labels'), []);
  refuses(() => stringList({ labels: [1] }, 'labels'), 'ARG', /a list of strings/);
  assert.equal(descriptionText(undefined), '');
  refuses(() => descriptionText(5), 'ARG', /Markdown text/);
  refuses(() => descriptionText('x'.repeat(DESCRIPTION_MAX + 1)), 'ARG', /at most/);
});

test('K4: every acked comment exists; the ids come back once each', () => {
  assert.deepEqual(checkAckIds([5, '5', 6], new Set([5, 6])), [5, 6]);
  refuses(() => checkAckIds([5, 7], new Set([5])), 'K4', /^Comment 7 does not exist\.$/);
  for (const ids of [[], 'x', [0], ['a']]) refuses(() => checkAckIds(ids, new Set()), 'ARG', /a list of comment ids/);
});
