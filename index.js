// The package's main entry: the tracker and the policy
// contract, the refusal, the vocabulary, keys and the shapes. What a policy's
// rules build on is the `/policy` entry, the Worker `/worker`, MCP `/mcp`.

export { createTracker } from './tracker.js';
export { POLICY_API, definePolicy } from './policy.js';
export { MAX_LIMIT } from './ops/reads.js';
export { Refusal, argError, isRefusal } from './domain/refusal.js';
export {
  CHECKLIST_TEXT_MAX,
  COMMENT_MAX,
  DESCRIPTION_MAX,
  KINDS,
  PRIORITIES,
  RESOLUTIONS,
  STATUSES,
  SUMMARY_MAX,
  above,
  isOpen,
  isoOf,
  priorityRank,
  statusRank,
} from './domain/vocab.js';
export { parseKey } from './domain/keys.js';
export {
  archivedRowShape, archivedShape, decodeCursor, encodeCursor, eventShape, issueShape, labelsOf, rowShape, stateOf,
} from './domain/shapes.js';
