// The `/testing` entry: FakeD1 built by the package's own plan, answering as
// D1 answers, and loading where a Worker loads it. Made-up tables.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as entry from '@batontrack/core/testing';
import { LEDGER, MIGRATIONS } from './migrations.js';
import { FakeD1 } from './testing.js';

const NOTES = { ledger: 'my_migrations', files: [{ name: '0001-notes.sql', text: 'CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL, ok INTEGER);' }] };
const MY_LEDGER = 'CREATE TABLE my_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)';
const names = (db, ledger) => db.rows(`SELECT name FROM ${ledger} ORDER BY id`).map((r) => r.name);

test('the entry holds FakeD1 alone', () => {
  assert.deepEqual(Object.keys(entry), ['FakeD1']);
  assert.equal(entry.FakeD1, FakeD1);
});

test('the package\'s files, each recorded in its ledger; then the SQL given; then the policy\'s files in its own ledger', () => {
  const db = new FakeD1({ sql: [MY_LEDGER, "INSERT INTO labels (name, kinds, setters, removers) VALUES ('mine', 'task', '[]', '[]')"], policy: NOTES });
  assert.deepEqual(names(db, LEDGER), [...MIGRATIONS]);
  assert.deepEqual(names(db, 'my_migrations'), ['0001-notes.sql']);
  assert.deepEqual(db.rows('SELECT name FROM labels ORDER BY name').map((r) => r.name), ['mine', 'roadmap']);
  assert.deepEqual(db.rows("SELECT name FROM sqlite_master WHERE name = 'notes'"), [{ name: 'notes' }]);
});

test('a policy\'s file the plan refuses refuses the database; one that fails leaves nothing of itself', () => {
  const touching = { ledger: 'my_migrations', files: [{ name: '0001-x.sql', text: 'DELETE FROM comments;' }] };
  assert.throws(() => new FakeD1({ sql: MY_LEDGER, policy: touching }), /the test database is refused: my_migrations: 0001-x\.sql, statement 1, writes the engine's comments/);
  const db = new FakeD1({ sql: MY_LEDGER });
  const failing = { ledger: 'my_migrations', files: [{ name: '0001-x.sql', text: 'CREATE TABLE half (id INTEGER); INSERT INTO missing VALUES (1);' }] };
  assert.throws(() => db.migrate({ policy: failing }), /my_migrations 0001-x\.sql fails on the test database: no such table: missing/);
  assert.deepEqual([db.rows("SELECT name FROM sqlite_master WHERE name = 'half'"), names(db, 'my_migrations')], [[], []]);
});

test('statements answer as D1 does: bind, first, all, run, raw', async () => {
  const db = new FakeD1({ sql: [MY_LEDGER], policy: NOTES });
  const put = db.prepare('INSERT INTO notes (body, ok) VALUES (?, ?)');
  const r = await put.bind('one', true).run();
  assert.deepEqual([r.success, r.meta.changes, r.meta.last_row_id, r.results], [true, 1, 1, []]);
  await put.bind('two', undefined).run();
  assert.deepEqual(db.rows('SELECT body, ok FROM notes ORDER BY id'), [{ body: 'one', ok: 1 }, { body: 'two', ok: null }]);
  const read = db.prepare('SELECT id, body FROM notes ORDER BY id');
  assert.deepEqual((await read.all()).results, [{ id: 1, body: 'one' }, { id: 2, body: 'two' }]);
  assert.deepEqual(await read.first(), { id: 1, body: 'one' });
  assert.equal(await read.first('body'), 'one');
  assert.equal(await db.prepare('SELECT body FROM notes WHERE id = 9').first('body'), null);
  assert.deepEqual(await read.raw(), [[1, 'one'], [2, 'two']]);
  assert.deepEqual(await read.raw({ columnNames: true }), [['id', 'body'], [1, 'one'], [2, 'two']]);
  assert.deepEqual((await db.prepare("INSERT INTO notes (body) VALUES ('three') RETURNING id").run()).results, [{ id: 3 }]);
  assert.deepEqual(await db.prepare('SELECT 1 AS x, 2 AS x').raw({ columnNames: true }), [['x', 'x'], [1, 2]], 'a name twice keeps both values');
});

test('a batch runs whole or not at all; exec runs SQL as it is', async () => {
  const db = new FakeD1({ sql: [MY_LEDGER], policy: NOTES });
  const put = (body) => db.prepare('INSERT INTO notes (body) VALUES (?)').bind(body);
  const out = await db.batch([put('a'), put('b'), db.prepare('SELECT count(*) AS n FROM notes')]);
  assert.deepEqual(out[2].results, [{ n: 2 }]);
  await assert.rejects(db.batch([put('c'), put(null)]), /NOT NULL/);
  assert.deepEqual(db.rows('SELECT body FROM notes ORDER BY id').map((r) => r.body), ['a', 'b']);
  assert.equal(db.batches, 2);
  assert.equal((await db.exec("INSERT INTO notes (body) VALUES ('d'); INSERT INTO notes (body) VALUES ('e')")).count, 2);
  assert.equal(db.rows('SELECT count(*) AS n FROM notes')[0].n, 4);
  assert.equal((await db.exec("INSERT INTO notes (body) VALUES ('f;g')")).count, 1, 'a ";" in a string ends no statement');
});

test("FakeD1 does not create the policy's ledger: the SQL given does, or the database is refused before any file runs", () => {
  assert.throws(() => new FakeD1({ policy: NOTES }), /the policy's ledger my_migrations is not there; the SQL given creates it/);
});

test('the entry loads where a Worker loads it: nothing of Node\'s, no process, no import.meta.url', () => {
  const hooks = `import { registerHooks } from 'node:module';
    registerHooks({
      resolve(specifier, context, next) {
        if (specifier.startsWith('node:')) throw new Error('a module of Node\\'s at load: ' + specifier);
        return next(specifier, context);
      },
      load(url, context, next) {
        const loaded = next(url, context);
        if (!url.startsWith('file:')) return loaded;
        return { ...loaded, source: 'const process = undefined; ' + String(loaded.source).replaceAll('import.meta.url', 'undefined') };
      },
    });`;
  const script = `const t = await import('@batontrack/core/testing'); const m = await import('@batontrack/core/migrations');
    console.log(typeof t.FakeD1, typeof m.planMigrations);`;
  const run = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(hooks)}`, '--input-type=module', '-e', script],
    { encoding: 'utf8', cwd: new URL('./', import.meta.url) });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), 'function function');
});
