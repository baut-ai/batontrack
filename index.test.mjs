// The package's main entry, read by its own name as an instance reads it: the
// names it holds, each the same binding as its module's.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as core from '@batontrack/core';
import * as refusal from './domain/refusal.js';
import * as vocab from './domain/vocab.js';
import * as keys from './domain/keys.js';
import * as waiver from './domain/waiver.js';
import * as registry from './domain/registry.js';
import * as toolSets from './domain/tool-sets.js';
import * as shapes from './domain/shapes.js';
import * as mentions from './domain/mentions.js';
import * as policy from './policy.js';
import * as tracker from './tracker.js';
import * as reads from './ops/reads.js';
import * as plans from './ops/plans.js';
import * as general from './rules/general.js';
import * as links from './rules/links.js';
import * as issues from './queries/issues.js';
import * as views from './queries/views.js';
import * as tools from './routes/tools.js';
import * as mcpRoute from './routes/mcp.js';
import * as app from './app.js';
import * as access from './auth/access.js';
import * as worker from './worker.js';
import * as policyKit from '@batontrack/core/policy';
import * as mcp from '@batontrack/core/mcp';
import * as workerEntry from '@batontrack/core/worker';

const NAMES = [
  // The tracker and the policy contract.
  'createTracker', 'POLICY_API', 'definePolicy',
  // The refusal, the vocabulary, keys, the shapes.
  'Refusal', 'argError', 'isRefusal',
  'CHECKLIST_TEXT_MAX', 'COMMENT_MAX', 'DESCRIPTION_MAX', 'KINDS', 'MAX_LIMIT', 'PRIORITIES', 'RESOLUTIONS', 'STATUSES', 'SUMMARY_MAX',
  'above', 'isOpen', 'isoOf', 'priorityRank', 'statusRank',
  'parseKey',
  'archivedRowShape', 'archivedShape', 'decodeCursor', 'encodeCursor', 'eventShape', 'issueShape', 'labelsOf', 'rowShape', 'stateOf',
];

/** What a policy's own rules build on: the `/policy` entry. */
const POLICY_NAMES = [
  'archivedRefusal', 'checkAckIds', 'checkDate', 'checkEnum', 'checkNoWriterArg', 'descriptionText', 'oneLine', 'requiredText', 'stringList',
  'checkLinkSet', 'checkNewTaskLinks', 'checklistTexts', 'successorSummary', 'waiverComment', 'waiverGrounds',
  'createRegistry', 'labelFitsKind', 'labelRow', 'listAllows', 'nearestLabels', 'mentionsIn',
  'VIEWS', 'checklistOf', 'commentsOf', 'existingCommentIds', 'issueByKey', 'issueByLegacyKey', 'openEpicsByPriority',
];

const MCP_NAMES = ['TOOL_DEFS', 'PROTOCOL_VERSION', 'PROTOCOL_VERSIONS', 'handleMcp', 'negotiate', 'toolsFor', 'TOOL_NAMES', 'allowedTools', 'unknownToolText'];
const WORKER_NAMES = ['createWorker', 'emailSender', 'entrypoint', 'ownerMethods', 'rpcAnswer', 'pathsOf', 'LoginError', 'actorFromAccess'];

const own = {
  ...refusal, ...vocab, ...keys, ...waiver, ...registry, ...toolSets, ...shapes, ...mentions, ...issues, ...views,
  ...policy, ...tracker, ...reads, ...plans, ...general, ...links, ...tools, ...mcpRoute, ...app, ...access, ...worker,
};

test('the main entry holds these names and no other', () => {
  assert.deepEqual(Object.keys(core).sort(), [...NAMES].sort());
});

test("/policy, /mcp and /worker hold their names and no other, none of them also the main entry's", () => {
  assert.deepEqual(Object.keys(policyKit).sort(), [...POLICY_NAMES].sort());
  assert.deepEqual(Object.keys(mcp).sort(), [...MCP_NAMES].sort());
  assert.deepEqual(Object.keys(workerEntry).sort(), [...WORKER_NAMES].sort());
  for (const name of [...POLICY_NAMES, ...MCP_NAMES, ...WORKER_NAMES]) assert.equal(core[name], undefined, name);
  for (const [entry, names] of [[policyKit, POLICY_NAMES], [mcp, MCP_NAMES], [workerEntry, WORKER_NAMES]]) {
    for (const name of names) assert.equal(entry[name], own[name], name);
  }
});

test("each name is its module's own binding, so a refusal is one class however it is imported", () => {
  for (const name of NAMES) assert.equal(core[name], own[name], name);
  // The engine's own helpers stay off the entry: the policy's builder and the tracker take them inside the package.
  for (const name of ['checkLegacyKeys', 'checkFields', 'isPolicy', 'serverOf', 'keyOf', 'sequenceOf', 'waiverLine', 'unknownKey']) assert.equal(core[name], undefined, name);
  // So do the base rules and the pipeline: the tracker runs them, no caller does.
  for (const name of ['BASE', 'STEPS', 'OPERATIONS', 'REPLACEABLE', 'runWrite', 'writeBatch', 'eventIdsOf']) assert.equal(core[name], undefined, name);
  // So do the reads and the write statements the operations make, and the names a shape reserves.
  for (const name of ['ISSUE_SELECT', 'ROW_SELECT', 'hasTransitioned', 'ISSUE_NAMES', 'readView', 'linkEdges', 'insertIssue', 'touchIssue', 'updateIssue']) {
    assert.equal(core[name], undefined, name);
  }
  // And the front door's parts: the routes, the dispatch, the handlers the Worker builds.
  for (const name of ['DISPATCH', 'definitionsOf', 'handleFetch', 'handleApi', 'handleAuthorize', 'grantHandler', 'authorizeHandler', 'consentPage']) {
    for (const entry of [core, policyKit, mcp, workerEntry]) assert.equal(entry[name], undefined, name);
  }
  assert.ok(core.isRefusal(new refusal.Refusal('Q1', 'quiet-hours', 'x')));
});

test('the package names its manifest and migrations as entries of their own', async () => {
  const { default: manifest } = await import('@batontrack/core/package.json', { with: { type: 'json' } });
  assert.equal(manifest.exports['.'], './index.js');
  assert.deepEqual(Object.keys(manifest.exports), ['.', './policy', './worker', './accounts', './mcp', './migrations', './migrations/*.sql', './testing', './ui', './package.json']);
  assert.ok(import.meta.resolve('@batontrack/core/migrations/0001-baseline.sql').endsWith('/migrations/0001-baseline.sql'));
});
