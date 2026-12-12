// Mentions, over names a policy gives: made-up participants.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mentionsIn } from './mentions.js';

const NAMES = ['ana', 'ben', 'cleo'];

test('each name mentioned once, in order of first mention, without regard to case', () => {
  assert.deepEqual(mentionsIn('@Cleo and @ana, then @cleo again', NAMES), ['cleo', 'ana']);
  assert.deepEqual(mentionsIn('@BEN', NAMES), ['ben']);
});

test('only the names the policy gives: another word after @ is no mention', () => {
  assert.deepEqual(mentionsIn('@dana and @ben', NAMES), ['ben']);
  assert.deepEqual(mentionsIn('@ben', []), []);
  assert.deepEqual(mentionsIn('@ben', new Set(['ben'])), ['ben']);
});

test('at a word boundary: not inside an address or a word, not after a dot or another @', () => {
  assert.deepEqual(mentionsIn('mail ana@ben.org, x.@ben, @@ben, @bent', NAMES), []);
  assert.deepEqual(mentionsIn('(@ana) @ben: @cleo.', NAMES), ['ana', 'ben', 'cleo']);
});

test('outside code: a span or a fenced block mentions no one', () => {
  assert.deepEqual(mentionsIn('`@ana` and ``@ben``', NAMES), []);
  assert.deepEqual(mentionsIn('```\n@ana\n```\n@ben\n~~~js\n@cleo\n~~~', NAMES), ['ben']);
  assert.deepEqual(mentionsIn('```\n@ana never closed', NAMES), []);
});
