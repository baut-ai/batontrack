// definePolicy: every part checked once, at the start; a
// policy of another POLICY_API major refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import { POLICY_API, definePolicy, serverOf, isPolicy } from './policy.js';

const ok = () => {};
const row = { name: 'urgent', kinds: 'task', setters: ['creator'], removers: [], rule: null };
const full = () => ({
  api: '1.0',
  legacyKeys: { pattern: /^old-([1-9]\d*)$/i, canonical: (m) => `OLD-${m[1]}` },
  actors: (id) => (id === 'alice' ? { type: 'human', level: 'owner' } : null),
  labels: { rows: [row], added: () => [] },
  tools: { setFor: () => ['task_get'] },
  fields: [{ name: 'extra', statement: ok, shape: ok }],
  views: { mine: ok, open: ok },
  rules: { args: ok, load: ok, replace: { B2: ok, B3: ok, B4: ok }, check: [ok, ok], inline: ['B2', 'V4'] },
  write: ok,
});
const throwsType = (spec, re) => assert.throws(() => definePolicy(spec), (e) => e instanceof TypeError && re.test(e.message));

test('POLICY_API is a major and a minor; a policy of its major and minor passes, another major or a later minor is refused', () => {
  assert.equal(POLICY_API, '1.0');
  assert.equal(definePolicy({ api: '1.0' }).api, '1.0');
  assert.throws(() => definePolicy({ api: '2.0' }), (e) => !(e instanceof TypeError)
    && /written against POLICY_API 2\.0; this engine serves 1\.0, and another major is refused/.test(e.message));
  assert.throws(() => definePolicy({ api: '0.9' }), /another major is refused/);
  assert.throws(() => definePolicy({ api: '1.9' }), (e) => !(e instanceof TypeError)
    && /written against POLICY_API 1\.9; this engine serves 1\.0 and lacks what 1\.9 adds/.test(e.message));
  for (const api of [undefined, 1, '1', '1.0.0', 'v1.0']) throwsType({ api }, /api is the POLICY_API the policy is written against/);
});

test('the major is read before anything else: a policy of another major is refused as one, whatever it holds', () => {
  assert.throws(() => definePolicy({ api: '2.0', views: [] }), /another major is refused/);
  assert.throws(() => definePolicy({ api: '1.3', rules: { replace: { B1: ok } } }), /lacks what 1\.3 adds/);
  throwsType({ views: [] }, /api is the POLICY_API/);
});

test('every part of a whole policy is kept, checked and frozen', () => {
  const spec = full();
  const p = definePolicy(spec);
  assert.ok(isPolicy(p));
  assert.ok(Object.isFrozen(p) && Object.isFrozen(p.rules) && Object.isFrozen(p.rules.replace) && Object.isFrozen(p.fields));
  assert.equal(p.legacyKeys, spec.legacyKeys);
  assert.deepEqual(p.actors('alice'), { type: 'human', level: 'owner' });
  assert.equal(p.labels, spec.labels);
  assert.deepEqual(p.tools.setFor('x'), ['task_get']);
  assert.deepEqual(p.fields, spec.fields);
  assert.deepEqual(p.rules.inline, ['V4', 'B2'], 'inline in the order the steps run them');
  assert.equal(p.rules.check.length, 2);
  assert.deepEqual(Object.keys(p.views), ['mine', 'open'], 'the view table whole, in its order');
  assert.ok(Object.isFrozen(p.views));
  assert.equal(p.write, spec.write);
  assert.equal(isPolicy({ ...p }), false, 'a copy is not a policy the engine built');
});

test('an empty policy has no rules of its own, knows no actor and gives no tool', () => {
  const p = definePolicy({ api: '1.0' });
  assert.equal(p.actors('alice'), null);
  assert.equal(p.tools.setFor('alice'), null);
  assert.deepEqual([p.legacyKeys, p.labels, p.fields, p.views, p.rules.check, p.rules.inline, p.rules.args, p.rules.load, p.write, p.migrations],
    [null, null, [], null, [], [], null, null, null, null]);
  assert.deepEqual(p.rules.replace, {});
});

test('a part it does not know is refused by name, at every level', () => {
  throwsType({ api: '1.0', ui: {} }, /definePolicy takes no ui; it takes api, legacyKeys/);
  throwsType({ api: '1.0', tools: { texts: {} } }, /tools takes no texts; it takes setFor, args, text, server, whoami/);
  throwsType({ api: '1.0', tools: { server: { title: 'x' } } }, /tools.server takes no title; it takes name, version, instructions, signIn, opens/);
  throwsType({ api: '1.0', tools: { server: { signIn: { denied: 'x' } } } }, /tools.server.signIn takes no denied; it takes unconfigured, refused/);
  throwsType({ api: '1.0', rules: { write: ok } }, /rules takes no write/);
  throwsType({ api: '1.0', rules: { replace: { B1: ok } } }, /rules.replace takes no B1; it takes B2, B3, B4/);
  throwsType({ api: '1.0', rules: { replace: { V5: ok } } }, /rules.replace takes no V5/);
  throwsType({ api: '1.0', labels: { rows: [], extra: 1 } }, /labels takes no extra/);
  throwsType(null, /definePolicy is an object/);
});

