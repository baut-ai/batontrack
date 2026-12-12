// `batontrack migrate` on FakeD1's database, sent as wrangler sends it: a
// fresh database gets every engine file with its ledger row, a second run
// nothing, a file that does more than add schema waits to be named.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { LEDGER, MIGRATIONS } from '../migrations.js';
import { main } from './batontrack.mjs';
import { engineFiles } from './migrate.js';

function harness() {
  const db = new DatabaseSync(':memory:');
  const sent = [];
  const run = async (sql) => {
    sent.push(sql);
    if (/^SELECT/.test(sql)) return [db.prepare(sql).all().map((r) => ({ ...r }))];
    db.exec('BEGIN');
    try { db.exec(sql); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
    return [];
  };
  return { db, sent, run, cli: (line, extra = {}) => main(line.split(' '), { run, ...extra }) };
}

test('a fresh database gets every engine file, each with its ledger row in one command; a second run applies nothing', async () => {
  const h = harness();
  assert.deepEqual(await h.cli('migrate --remote'), MIGRATIONS.map((n) => `applied ${n}`));
  assert.deepEqual(h.db.prepare(`SELECT name FROM ${LEDGER} ORDER BY name`).all().map((r) => r.name), MIGRATIONS);
  assert.equal(h.sent.filter((s) => !s.startsWith('SELECT')).length, MIGRATIONS.length);
  assert.deepEqual(await h.cli('migrate --remote'), ['the database has every migration of this version']);
  const participants = await h.cli('participant add ada --type human --level owner --name Ada --email ada@example.test --as ada --remote', { now: () => '2026-03-01T10:00:00Z' });
  assert.match(participants.join('\n'), /ada/);
});

test('on a database in use, a file that does more than add schema waits to be named; nothing after it runs', async () => {
  const h = harness();
  const [baseline, participants] = engineFiles();
  await h.cli('migrate --local', { files: [baseline] });
  const renamed = { name: participants.name, text: `${participants.text}\nUPDATE sequences SET next = next;` };
  await assert.rejects(h.cli('migrate --local', { files: [baseline, renamed] }), /0002-participants\.sql does more than add schema: read it, then run again with --non-additive 0002-participants\.sql/);
  assert.deepEqual(h.db.prepare(`SELECT name FROM ${LEDGER}`).all().map((r) => r.name), ['0001-baseline.sql']);
  assert.deepEqual(await h.cli('migrate --local --non-additive 0002-participants.sql', { files: [baseline, renamed] }), ['applied 0002-participants.sql']);
});

test('an engine table without the ledger refuses, and so does a --non-additive file the database does not need', async () => {
  const h = harness();
  h.db.exec('CREATE TABLE issues (id INTEGER)');
  await assert.rejects(h.cli('migrate --remote'), /nothing applied: batontrack_migrations is not there, but the engine's tables are \(issues\)/);
  await assert.rejects(harness().cli('migrate --remote --non-additive 0009-none.sql'), /--non-additive names 0009-none\.sql, which this database does not need/);
  await assert.rejects(harness().cli('migrate extra --remote'), /usage/);
});
