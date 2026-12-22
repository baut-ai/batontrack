// Organizations and projects on FakeD1: who creates them, what an epic's
// project binds (P1 to P3), and the reads a project narrows. The
// participants are made up: ana an owner, ben and cleo members, vic a viewer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTracker, definePolicy } from '../index.js';
import { FakeD1 } from '../testing.js';

const NOW = '2026-02-01T10:00:00Z';
const PEOPLE = { ana: ['human', 'owner'], ben: ['agent', 'member'], cleo: ['human', 'member'], vic: ['human', 'viewer'] };
const actors = (id) => (PEOPLE[id] ? { type: PEOPLE[id][0], level: PEOPLE[id][1] } : null);

/** A tracker with the organization `garden`, its projects `beds` and `fence`, and three epics: one in each, the third in none. */
async function board() {
  const db = new FakeD1();
  const t = createTracker({ db, now: () => NOW, policy: definePolicy({ api: '1.0', actors }) });
  await t.orgCreate('ana', { id: 'garden', name: 'Garden' });
  await t.projectCreate('ana', { org: 'garden', id: 'beds', name: 'Beds' });
  await t.projectCreate('ana', { org: 'garden', id: 'fence', name: 'Fence', status: 'draft' });
  for (const project of ['beds', 'fence', undefined]) await t.epicCreate('ana', { summary: `Epic ${project}`, priority: 'High', ...(project ? { project } : {}) });
  const task = async (epic, more = {}) => (await t.create('ben', { epic, summary: `Of ${epic}`, priority: 'Low', assignee: 'ben', reviewer: 'cleo', ...more })).key;
  return { db, t, task };
}

const refused = (p, rule, text) => assert.rejects(p, (e) => {
  assert.equal(e.rule, rule, e.message);
  assert.match(e.text ?? e.message, text);
  return true;
});

test('P1: an owner alone creates and changes them, and each change is a row of project_events', async () => {
  const { db, t } = await board();
  await refused(t.orgCreate('ben', { id: 'x', name: 'X' }), 'P1', /ben may not change/);
  await refused(t.projectUpdate('cleo', { id: 'beds', name: 'X' }), 'P1', /cleo may not change/);
  await refused(t.projectCreate('vic', { org: 'garden', id: 'x', name: 'X' }), 'V5', /reads only/);
  assert.deepEqual(await t.projectUpdate('ana', { id: 'fence', name: 'Fences', status: 'active' }), { ok: true, project: 'fence' });
  assert.deepEqual(await t.orgUpdate('ana', { id: 'garden', name: 'Garden' }), { ok: true, org: 'garden', unchanged: true });
  assert.deepEqual(await t.orgUpdate('ana', { id: 'garden', name: 'Yard', dry_run: true }), { ok: true, dry_run: true, org: 'garden' });
  assert.deepEqual(db.rows('SELECT kind, org, project, from_value AS a, to_value AS b FROM project_events ORDER BY id'), [
    { kind: 'create', org: 'garden', project: null, a: null, b: 'Garden' },
    { kind: 'create', org: 'garden', project: 'beds', a: null, b: 'active' },
    { kind: 'create', org: 'garden', project: 'fence', a: null, b: 'draft' },
    { kind: 'name', org: 'garden', project: 'fence', a: 'Fence', b: 'Fences' },
    { kind: 'status', org: 'garden', project: 'fence', a: 'draft', b: 'active' },
  ]);
});

test('the arguments: an id is short and new, an organization exists, a status is one of four', async () => {
  const { t } = await board();
  await refused(t.orgCreate('ana', { id: '9lives', name: 'X' }), 'ARG', /id is a letter/);
  await refused(t.orgCreate('ana', { id: 'garden', name: 'X' }), 'ARG', /The organization garden exists/);
  await refused(t.projectCreate('ana', { org: 'nope', id: 'x', name: 'X' }), 'ARG', /No organization nope/);
  await refused(t.projectCreate('ana', { org: 'garden', id: 'beds', name: 'X' }), 'ARG', /The project beds exists/);
  await refused(t.projectUpdate('ana', { id: 'beds', status: 'open' }), 'R3', /status "open"/);
  await refused(t.projectUpdate('ana', { name: 'X' }), 'ARG', /id is required/);
  await refused(t.epicCreate('ana', { summary: 'X', priority: 'High', project: 'nope' }), 'ARG', /No project nope/);
});

test('a task has its epic\'s project on every read, and the event says when an epic took it', async () => {
  const { t, task } = await board();
  const key = await task('e1');
  assert.equal((await t.get('ana', { key })).project, 'beds');
  assert.equal((await t.query('ana', { view: 'my_queue', role: 'ben' })).items[0].project, 'beds');
  assert.deepEqual((await t.get('ana', { key: 'e1' })).events.map((e) => [e.kind, e.field, e.to]), [['create', null, 'Selected'], ['epic', 'project', 'beds']]);
  assert.equal((await t.get('ana', { key: await task('e3') })).project, null);
});

