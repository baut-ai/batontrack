// The `/migrations` entry: its names held equal to the files, the plan of a
// database's two ledgers, the refusals of a policy's file that reaches the
// engine's tables (X3), and the shape of a schema. Made-up files and tables.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as entry from '@batontrack/core/migrations';
import { ENGINE_TABLES, LEDGER, MIGRATIONS, classifyMigration, planMigrations, schemaShape } from './migrations.js';
import { ENGINE_INDEXES, LEDGER_TABLE } from './schema.js';
import { FakeD1 } from './testing.js';

const DIR = new URL('./migrations/', import.meta.url);
const ENGINE = MIGRATIONS.map((name) => ({ name, text: readFileSync(new URL(name, DIR), 'utf8') }));
const created = (re) => ENGINE.flatMap((f) => [...f.text.matchAll(re)].map((m) => m[1]));

/** A policy of made-up tables: notes, its ledger my_migrations. */
const policy = (files, more = {}) => ({ ledger: 'my_migrations', files, ...more });
const file = (name, text) => ({ name, text });

test('the entry holds these names and no other, each its module\'s own', () => {
  assert.deepEqual(Object.keys(entry).sort(), ['ENGINE_TABLES', 'LEDGER', 'MIGRATIONS', 'classifyMigration', 'planMigrations', 'schemaShape']);
  assert.equal(entry.planMigrations, planMigrations);
  assert.equal(entry.ENGINE_TABLES, ENGINE_TABLES);
});

test('MIGRATIONS are the files of migrations/ in order; ENGINE_TABLES and the indexes are what they create; the ledger comes first', () => {
  assert.deepEqual([...MIGRATIONS], readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort());
  assert.deepEqual([...ENGINE_TABLES].sort(), created(/CREATE TABLE (\w+)/g).sort());
  assert.deepEqual([...ENGINE_INDEXES].sort(), created(/CREATE (?:UNIQUE )?INDEX (\w+)/g).sort());
  assert.equal(created(/CREATE TABLE (\w+)/g)[0], LEDGER);
  assert.ok(Object.isFrozen(MIGRATIONS) && Object.isFrozen(ENGINE_TABLES));
  assert.ok(ENGINE[0].text.includes(`${LEDGER_TABLE};`), "the adoption's words are the baseline's ledger");
});

test('the classifier: schema added passes, a row written waits, a file\'s own ledger row passes, an unreadable file refuses', () => {
  assert.equal(classifyMigration('CREATE TABLE notes (id INTEGER); CREATE INDEX idx_notes ON notes (id); ALTER TABLE notes ADD COLUMN body TEXT;').additive, true);
  const insert = classifyMigration("INSERT INTO notes (id) VALUES (1); -- a row\nCREATE TABLE more (id INTEGER)");
  assert.deepEqual([insert.additive, insert.offending.map((o) => o.n), insert.statements.map((s) => s.sql)],
    [false, [1], ['INSERT INTO notes (id) VALUES (1)', 'CREATE TABLE more (id INTEGER)']]);
  const own = "CREATE TABLE notes (id INTEGER);\nINSERT OR IGNORE INTO d1_migrations (name) VALUES ('0002-notes.sql');";
  assert.equal(classifyMigration(own, { name: '0002-notes.sql' }).additive, true);
  assert.equal(classifyMigration(own, { name: '0003-other.sql' }).additive, false);
  assert.match(classifyMigration("SELECT 'open").offending[0].reason, /cannot be read: unclosed string literal/);
});

test('an empty database gets every engine file, then the policy\'s, each ending with its ledger row', () => {
  const notes = file('0001-notes.sql', 'CREATE TABLE notes (id INTEGER PRIMARY KEY, issue_id INTEGER REFERENCES issues (id), body TEXT);');
  const { apply, refusals } = planMigrations({ engine: ENGINE, policy: policy([notes]) });
  assert.deepEqual(refusals, []);
  assert.deepEqual(apply.map((a) => [a.ledger, a.name, a.additive]), [[LEDGER, '0001-baseline.sql', false], [LEDGER, '0002-participants.sql', true], [LEDGER, '0003-accounts.sql', true], [LEDGER, '0004-projects.sql', true], [LEDGER, '0005-token-expiry.sql', true], ['my_migrations', '0001-notes.sql', true]]);
  assert.equal(apply[0].statements.at(-1), `INSERT OR IGNORE INTO ${LEDGER} (name) VALUES ('0001-baseline.sql')`);
  assert.deepEqual(apply.at(-1).statements, [
    'CREATE TABLE notes (id INTEGER PRIMARY KEY, issue_id INTEGER REFERENCES issues (id), body TEXT)',
    "INSERT OR IGNORE INTO my_migrations (name) VALUES ('0001-notes.sql')",
  ]);
});

