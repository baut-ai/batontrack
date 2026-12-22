#!/usr/bin/env node
// The package's contract, contract.json: what a policy, a host or a client
// relies on, so a release can tell a gain (minor) from a loss or a narrowing
// (major) by comparing two of them (release-class.mjs). Generated, never
// edited: `npm run contract` writes it, `npm run contract -- --check` fails
// when the file differs from what the code makes.
//
// It holds: the MCP tools and their input schemas; the views; the read and
// write answers' fields, from a sample board; the tracker's methods and the
// owner methods; the `exports` map and each entry's names; POLICY_API and the
// parts a policy may state; the base rule ids; the migration files.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createTracker, definePolicy } from '../index.js';
import { MIGRATIONS } from '../migrations.js';
import { POLICY_API, POLICY_PARTS } from '../policy.js';
import { VIEWS } from '../queries/views.js';
import { addLabel } from '../queries/writes.js';
import { TOOL_DEFS } from '../routes/tools.js';
import { BASE, STEPS } from '../rules/base.js';
import { FakeD1 } from '../testing.js';
import { ownerMethods } from '../worker.js';

const ROOT = new URL('../', import.meta.url);
const FILE = new URL('contract.json', ROOT);
const NOW = '2026-01-05T09:00:00Z';

/** A value's fields, as a sorted tree: an object its keys, a list its items' merged fields, anything else true. */
export function fieldsOf(value) {
  if (Array.isArray(value)) {
    const merged = value.map(fieldsOf).filter((f) => f && typeof f === 'object');
    return merged.length ? { '[]': merge(merged) } : { '[]': true };
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((k) => [k, fieldsOf(value[k])]));
  }
  return true;
}

function merge(trees) {
  const out = {};
  for (const tree of trees) {
    for (const [k, v] of Object.entries(tree)) {
      out[k] = out[k] && typeof out[k] === 'object' && v && typeof v === 'object' ? merge([out[k], v]) : out[k] && typeof out[k] === 'object' ? out[k] : v;
    }
  }
  return Object.fromEntries(Object.keys(out).sort().map((k) => [k, out[k]]));
}

const sorted = (list) => [...list].sort();

/** The read and write answers of a sample board: one epic, two tasks, a link, a comment, the roadmap label; an organization and its project. */
async function shapes() {
  const people = { ana: { type: 'human', level: 'owner' }, ben: { type: 'agent', level: 'member' }, cleo: { type: 'human', level: 'member' } };
  const db = new FakeD1();
  const t = createTracker({ db, now: () => NOW, policy: definePolicy({ api: POLICY_API, actors: (id) => people[id] ?? null }) });
  const out = {};
  out.epicCreate = await t.epicCreate('ana', { summary: 'An epic', priority: 'High', checklist: ['One'] });
  out.create = await t.create('ana', { epic: 'e1', summary: 'A task', priority: 'Medium', assignee: 'ben', reviewer: 'cleo', checklist: ['Step'] });
  await db.batch([addLabel(db, 't1', 'roadmap', 'ana', NOW)]);
  await t.create('ana', { epic: 'e1', summary: 'Another', priority: 'Low', assignee: 'cleo', reviewer: 'ben', blocked_by: ['t1'] });
  out.commentAdd = await t.commentAdd('ben', { key: 't1', body: 'Started, @cleo.' });
  out.transition = await t.transition('ben', { key: 't1', to: 'In Progress' });
  out.get = [await t.get('ana', { key: 't1' }), await t.get('ana', { key: 't2' })];
  out.getEpic = await t.get('ana', { key: 'e1' });
  out.query = await t.query('ana', { view: 'board' });
  out.roadmap = await t.roadmap('ana');
  out.orgCreate = await t.orgCreate('ana', { id: 'garden', name: 'Garden' });
  out.projectCreate = await t.projectCreate('ana', { org: 'garden', id: 'beds', name: 'Beds' });
  out.projects = await t.projects('ana');
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, fieldsOf(v)]));
}

/** Each entry of the exports map with the names it exports. */
async function entries() {
  const pkg = JSON.parse(readFileSync(new URL('package.json', ROOT), 'utf8'));
  const out = {};
  for (const [entry, target] of Object.entries(pkg.exports)) {
    out[entry] = target.endsWith('.js') ? sorted(Object.keys(await import(new URL(target, ROOT)))) : target;
  }
  return out;
}

/** The contract as the code makes it. */
export async function contract() {
  const tracker = createTracker({ db: new FakeD1(), policy: definePolicy({ api: POLICY_API, actors: () => null }) });
  return {
    tools: Object.fromEntries(TOOL_DEFS.map((d) => [d.name, d.inputSchema])),
    views: sorted(Object.keys(VIEWS)),
    shapes: await shapes(),
    methods: { tracker: sorted(Object.keys(tracker)), owner: sorted(Object.keys(ownerMethods('ana')(tracker))) },
    exports: await entries(),
    policy: { api: POLICY_API, parts: Object.fromEntries(Object.entries(POLICY_PARTS).map(([k, v]) => [k, sorted(v)])) },
    rules: { base: sorted(Object.keys(BASE)), steps: [...STEPS] },
    migrations: [...MIGRATIONS],
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = JSON.stringify(await contract(), null, 2) + '\n';
  if (process.argv.includes('--check')) {
    const kept = readFileSync(FILE, 'utf8');
    if (kept !== text) {
      console.error('contract.json differs from what the code makes: run npm run contract and commit it.');
      process.exitCode = 1;
    } else console.log('contract.json is current.');
  } else {
    writeFileSync(FILE, text);
    console.log('contract.json written.');
  }
}
