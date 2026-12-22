// The accounts' tables (migrations/0003-accounts.sql): the file only adds
// schema, a database in use keeps its participants, and the tables hold what
// the sign-in must not get wrong even when two requests race.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { classifyMigration } from '../migrations.js';
import { ENGINE_INDEXES, ENGINE_TABLES } from '../schema.js';
import { FakeD1 } from '../testing.js';

const NOW = '2026-02-01T09:00:00Z';
const LATER = '2026-02-08T09:00:00Z';
const text = (name) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8');

async function team() {
  const db = new FakeD1();
  await db.prepare("INSERT INTO participants (id, type, level, name, email, created_by, created_at) VALUES ('ada', 'human', 'owner', 'Ada', 'ada@example.test', 'ada', ?)").bind(NOW).run();
  return db;
}

test('the accounts file only adds schema, and the engine names every table and index it creates', () => {
  const read = classifyMigration(text('0003-accounts.sql'), { name: '0003-accounts.sql' });
  assert.equal(read.additive, true);
  for (const { sql } of read.statements) {
    const made = sql.match(/^CREATE (TABLE|INDEX) (\w+)/);
    if (made) assert.ok((made[1] === 'TABLE' ? ENGINE_TABLES : ENGINE_INDEXES).includes(made[2]), made[2]);
  }
});

test('a database in use takes the file: its participants stay, their address unproven', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(text('0001-baseline.sql'));
  db.exec(text('0002-participants.sql'));
  db.exec(`INSERT INTO participants (id, type, level, name, email, created_by, created_at) VALUES ('ada', 'human', 'owner', 'Ada', 'ada@example.test', 'ada', '${NOW}')`);
  db.exec(text('0003-accounts.sql'));
  const row = db.prepare('SELECT id, email, email_verified_at FROM participants').get();
  assert.deepEqual({ ...row }, { id: 'ada', email: 'ada@example.test', email_verified_at: null });
});

test('an invitation is never taken more often than it allows; one for an address is for one person', async () => {
  const db = await team();
  const invite = (hash, email, max) => db.prepare("INSERT INTO invites (hash, level, email, max_uses, created_by, created_at, expires_at) VALUES (?, 'member', ?, ?, 'ada', ?, ?)")
    .bind(hash, email, max, NOW, LATER).run();
  await invite('h1', null, 2);
  const take = () => db.prepare("UPDATE invites SET uses = uses + 1 WHERE hash = 'h1'").run();
  await take();
  await take();
  await assert.rejects(take(), /CHECK constraint failed/);
  await invite('h2', 'bo@example.test', 1);
  await assert.rejects(invite('h3', 'bo@example.test', 2), /CHECK constraint failed/);
  await assert.rejects(invite('h4', 'Bo@example.test', 1), /CHECK constraint failed/);
  await assert.rejects(invite('h1', null, 1), /UNIQUE constraint failed/);
});

test('a session, a password and a mailed link belong to a participant that exists; a link has a known purpose', async () => {
  const db = await team();
  const session = (hash, who) => db.prepare('INSERT INTO sessions (hash, participant, created_at, seen_at, expires_at) VALUES (?, ?, ?, ?, ?)').bind(hash, who, NOW, NOW, LATER).run();
  await session('s1', 'ada');
  assert.equal(db.rows('SELECT pending FROM sessions')[0].pending, 0);
  await assert.rejects(session('s2', 'nobody'), /FOREIGN KEY constraint failed/);
  await assert.rejects(db.prepare("INSERT INTO passwords (participant, hash, set_at) VALUES ('nobody', 'x', ?)").bind(NOW).run(), /FOREIGN KEY constraint failed/);
  const link = (hash, purpose) => db.prepare("INSERT INTO auth_tokens (hash, participant, purpose, email, created_at, expires_at) VALUES (?, 'ada', ?, 'ada@example.test', ?, ?)").bind(hash, purpose, NOW, LATER).run();
  await link('l1', 'reset_password');
  await assert.rejects(link('l2', 'anything'), /CHECK constraint failed/);
});
