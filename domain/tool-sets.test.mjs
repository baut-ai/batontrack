// The tool allow-list: the frozen catalog, and the set a policy answers per
// actor, handed out as a copy, on made-up actors and tool names.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOL_NAMES, allowedTools, unknownToolText } from './tool-sets.js';

test('the catalog: twenty-six tools, each once, whoami first, frozen', () => {
  assert.equal(TOOL_NAMES.length, 26);
  assert.equal(new Set(TOOL_NAMES).size, 26);
  assert.equal(TOOL_NAMES[0], 'whoami');
  assert.ok(Object.isFrozen(TOOL_NAMES));
  assert.throws(() => TOOL_NAMES.push('note_add'), TypeError);
  assert.equal(TOOL_NAMES.length, 26);
});

test('an actor holds the set the policy answers, in its order; one it answers nothing for holds none', () => {
  const sets = { keeper: ['note_add', 'ping'], visitor: [] };
  const setFor = (actor) => (Object.hasOwn(sets, actor) ? sets[actor] : null);
  assert.deepEqual(allowedTools(setFor, 'keeper'), ['note_add', 'ping']);
  assert.deepEqual(allowedTools(setFor, 'visitor'), []);
  for (const answer of [null, undefined, 'ping', { ping: true }]) assert.deepEqual(allowedTools(() => answer, 'stranger'), [], String(answer));
});

test('the set comes out as a copy: changing it changes neither the policy\'s set nor the next answer', () => {
  const sets = { keeper: ['ping'] };
  const setFor = (actor) => sets[actor] ?? null;
  const held = allowedTools(setFor, 'keeper');
  assert.notEqual(held, sets.keeper);
  held.push('note_add');
  assert.deepEqual(sets.keeper, ['ping']);
  assert.deepEqual(allowedTools(setFor, 'keeper'), ['ping']);
  const frozen = Object.freeze(['ping']);
  allowedTools(() => frozen, 'keeper').push('note_add');
  assert.deepEqual(frozen, ['ping']);
});

test('a call outside the set names the tool and the actor', () => {
  assert.equal(unknownToolText('note_add', 'visitor'), 'Unknown tool note_add for actor visitor.');
});
