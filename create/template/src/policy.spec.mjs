// The policy the Worker starts with is one the engine accepts, and it gives
// every participant every tool.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TOOL_NAMES, toolsFor } from '@batontrack/core/mcp';
import { policy } from './policy.js';

test('the policy is accepted and lists every tool', () => {
  assert.deepEqual(toolsFor(policy, 'ana').map((t) => t.name), [...TOOL_NAMES]);
});
