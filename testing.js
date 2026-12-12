/**
 * The `/testing` entry: FakeD1, a D1 database for tests on node:sqlite. It
 * answers prepare, bind, first, all, run, raw, batch and exec as D1 does (a
 * batch in one transaction, all or nothing), and is built by the engine's
 * own plan (migrations.js): the package's files, each recorded in its
 * ledger, then the SQL given, then a policy's files, recorded in the
 * policy's ledger. So a test runs on the schema an instance deploys.
 *
 *   new FakeD1({ sql, policy })
 *     sql     SQL text, or a list of them, run after the package's files
 *             (an instance's baseline, a seed)
 *     policy  { ledger, adopt, files: [{ name, text }] }, planned as
 *             planMigrations plans it; a refusal throws. FakeD1 does not
 *             create the policy's ledger: the `sql` given does (the
 *             instance's baseline), as a deploy finds it there; a ledger
 *             missing throws before any file runs
 *
 * Beyond D1, for a test's own seeds and assertions: `db`, the SQLite session
 * itself; `rows(sql, ...params)`, a synchronous read; `batches`, how many
 * batches it has run.
 *
 * Safe to load in a Worker, which has no node:sqlite and refuses a top-level
 * import.meta.url: nothing runs when this module loads. Node's modules and
 * this file's place are taken when a database is first built.
 */
import { LEDGER, MIGRATIONS, classifyMigration, planMigrations } from './migrations.js';

const builtin = (name) => globalThis.process.getBuiltinModule(name);

/** The engine's files: [{ name, text }], MIGRATIONS read from migrations/. */
function engineFiles() {
  const { readFileSync } = builtin('node:fs');
  const dir = new URL('./migrations/', import.meta.url);
  return MIGRATIONS.map((name) => ({ name, text: readFileSync(new URL(name, dir), 'utf8') }));
}

const returnsRows = (sql) => /^\s*(SELECT|WITH)\b/i.test(sql) || /\bRETURNING\b/i.test(sql);
const bound = (v) => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v);

class Statement {
  constructor(sqlite, sql, params = []) {
    this.sqlite = sqlite;
    this.sql = sql;
    this.params = params;
  }

  bind(...params) {
    return new Statement(this.sqlite, this.sql, params.map(bound));
  }

  /** The statement run now: D1's result. */
  exec() {
    const st = this.sqlite.prepare(this.sql);
    if (returnsRows(this.sql)) {
      const results = st.all(...this.params).map((r) => ({ ...r }));
      return { success: true, results, meta: { changes: 0 } };
    }
    const r = st.run(...this.params);
    return { success: true, results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }

  async all() { return this.exec(); }

  async run() { return this.exec(); }

  async first(column) {
    const row = this.exec().results[0] ?? null;
    if (row && column) return row[column] ?? null;
    return row;
  }

  /** The rows as arrays; with { columnNames: true }, the column names first. */
  async raw({ columnNames = false } = {}) {
    const st = this.sqlite.prepare(this.sql);
    if (!returnsRows(this.sql)) {
      st.run(...this.params);
      return columnNames ? [[]] : [];
    }
    st.setReturnArrays(true);
    const values = st.all(...this.params);
    return columnNames ? [st.columns().map((c) => c.name), ...values] : values;
  }
}

export class FakeD1 {
  constructor({ sql = [], policy = null } = {}) {
    const { DatabaseSync } = builtin('node:sqlite');
    this.db = new DatabaseSync(':memory:');
    this.db.exec('PRAGMA foreign_keys = ON');
    this.migrate({ engine: engineFiles() });
    for (const text of [sql].flat()) this.db.exec(text);
    if (policy) this.migrate({ policy });
    this.batches = 0;
  }

  /** Applies what planMigrations plans for this database; a refusal throws. */
  migrate({ engine = [], policy = null }) {
    const ledgers = [LEDGER, policy?.ledger].filter(Boolean);
    const tables = this.rows("SELECT name FROM sqlite_master WHERE type = 'table'").map((r) => r.name);
    const applied = Object.fromEntries(ledgers.filter((l) => tables.includes(l))
      .map((l) => [l, this.rows(`SELECT name FROM "${l}" ORDER BY id`).map((r) => r.name)]));
    if (policy && !tables.includes(policy.ledger)) throw new Error(`the test database is refused: the policy's ledger ${policy.ledger} is not there; the SQL given creates it`);
    const { apply, refusals } = planMigrations({ applied, engine, policy, tables });
    if (refusals.length) throw new Error(`the test database is refused: ${refusals.join('; ')}`);
    for (const { ledger, name, statements } of apply) {
      try {
        this.db.exec('BEGIN');
        for (const sql of statements) this.db.exec(sql);
        this.db.exec('COMMIT');
      } catch (e) {
        try { this.db.exec('ROLLBACK'); } catch { /* no transaction was open */ }
        throw new Error(`${ledger} ${name} fails on the test database: ${e.message}`);
      }
    }
    return apply.map(({ ledger, name }) => ({ ledger, name }));
  }

  prepare(sql) {
    return new Statement(this.db, sql);
  }

  async batch(statements) {
    this.batches += 1;
    this.db.exec('BEGIN');
    try {
      const out = statements.map((s) => s.exec());
      this.db.exec('COMMIT');
      return out;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  /** SQL text run as it is, one statement or several: D1's exec. */
  async exec(sql) {
    const started = Date.now();
    this.db.exec(sql);
    return { count: classifyMigration(String(sql)).statements.length, duration: Date.now() - started };
  }

  /** A synchronous read, for a test's assertions. */
  rows(sql, ...params) {
    return this.db.prepare(sql).all(...params).map((r) => ({ ...r }));
  }
}
