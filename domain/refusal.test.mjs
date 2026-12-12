// The refusal shape: the same rule, name and text on every surface.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Refusal, argError, isRefusal } from './refusal.js';

test('a refusal carries its rule, name and text, as JSON and as an MCP error text', () => {
  const r = new Refusal('Q1', 'quiet-hours', 'No writes between midnight and six.');
  assert.ok(r instanceof Error);
  assert.equal(r.name, 'Refusal');
  assert.equal(r.message, 'No writes between midnight and six.');
  assert.deepEqual([r.rule, r.ruleName, r.text], ['Q1', 'quiet-hours', 'No writes between midnight and six.']);
  assert.deepEqual(JSON.parse(JSON.stringify(r)), { error: { rule: 'Q1', name: 'quiet-hours', text: 'No writes between midnight and six.' } });
  assert.equal(r.mcpText, 'Refused by Q1 (quiet-hours): No writes between midnight and six.');
});

test('argError is a refusal under rule ARG, name argument', () => {
  const r = argError('key is required.');
  assert.ok(isRefusal(r));
  assert.deepEqual(r.toJSON(), { error: { rule: 'ARG', name: 'argument', text: 'key is required.' } });
});

test('isRefusal tells a refusal from any other error', () => {
  assert.ok(isRefusal(new Refusal('Q1', 'quiet-hours', 'x')));
  assert.ok(!isRefusal(new Error('x')));
  assert.ok(!isRefusal({ rule: 'Q1', ruleName: 'quiet-hours', text: 'x' }));
  assert.ok(!isRefusal(null));
});