test('P2: an epic takes a project once; its tasks and links stay in it', async () => {
  const { t, task } = await board();
  const [bed, post, loose] = [await task('e1'), await task('e2'), await task('e3')];
  await refused(t.epicUpdate('ana', { key: 'e1', project: 'fence' }), 'P2', /e1 is in the project beds/);
  await refused(t.update('ben', { key: bed, epic: 'e2' }), 'P2', /stays in its project beds; e2 is in fence/);
  await refused(t.update('ben', { key: bed, epic: 'e3' }), 'P2', /e3 is in none/);
  await refused(t.linkSet('ben', { blocker: bed, blocked: post }), 'P2', /t1 is in beds, t2 in fence/);
  await refused(task('e1', { blocked_by: [post] }), 'P2', /the new task is in beds, t2 in fence/);
  // An issue without a project is bound by none of it, until its epic takes one.
  await t.linkSet('ben', { blocker: loose, blocked: post });
  await refused(t.update('ben', { key: loose, epic: 'e1' }), 'P2', /t3 blocks t2, which would then join beds and fence/);
  await refused(t.epicUpdate('ben', { key: 'e3', project: 'beds' }), 'P2', /remove the link first/);
  await t.epicUpdate('ben', { key: 'e3', project: 'fence' });
  assert.equal((await t.get('ana', { key: loose })).project, 'fence');
  assert.equal((await t.epicUpdate('ben', { key: 'e3', project: 'fence' })).unchanged, true);
});

test('P2: a rollover keeps the project, and a chain without one is not split', async () => {
  const { t } = await board();
  const { key } = await t.epicRollover('ana', { key: 'e1' });
  assert.equal((await t.get('ana', { key })).project, 'beds');
  const next = (await t.epicRollover('ana', { key: 'e3' })).key;
  await t.epicUpdate('ana', { key: next, project: 'beds' });
  await refused(t.epicUpdate('ana', { key: 'e3', project: 'fence' }), 'P2', new RegExp(`${next} of the same rollover chain is in beds`));
  await t.epicUpdate('ana', { key: 'e3', project: 'beds' });
});

test('P3: a project closes once its epics are Done, and then takes no open epic', async () => {
  const { t } = await board();
  await refused(t.projectUpdate('ana', { id: 'beds', status: 'closed' }), 'P3', /beds has open epics \(e1\)/);
  await t.transition('ana', { key: 'e1', to: 'Done', resolution: 'done' });
  await t.projectUpdate('ana', { id: 'beds', status: 'closed' });
  await refused(t.epicCreate('ana', { summary: 'X', priority: 'High', project: 'beds' }), 'P3', /takes no open epic/);
  await refused(t.epicUpdate('ana', { key: 'e3', project: 'beds' }), 'P3', /takes no open epic/);
  await refused(t.transition('ana', { key: 'e1', to: 'Selected' }), 'P3', /takes no open epic/);
});

test('a project narrows a view, a search and the roadmap; inbox and events take none', async () => {
  const { db, t, task } = await board();
  const [bed, post] = [await task('e1'), await task('e2')];
  db.rows("INSERT INTO issue_labels (issue_id, label, set_by, set_at) SELECT id, 'roadmap', 'ana', '' FROM issues WHERE kind = 'task' RETURNING label");
  const keys = async (args) => (await t.query('ana', args)).items.map((i) => i.key);
  assert.deepEqual(await keys({ view: 'board', project: 'beds' }), ['e1', bed]);
  assert.deepEqual(await keys({ view: 'board', project: 'FENCE', assignee: 'ben' }), [post]);
  assert.deepEqual(await keys({ view: 'search', text: 'of e', project: 'fence' }), [post]);
  assert.equal((await t.query('ana', { view: 'board' })).total, 5);
  await refused(t.query('ana', { view: 'board', project: 'nope' }), 'ARG', /No project nope/);
  await refused(t.query('ana', { view: 'events', project: 'beds' }), 'ARG', /events takes no project/);
  assert.deepEqual((await t.roadmap('ana', { project: 'beds' })).epics.map((e) => [e.key, e.project]), [['e1', 'beds']]);
  assert.equal((await t.roadmap('ana')).epics.length, 2);
});

test('projects_get: organizations with their projects and counts, for a viewer too', async () => {
  const { t, task } = await board();
  await task('e1');
  await t.transition('cleo', { key: await task('e1'), to: 'Done', resolution: 'done' });
  assert.deepEqual(await t.projects('vic'), { organizations: [{ id: 'garden', name: 'Garden', projects: [
    { id: 'beds', name: 'Beds', status: 'active', epics: { open: 1, total: 1 }, tasks: { open: 1, total: 2 } },
    { id: 'fence', name: 'Fence', status: 'draft', epics: { open: 1, total: 1 }, tasks: { open: 0, total: 0 } },
  ] }] });
});