test('each part of the wrong form is refused before the tracker starts', () => {
  throwsType({ api: '1.0', legacyKeys: { pattern: /^x-(\d+)$/g, canonical: ok } }, /g flag/);
  throwsType({ api: '1.0', legacyKeys: { pattern: 'x', canonical: ok } }, /is a RegExp/);
  throwsType({ api: '1.0', actors: {} }, /^actors is a function\.$/);
  throwsType({ api: '1.0', tools: { setFor: [] } }, /tools.setFor is a function/);
  throwsType({ api: '1.0', tools: { text: {} } }, /tools.text is a function/);
  throwsType({ api: '1.0', tools: { whoami: 'me' } }, /tools.whoami is a function/);
  throwsType({ api: '1.0', tools: { args: [] } }, /tools.args is an object/);
  throwsType({ api: '1.0', tools: { args: { task_get: { extra: 'string' } } } }, /tools.args.task_get is an object: argument -> schema/);
  throwsType({ api: '1.0', tools: { server: { name: '' } } }, /tools.server.name is a text/);
  throwsType({ api: '1.0', tools: { server: { signIn: { refused: 1 } } } }, /tools.server.signIn.refused is a text/);
  throwsType({ api: '1.0', tools: { server: { opens: true } } }, /tools.server.opens is a function/);
  throwsType({ api: '1.0', labels: { rows: {} } }, /labels.rows is a list/);
  throwsType({ api: '1.0', labels: { rows: [{ ...row, name: '' }] } }, /a label row has a name/);
  throwsType({ api: '1.0', labels: { rows: [{ ...row, kinds: 'all' }] } }, /urgent sits on task, epic or both/);
  throwsType({ api: '1.0', labels: { rows: [{ ...row, setters: 'x' }] } }, /urgent has setter and remover lists/);
  throwsType({ api: '1.0', labels: { rows: [row], added: [] } }, /labels.added is a function/);
  throwsType({ api: '1.0', fields: [{ name: 'key', statement: ok, shape: ok }] }, /takes a key the engine writes/);
  throwsType({ api: '1.0', fields: [{ name: 'extra', statement: ok, shape: ok }, { name: 'extra', statement: ok, shape: ok }] }, /two fields are named extra/);
  throwsType({ api: '1.0', views: [] }, /views is an object/);
  throwsType({ api: '1.0', views: { mine: 1 } }, /views\.mine is a function/);
  throwsType({ api: '1.0', write: [] }, /^write is a function\.$/);
  throwsType({ api: '1.0', rules: { args: 'x' } }, /rules.args is a function/);
  throwsType({ api: '1.0', rules: { replace: { B3: 1 } } }, /rules.replace.B3 is a function/);
  throwsType({ api: '1.0', rules: { check: ok } }, /rules.check is a list of functions/);
  throwsType({ api: '1.0', rules: { check: [ok, 1] } }, /rules.check is a list of functions/);
  throwsType({ api: '1.0', rules: { inline: ['V3'] } }, /rules.inline names rules of steps 3 and 4 once each/);
  throwsType({ api: '1.0', rules: { inline: ['V5'] } }, /V5 never: V4, B1, B2, B3, B4\./);
  assert.deepEqual(definePolicy({ api: '1.0', rules: { inline: ['V4'] } }).rules.inline, ['V4'], 'V4 may be stated inline');
  throwsType({ api: '1.0', rules: { inline: ['B1', 'B1'] } }, /once each/);
});

test('X3: the policy\'s own migrations, ledger and tables, none of them the engine\'s; the adoption a file name', () => {
  const m = { dir: 'migrations', ledger: 'my_migrations', tables: ['notes'], adopt: '0002-adopt.sql' };
  const p = definePolicy({ api: '1.0', migrations: m });
  assert.deepEqual(p.migrations, m);
  assert.ok(Object.isFrozen(p.migrations) && Object.isFrozen(p.migrations.tables));
  assert.deepEqual(definePolicy({ api: '1.0', migrations: { dir: 'm', ledger: 'my_migrations' } }).migrations, { dir: 'm', ledger: 'my_migrations', tables: [], adopt: null });
  throwsType({ api: '1.0', migrations: { ...m, files: [] } }, /migrations takes no files; it takes dir, ledger, tables, adopt/);
  throwsType({ api: '1.0', migrations: { ...m, dir: '' } }, /migrations.dir is the directory/);
  for (const ledger of ['batontrack_migrations', 'issues', 'sqlite_master', 'My Ledger', undefined]) {
    throwsType({ api: '1.0', migrations: { ...m, ledger } }, /migrations.ledger is a table name of the policy's own/);
  }
  for (const tables of [['comments'], ['notes', 'notes'], ['my_migrations'], 'notes', [1]]) {
    throwsType({ api: '1.0', migrations: { ...m, tables } }, /migrations.tables names the policy's own tables once each/);
  }
  throwsType({ api: '1.0', migrations: { ...m, adopt: 'adopt.sql' } }, /migrations.adopt is a file name/);
});

test("X7: the server says what the policy gives, the engine's words where it gives nothing", () => {
  const plain = definePolicy({ api: '1.0' });
  const server = serverOf(plain);
  assert.equal(server.name, 'batontrack');
  assert.equal(server.version, '1.0.0');
  assert.match(server.instructions('alice'), /^This connection's actor is alice; /);
  assert.deepEqual(server.signIn, { unconfigured: 'the sign-in is not configured', refused: 'no participant signs in with this address' });
  assert.equal(server.opens('alice', 'api'), null);
  assert.equal(plain.tools.text, null);
  assert.equal(plain.tools.args, null);
  assert.equal(plain.tools.whoami, null);
  const opens = () => ({ rule: 'AUTH', name: 'n', text: 't' });
  const own = serverOf(definePolicy({ api: '1.0', tools: { server: { name: 'board', instructions: (a) => a, signIn: { refused: 'no' }, opens } } }));
  assert.deepEqual([own.name, own.version, own.instructions('x'), own.signIn.unconfigured, own.signIn.refused, own.opens], ['board', '1.0.0', 'x', 'the sign-in is not configured', 'no', opens]);
  assert.ok(Object.isFrozen(own) && Object.isFrozen(own.signIn));
});
