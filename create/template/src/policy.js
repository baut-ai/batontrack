// The team's policy: what it adds to the engine's rules. As written, every
// participant lists every tool, and the rules every team gets hold (a viewer
// reads and never writes); participants come from the database. Fields,
// views, labels, rules and tables of the team's own go here;
// node_modules/@batontrack/core/docs/policy.md says how.
import { definePolicy, POLICY_API } from '@batontrack/core';
import { TOOL_NAMES } from '@batontrack/core/mcp';

export const policy = definePolicy({ api: POLICY_API, tools: { setFor: () => [...TOOL_NAMES] } });
