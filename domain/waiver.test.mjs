// The waiver line: composed and read back by one module.
import test from 'node:test';
import assert from 'node:assert/strict';
import { waiverComment, waiverGrounds, waiverLine } from './waiver.js';

test('a waiver line names the row by position and id, then its ground', () => {
  assert.equal(waiverLine(2, 41, 'covered by the release checklist'), 'Waived DoD item 2 (#41): covered by the release checklist');
});

test('the grounds of a body: one per waiver line, by row id, other lines left out', () => {
  const body = [
    'Two items do not apply here.',
    waiverLine(1, 7, 'no screen to test'),
    'Waived DoD item x (#8): not a number',
    waiverLine(3, 9, 'the old form is gone: nothing to migrate'),
  ].join('\n');
  assert.deepEqual([...waiverGrounds(body)], [[7, 'no screen to test'], [9, 'the old form is gone: nothing to migrate']]);
});

test('a waiver comment is a line a row, the ground on one line, and reads back', () => {
  const body = waiverComment([{ id: 7, position: 1 }, { id: 9, position: 3 }], '  no screen\n to  test ');
  assert.equal(body, 'Waived DoD item 1 (#7): no screen to test\nWaived DoD item 3 (#9): no screen to test');
  assert.deepEqual([...waiverGrounds(body)], [[7, 'no screen to test'], [9, 'no screen to test']]);
});

test('a later line for the same row wins, and a body with none gives an empty map', () => {
  const body = `${waiverLine(1, 7, 'first')}\n${waiverLine(1, 7, 'second')}`;
  assert.deepEqual([...waiverGrounds(body)], [[7, 'second']]);
  assert.equal(waiverGrounds('').size, 0);
  assert.equal(waiverGrounds(undefined).size, 0);
});