test('what a ledger records is not planned again; a later file is', () => {
  const files = [file('0001-notes.sql', 'CREATE TABLE notes (id INTEGER)'), file('0002-more.sql', 'ALTER TABLE notes ADD COLUMN body TEXT')];
  const { apply } = planMigrations({ applied: { [LEDGER]: [...MIGRATIONS], my_migrations: ['0001-notes.sql'] }, engine: ENGINE, policy: policy(files) });
  assert.deepEqual(apply.map((a) => a.name), ['0002-more.sql']);
});

test('the engine knows its schema by its ledger alone: its tables without the ledger are refused, a file it does not ship too', () => {
  const adopt = planMigrations({ engine: ENGINE, tables: ['issues', 'notes'] });
  assert.deepEqual(adopt.apply, []);
  assert.match(adopt.refusals[0], new RegExp(`^${LEDGER} is not there, but the engine's tables are \\(issues\\): adopt the baseline first`));
  assert.deepEqual(planMigrations({ engine: ENGINE, tables: ['notes'] }).refusals, []);
  const later = planMigrations({ applied: { [LEDGER]: [...MIGRATIONS, '0009-later.sql'] }, engine: ENGINE });
  assert.match(later.refusals[0], /0009-later\.sql is not a file of this package; a later version may have written it/);
  assert.match(planMigrations({ engine: [...ENGINE, file('0009-other.sql', 'CREATE TABLE x (id INTEGER)')] }).refusals[0], /0009-other\.sql is not a file of this package/);
});

