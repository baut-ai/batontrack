// The closed vocabulary: its lists, its orders and the time format.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHECKLIST_TEXT_MAX, COMMENT_MAX, DESCRIPTION_MAX, KINDS, PRIORITIES, RESOLUTIONS, STATUSES, SUMMARY_MAX,
  above, isOpen, isoOf, priorityRank, statusRank,
} from './vocab.js';

test('two kinds, five statuses in board order, five priorities highest first, two resolutions', () => {
  assert.deepEqual(KINDS, ['epic', 'task']);
  assert.deepEqual(STATUSES, ['Selected', 'In Progress', 'In Review', 'QA', 'Done']);
  assert.deepEqual(PRIORITIES, ['Highest', 'High', 'Medium', 'Low', 'Lowest']);
  assert.deepEqual(RESOLUTIONS, ['done', 'cancelled']);
});

test('a rank is the index in its list, and above compares priorities by it', () => {
  assert.equal(priorityRank('Highest'), 0);
  assert.equal(priorityRank('Lowest'), 4);
  assert.equal(priorityRank('Urgent'), -1);
  assert.equal(statusRank('Selected'), 0);
  assert.equal(statusRank('Done'), 4);
  assert.ok(above('High', 'Medium'));
  assert.ok(!above('Medium', 'Medium'));
  assert.ok(!above('Low', 'Medium'));
});

test('every status but Done is open', () => {
  assert.deepEqual(STATUSES.filter(isOpen), ['Selected', 'In Progress', 'In Review', 'QA']);
});

test('the bounds of a text', () => {
  assert.deepEqual([COMMENT_MAX, SUMMARY_MAX, DESCRIPTION_MAX, CHECKLIST_TEXT_MAX], [16000, 255, 32000, 2000]);
});

test('isoOf is UTC to the second with Z, so strings order as times do', () => {
  assert.equal(isoOf(Date.UTC(2026, 0, 2, 3, 4, 5, 678)), '2026-01-02T03:04:05Z');
  const a = isoOf(Date.UTC(2026, 8, 9, 23, 59, 59));
  const b = isoOf(Date.UTC(2026, 8, 10, 0, 0, 0));
  assert.ok(a < b);
});
