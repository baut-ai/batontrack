// The default identity: a tracker whose
// policy names no actors and whose host gives no identity reads the
// participants, on every call, so a disable or a revoke holds at once. A
// viewer is refused every write by V5; a member writes what the base rules
// allow. Neutral participants: ada a human owner, bo an agent member, cy a
// human member, vi a human viewer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTracker, definePolicy } from '../index.js';
import { classifyMigration } from '../migrations.js';
import { FakeD1 } from '../testing.js';
import { participantsIdentity, readsParticipants, sha256Hex } from './participants.js';

const NOW = '2026-02-01T09:00:00Z';
const TOKEN = 'a'.repeat(40);

async function team() {
  const db = new FakeD1();
  const add = (id, type, level, name, email = null, caption = null) =>
    db.prepare('INSERT INTO participants (id, type, level, name, caption, email, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, type, level, name, caption, email, 'ada', NOW).run();
  await add('ada', 'human', 'owner', 'Ada', 'Ada@Example.com', 'Lead');
  await add('bo', 'agent', 'member', 'Bo');
  await add('cy', 'human', 'member', 'Cy', 'cy@example.com');
  await add('vi', 'human', 'viewer', 'Vi', 'vi@example.com');
  await db.prepare('INSERT INTO agent_tokens (hash, participant, label, created_by, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(await sha256Hex(TOKEN), 'bo', 'laptop', 'ada', NOW).run();
  return db;
}

const refused = (rule) => (e) => {
  assert.equal(e.rule, rule, e.text ?? e.message);
  return true;
};

test('the participants file only adds schema: the deploy applies it as additive', () => {
  const text = readFileSync(new URL('../migrations/0002-participants.sql', import.meta.url), 'utf8');
  const read = classifyMigration(text, { name: '0002-participants.sql' });
  assert.equal(read.additive, true);
  assert.deepEqual(read.statements.map((s) => s.sql.match(/^CREATE TABLE (\w+)/)[1]), ['participants', 'agent_tokens', 'participant_events']);
});

test('the tables hold their CHECKs: an owner is a person, a person has an address and an agent none, an id is lower-case', async () => {
  const db = await team();
  const add = (id, type, level, email) => db.prepare('INSERT INTO participants (id, type, level, name, email, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(id, type, level, 'X', email, 'ada', NOW).run();
  await assert.rejects(add('robo', 'agent', 'owner', null), /CHECK constraint failed/);
  await assert.rejects(add('dee', 'human', 'member', null), /CHECK constraint failed/);
  await assert.rejects(add('eve', 'agent', 'member', 'eve@example.com'), /CHECK constraint failed/);
  await assert.rejects(add('Zed', 'human', 'member', 'zed@example.com'), /CHECK constraint failed/);
  await assert.rejects(add('dup', 'human', 'member', 'cy@example.com'), /UNIQUE constraint failed/);
  await assert.rejects(db.prepare("INSERT INTO participant_events (at, actor, kind, participant) VALUES (?, 'ada', 'rename', 'bo')").bind(NOW).run(), /CHECK constraint failed/);
});

test('bearer, access, actor and actors answer { id, type, level, name, caption } or null', async () => {
  const who = participantsIdentity(await team());
  assert.ok(readsParticipants(who));
  assert.deepEqual(await who.bearer(TOKEN), { id: 'bo', type: 'agent', level: 'member', name: 'Bo', caption: null });
  assert.equal(await who.bearer('b'.repeat(40)), null);
  assert.equal(await who.bearer(''), null);
  assert.deepEqual(await who.access('  ADA@example.COM '), { id: 'ada', type: 'human', level: 'owner', name: 'Ada', caption: 'Lead' });
  assert.equal(await who.access('nobody@example.com'), null);
  assert.equal((await who.actor('vi')).level, 'viewer');
  assert.equal(await who.actor('zz'), null);
  assert.deepEqual((await who.actors()).map((p) => p.id), ['ada', 'bo', 'cy', 'vi']);
});

test('a disable and a revoke hold at once: the next lookup answers nobody', async () => {
  const db = await team();
  const who = participantsIdentity(db);
  await db.prepare('UPDATE agent_tokens SET revoked_at = ? WHERE participant = ?').bind(NOW, 'bo').run();
  assert.equal(await who.bearer(TOKEN), null);
  await db.prepare('UPDATE agent_tokens SET revoked_at = NULL').run();
  await db.prepare('UPDATE participants SET disabled_at = ? WHERE id = ?').bind(NOW, 'bo').run();
  assert.equal(await who.bearer(TOKEN), null, "a disabled agent's token lets nobody in");
  assert.equal(await who.actor('bo'), null);
  await db.prepare('UPDATE participants SET disabled_at = ? WHERE id = ?').bind(NOW, 'cy').run();
  assert.equal(await who.access('cy@example.com'), null);
});

test('createTracker with no identity and a policy naming no actors reads the participants on every call', async () => {
  const db = await team();
  const t = createTracker({ db, now: () => NOW, policy: definePolicy({ api: '1.0' }) });
  const made = await t.create('cy', { summary: 'Plant', priority: 'Medium', assignee: 'bo', reviewer: 'cy' });
  assert.equal(made.key, 't1');
  await assert.rejects(t.create('vi', { summary: 'Weed', priority: 'Low', assignee: 'bo', reviewer: 'cy' }), refused('V5'));
  await assert.rejects(t.commentAdd('vi', { key: 't1', body: 'hi' }), refused('V5'));
  await assert.rejects(t.create('cy', { summary: 'Weed', priority: 'Low', assignee: 'vi', reviewer: 'cy' }), refused('B1'));
  assert.deepEqual(await t.whoami('ada'), { actor: 'ada', type: 'human', level: 'owner' });

  // A level changed between two calls holds on the next: cy is a viewer now, then disabled.
  await db.prepare("UPDATE participants SET level = 'viewer' WHERE id = 'cy'").run();
  await assert.rejects(t.commentAdd('cy', { key: 't1', body: 'still here?' }), refused('V5'));
  await db.prepare("UPDATE participants SET level = 'member', disabled_at = ? WHERE id = 'cy'").bind(NOW).run();
  await assert.rejects(t.create('ada', { summary: 'x', priority: 'Low', assignee: 'bo', reviewer: 'cy' }), refused('B1'));
  assert.deepEqual(await t.whoami('cy'), { actor: 'cy', type: null, level: null });
});

test('a policy that names its actors, or a host that gives an identity, keeps its own: the participants are not read', async () => {
  const db = await team();
  const own = createTracker({ db, now: () => NOW, policy: definePolicy({ api: '1.0', actors: (id) => (id === 'vi' ? { type: 'human', level: 'member' } : null) }) });
  assert.deepEqual(own.whoami('vi'), { actor: 'vi', type: 'human', level: 'member' }, 'synchronous, as before');
  const given = createTracker({ db, now: () => NOW, policy: definePolicy({ api: '1.0' }), identity: { actor: () => ({ type: 'agent', level: 'viewer' }) } });
  assert.deepEqual(given.whoami('ada'), { actor: 'ada', type: 'agent', level: 'viewer' });
});

test('an identity whose actor() is async and gives no known() is refused at createTracker', () => {
  const policy = definePolicy({ api: '1.0', actors: () => null });
  assert.throws(() => createTracker({ db: null, policy, identity: { actor: async () => null } }), /gives known\(\)/);
});