test('files are named NNNN-words.sql, given once each in order; the policy\'s ledger is no engine table', () => {
  assert.match(planMigrations({ policy: policy([file('notes.sql', 'CREATE TABLE notes (id INTEGER)')]) }).refusals[0], /not named NNNN-lower-case-words\.sql/);
  const twice = [file('0002-b.sql', 'CREATE TABLE b (id INTEGER)'), file('0001-a.sql', 'CREATE TABLE a (id INTEGER)')];
  assert.match(planMigrations({ policy: policy(twice) }).refusals[0], /not given once each, in name order/);
  assert.match(planMigrations({ policy: { ledger: 'issues', files: [] } }).refusals[0], /the policy's ledger "issues" is a table name of its own/);
});

test('X3: a policy\'s file that creates, alters, drops, indexes, triggers on or writes an engine table is refused, and the plan with it', () => {
  const refused = [
    ['CREATE TABLE issues (id INTEGER)', "creates the engine's table issues"],
    ['CREATE TABLE IF NOT EXISTS main."Comments" (id INTEGER)', "creates the engine's table comments"],
    ['CREATE INDEX idx_mine ON comments (author)', "indexes the engine's table comments"],
    ['CREATE UNIQUE INDEX IF NOT EXISTS idx_mine ON [links] (blocker_id)', "indexes the engine's table links"],
    ['DROP TABLE IF EXISTS events', "drops the engine's table events"],
    ['DROP INDEX idx_events_at', "drops the engine's index idx_events_at"],
    ['ALTER TABLE links ADD COLUMN weight INTEGER', "alters the engine's table links"],
    ['ALTER TABLE notes RENAME TO issues', "alters the engine's table issues"],
    ['CREATE TRIGGER t AFTER INSERT ON notes BEGIN DELETE FROM comments; END', "holds a trigger that names the engine's comments"],
    ['UPDATE labels SET kinds = \'both\'', "writes the engine's labels"],
    ['INSERT OR REPLACE INTO labels (name) VALUES (\'x\')', "writes the engine's labels"],
    ['DELETE FROM `comment_acks`', "writes the engine's comment_acks"],
    ['WITH old AS (SELECT id FROM notes) INSERT INTO events (at) SELECT 1 FROM old', "writes the engine's events"],
    ['INSERT INTO sqlite_sequence (name, seq) VALUES (\'notes\', 9)', "writes the engine's sqlite_sequence"],
    [`INSERT OR IGNORE INTO ${LEDGER} (name) VALUES ('0001-baseline.sql')`, `names the engine's ledger ${LEDGER}`],
    ["ATTACH DATABASE 'x.db' AS x", 'ATTACHes a database'],
    // A quoted name that reads as a schema word is a name: the statement is read for what it writes.
    ["DELETE FROM labels WHERE name = (SELECT 'roadmap' AS \"drop\")", "writes the engine's labels"],
    ['DELETE FROM issues AS "alter"', "writes the engine's issues"],
    ["UPDATE issues SET summary = 'x' WHERE \"pragma\" IS NULL", "writes the engine's issues"],
    ['WITH "create" AS (SELECT 1) DELETE FROM comments', "writes the engine's comments"],
    ['UPDATE labels SET kinds = (SELECT [analyze] FROM (SELECT 1 AS [analyze]))', "writes the engine's labels"],
    // Anything but a read or a write of the policy's own tables is refused.
    ['PRAGMA writable_schema = ON', "is no statement a policy's file may hold (schema)"],
    ['REINDEX issues', "is no statement a policy's file may hold (schema)"],
    ['VACUUM', "is no statement a policy's file may hold (schema)"],
  ];
  for (const [sql, why] of refused) {
    const { apply, refusals } = planMigrations({ engine: ENGINE, policy: policy([file('0001-notes.sql', `CREATE TABLE notes (id INTEGER);\n${sql};`)]) });
    assert.deepEqual(apply, [], sql);
    assert.equal(refusals[0], `my_migrations: 0001-notes.sql, statement 2, ${why}: a policy's file keeps to its own tables, and inserts into labels at most (X3)`, sql);
  }
});

test('X3: a policy\'s own tables, references to the engine\'s, reads of them and its own labels pass', () => {
  const text = `CREATE TABLE notes (id INTEGER PRIMARY KEY, issue_id INTEGER REFERENCES issues (id));
    CREATE INDEX idx_notes_issue ON notes (issue_id);
    ALTER TABLE notes ADD COLUMN comment_id INTEGER REFERENCES comments (id);
    CREATE VIEW open_notes AS SELECT notes.id FROM notes JOIN issues ON issues.id = notes.issue_id;
    INSERT INTO labels (name, kinds, setters, removers) VALUES ('mine', 'task', '[]', '[]');
    INSERT OR IGNORE INTO labels (name, kinds, setters, removers) VALUES ('ours', 'both', '[]', '[]');
    INSERT INTO notes (issue_id) SELECT id FROM issues;
    UPDATE notes SET issue_id = NULL;
    DROP INDEX idx_notes_issue;
    INSERT OR IGNORE INTO my_migrations (name) VALUES ('0001-notes.sql');`;
  const { apply, refusals } = planMigrations({ engine: ENGINE, policy: policy([file('0001-notes.sql', text)]) });
  assert.deepEqual(refusals, []);
  assert.deepEqual(apply.map((a) => [a.name, a.additive]), [['0001-baseline.sql', false], ['0002-participants.sql', true], ['0003-accounts.sql', true], ['0004-projects.sql', true], ['0005-token-expiry.sql', true], ['0001-notes.sql', false]]);
});

test('X3: a trigger with a body is refused: the classifier cuts it at its first ";", and "END" is no statement a policy may hold', () => {
  const text = 'CREATE TABLE notes (id INTEGER);\nCREATE TRIGGER notes_touch AFTER INSERT ON notes BEGIN UPDATE notes SET id = id WHERE id = NEW.id; END;';
  assert.match(planMigrations({ policy: policy([file('0001-notes.sql', text)]) }).refusals[0], /statement 3, is no statement a policy's file may hold \(unknown\)/);
});

test('X3: the one file the policy names may adopt the baseline, in the baseline\'s own words and no others', () => {
  const ledger = readFileSync(new URL(MIGRATIONS[0], DIR), 'utf8').match(/CREATE TABLE batontrack_migrations \([^;]*\)/)[0].replace('TABLE', 'TABLE IF NOT EXISTS');
  const adoption = file('0002-adopt.sql', `${ledger};\nINSERT OR IGNORE INTO ${LEDGER} (name) VALUES ('${MIGRATIONS[0]}');\nINSERT OR IGNORE INTO labels (name, kinds, setters, removers) VALUES ('roadmap', 'task', '[]', '[]');`);
  const applied = { [LEDGER]: [...MIGRATIONS], my_migrations: [] };
  assert.match(planMigrations({ applied, policy: policy([adoption]) }).refusals[0], /0002-adopt\.sql, statement 1, names the engine's ledger/);
  const named = planMigrations({ applied, policy: policy([adoption], { adopt: '0002-adopt.sql' }) });
  assert.deepEqual([named.refusals, named.apply.map((a) => a.name)], [[], ['0002-adopt.sql']]);
  // Another file is no adoption; and the adoption records the engine's own files only, by an exact insert.
  assert.match(planMigrations({ applied, policy: policy([adoption], { adopt: '0003-other.sql' }) }).refusals[0], /names the engine's ledger/);
  const prefixed = file('0002-adopt.sql', `${ledger.replace(`EXISTS ${LEDGER}`, `EXISTS main.${LEDGER}`)};`);
  assert.deepEqual(planMigrations({ applied, policy: policy([prefixed], { adopt: '0002-adopt.sql' }) }).refusals, [], 'main. is the database itself');
  const columns = ledger.slice(ledger.indexOf('('));
  for (const sql of [`INSERT OR IGNORE INTO ${LEDGER} (name) VALUES ('0099-made-up.sql')`, `INSERT INTO ${LEDGER} (name) VALUES ('${MIGRATIONS[0]}')`,
    `INSERT OR IGNORE INTO ${LEDGER} (name) VALUES ('${MIGRATIONS[0]}'), ('0099-made-up.sql')`,
    `DELETE FROM ${LEDGER}`, `CREATE TABLE ${LEDGER} (id INTEGER)`, `CREATE TABLE IF NOT EXISTS ${LEDGER} (x)`,
    `CREATE TABLE IF NOT EXISTS ${LEDGER} ${columns.replace(/\)\s*$/, ', extra TEXT)')}`, `CREATE TABLE IF NOT EXISTS temp.${LEDGER} ${columns}`]) {
    const bad = file('0002-adopt.sql', `${sql};`);
    assert.match(planMigrations({ applied, policy: policy([bad], { adopt: '0002-adopt.sql' }) }).refusals[0], /statement 1, (names the engine's ledger|creates the engine's table)/, sql);
  }
});

test('schemaShape: sqlite_master by type then name, each definition as written but for comments, quotes, IF NOT EXISTS and spacing', async () => {
  const a = new FakeD1({ sql: 'CREATE TABLE notes (id INTEGER, -- the row\n  body TEXT);\nCREATE INDEX idx_notes ON notes (id);' });
  const b = new FakeD1({ sql: 'CREATE TABLE IF NOT EXISTS "notes" ( id INTEGER,\r\n body   TEXT ) ; CREATE INDEX idx_notes ON notes(id);' });
  const shape = await schemaShape(a);
  assert.deepEqual(shape, await schemaShape(b));
  assert.equal(shape['table notes'], 'CREATE TABLE notes(id INTEGER,body TEXT)');
  const keys = Object.keys(shape);
  assert.deepEqual(keys, [...keys].sort());
  assert.ok(!keys.some((k) => /sqlite_/.test(k)));
  assert.deepEqual(keys.filter((k) => k.startsWith('table ')).map((k) => k.slice(6)).sort(), [...ENGINE_TABLES, 'notes'].sort());
  const c = new FakeD1({ sql: 'CREATE TABLE notes (id INTEGER, body BLOB); CREATE INDEX idx_notes ON notes (id);' });
  assert.notDeepEqual(await schemaShape(c), shape);
});
