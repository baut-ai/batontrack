/**
 * The engine's migrations, the `/migrations` entry: its
 * files and ledger as names, the classifier an applier weighs a file with,
 * the plan of what a database still needs from the engine and its policy,
 * and the shape of a database's schema.
 *
 *   MIGRATIONS      the engine's files, in order (`migrations/<name>`)
 *   LEDGER          the table their rows go to
 *   ENGINE_TABLES   the tables they create
 *   classifyMigration(text, { name })
 *                   whether a file only adds schema, and its statements as sent
 *   planMigrations({ applied, engine, policy, tables })
 *                   the files to apply, per ledger, or why none may be (X3)
 *   schemaShape(db) the schema's definitions, normalised, by "<type> <name>"
 *
 * Nothing here reads a file or a database at load: the caller hands the
 * files' text in, and schemaShape reads the database it is given.
 */
import { statementOf } from './batch.js';
import { ENGINE_INDEXES, ENGINE_TABLES, LEDGER, LEDGER_TABLE, MIGRATIONS } from './schema.js';

export { ENGINE_TABLES, LEDGER, MIGRATIONS };

// ---- The classifier. A file only adds schema when it holds CREATE TABLE,
// CREATE [UNIQUE] INDEX and ALTER TABLE ... ADD [COLUMN] alone; anything
// else (DROP, RENAME, DELETE, UPDATE, INSERT of any kind, a view, a
// trigger, a PRAGMA, CREATE TABLE ... AS SELECT) waits for a person. One
// INSERT is let through: the file's own ledger row, exactly
// INSERT OR IGNORE INTO d1_migrations (name) VALUES ('<this file>'), which
// an applier writes in the same batch anyway. The file is read the way SQLite
// reads it: comments are whitespace, a ';' inside a quoted literal or name
// does not end a statement, and what is sent is rebuilt from the tokens read,
// so no comment and nothing unread reaches the database. An unclosed literal
// or comment refuses the file, and so does a statement whose shape is not
// exactly one of the three. The instance that grew this package keeps the
// same classifier for its own files; a test there holds the two equal.

const SQL_OPERATORS = ['->>', '->', '||', '<=', '>=', '==', '!=', '<>', '<<', '>>'];
const SQL_WORD = /[A-Za-z_\u0080-￿][A-Za-z0-9_$\u0080-￿]*/y;
const SQL_NUMBER = /0[xX][0-9a-fA-F]+|(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/y;

function lineAt(text, i) {
  return text.slice(0, i).split('\n').length;
}

/** End of the quoted run opened at `start` (quote char at `from`), a doubled closer staying inside. */
function closingAt(text, start, from, close, what) {
  let j = from + 1;
  for (;;) {
    const k = text.indexOf(close, j);
    if (k === -1) throw new Error(`unclosed ${what} starting at line ${lineAt(text, start)}`);
    if (close !== ']' && text[k + 1] === close) { j = k + 2; continue; }
    return k + 1;
  }
}

/** Index after the whitespace or comment at i, or i when there is none. */
function skipGap(text, i) {
  if (/\s/.test(text[i])) return i + 1;
  if (text.startsWith('--', i)) {
    const k = text.indexOf('\n', i);
    return k === -1 ? text.length : k + 1;
  }
  if (text.startsWith('/*', i)) {
    const k = text.indexOf('*/', i + 2);
    if (k === -1) throw new Error(`unclosed /* comment starting at line ${lineAt(text, i)}`);
    return k + 2;
  }
  return i;
}

/** The token starting at i: { t, end }. */
function readToken(text, i) {
  const c = text[i];
  if (c === "'") return { t: 'string', end: closingAt(text, i, i, "'", 'string literal') };
  if (c === '"' || c === '`') return { t: 'name', end: closingAt(text, i, i, c, 'quoted identifier') };
  if (c === '[') return { t: 'name', end: closingAt(text, i, i, ']', 'quoted identifier') };
  if ((c === 'x' || c === 'X') && text[i + 1] === "'") return { t: 'blob', end: closingAt(text, i, i + 1, "'", 'blob literal') };
  if (c === ';') return { t: 'semi', end: i + 1 };
  SQL_NUMBER.lastIndex = i;
  if (/[\d.]/.test(c) && SQL_NUMBER.test(text)) return { t: 'number', end: SQL_NUMBER.lastIndex };
  SQL_WORD.lastIndex = i;
  if (SQL_WORD.test(text)) return { t: 'word', end: SQL_WORD.lastIndex };
  const op = SQL_OPERATORS.find((o) => text.startsWith(o, i));
  return { t: 'op', end: i + (op ? op.length : 1) };
}

/**
 * Tokens of a SQL text, comments dropped: { t, v, gap }, gap when whitespace
 * or a comment came before it. Throws on an unclosed literal, identifier or comment. */
function sqlTokens(text) {
  const tokens = [];
  let i = 0;
  let gap = false;
  while (i < text.length) {
    const next = skipGap(text, i);
    if (next !== i) { i = next; gap = true; continue; }
    const { t, end } = readToken(text, i);
    tokens.push({ t, v: text.slice(i, end), gap });
    i = end;
    gap = false;
  }
  return tokens;
}

/** Statements of a SQL text: token lists cut on ';', empty ones dropped. */
function sqlStatements(text) {
  const out = [[]];
  for (const tok of sqlTokens(text)) {
    if (tok.t === 'semi') out.push([]);
    else out[out.length - 1].push(tok);
  }
  return out.filter((s) => s.length);
}

const isWord = (tok, ...words) => tok?.t === 'word' && words.includes(tok.v.toUpperCase());

/** Index after a [schema.]name at i, or -1. */
function skipName(toks, i) {
  const one = (j) => (toks[j] && (toks[j].t === 'word' || toks[j].t === 'name') ? j + 1 : -1);
  const j = one(i);
  if (j === -1) return -1;
  return toks[j]?.v === '.' ? one(j + 1) : j;
}

/** Index after the parenthesised group opening at i, or -1. */
function skipGroup(toks, i) {
  if (toks[i]?.v !== '(') return -1;
  let depth = 0;
  for (let j = i; j < toks.length; j += 1) {
    if (toks[j].t !== 'op') continue;
    if (toks[j].v === '(') depth += 1;
    if (toks[j].v === ')') depth -= 1;
    if (depth === 0) return j + 1;
  }
  return -1;
}

const balanced = (toks, from) => toks.slice(from).reduce((d, x) => (d < 0 ? d : d + (x.v === '(' && x.t === 'op') - (x.v === ')' && x.t === 'op')), 0) === 0;

function skipIfNotExists(toks, i) {
  return isWord(toks[i], 'IF') && isWord(toks[i + 1], 'NOT') && isWord(toks[i + 2], 'EXISTS') ? i + 3 : i;
}

/** What a statement is, in words: "DROP TABLE", "ALTER TABLE ... RENAME", "UPDATE". */
function statementKind(toks) {
  const head = toks[0]?.t === 'word' ? toks[0].v.toUpperCase() : toks[0]?.v || '';
  if (head === 'ALTER' && isWord(toks[1], 'TABLE')) {
    const after = skipName(toks, 2);
    return `ALTER TABLE ... ${after === -1 ? '' : toks[after]?.v.toUpperCase() || ''}`.trim();
  }
  if (head === 'CREATE' || head === 'DROP') return objectKind(toks, head);
  if ((head === 'INSERT' || head === 'REPLACE') && isWord(toks[1], 'OR') && toks[2]?.t === 'word') return `${head} OR ${toks[2].v.toUpperCase()}`;
  return head;
}

/** "CREATE UNIQUE INDEX", "DROP TABLE": the head and its words up to the object type. */
function objectKind(toks, head) {
  const words = [head];
  for (let j = 1; j < toks.length && j < 4 && toks[j].t === 'word'; j += 1) {
    const w = toks[j].v.toUpperCase();
    words.push(w);
    if (['TABLE', 'INDEX', 'VIEW', 'TRIGGER'].includes(w)) break;
  }
  return words.join(' ');
}

/** The table options a CREATE TABLE may end with, from j: null, or the token that is none. */
function trailingTableOption(toks, j) {
  while (j < toks.length) {
    if (toks[j].v === ',' || isWord(toks[j], 'STRICT')) j += 1;
    else if (isWord(toks[j], 'WITHOUT') && isWord(toks[j + 1], 'ROWID')) j += 2;
    else return toks[j].v;
  }
  return null;
}

/** CREATE TABLE [IF NOT EXISTS] name (...) [STRICT] [, WITHOUT ROWID]: null, or why not. */
function createTableReason(toks) {
  const name = skipName(toks, skipIfNotExists(toks, 2));
  if (name === -1) return 'CREATE TABLE without a readable table name';
  if (isWord(toks[name], 'AS')) return 'CREATE TABLE ... AS SELECT copies data';
  const j = skipGroup(toks, name);
  if (j === -1) return 'CREATE TABLE whose column list is not one balanced (...) group';
  const extra = trailingTableOption(toks, j);
  return extra === null ? null : `CREATE TABLE followed by "${extra}" after its column list`;
}

/** CREATE [UNIQUE] INDEX [IF NOT EXISTS] name ON table (...) [WHERE expr]: null, or why not. */
function createIndexReason(toks) {
  const name = skipName(toks, skipIfNotExists(toks, isWord(toks[1], 'UNIQUE') ? 3 : 2));
  if (name === -1 || !isWord(toks[name], 'ON')) return 'CREATE INDEX without "<name> ON <table>"';
  const table = skipName(toks, name + 1);
  const j = table === -1 ? -1 : skipGroup(toks, table);
  if (j === -1) return 'CREATE INDEX whose column list is not one balanced (...) group';
  if (j === toks.length) return null;
  if (isWord(toks[j], 'WHERE') && j + 1 < toks.length && balanced(toks, j + 1)) return null;
  return `CREATE INDEX followed by "${toks[j].v}" after its column list`;
}

/** ALTER TABLE name ADD [COLUMN] column-def: null, or why not. */
function alterAddReason(toks) {
  const name = skipName(toks, 2);
  if (name === -1 || !isWord(toks[name], 'ADD')) return `${statementKind(toks)} is not additive`;
  const col = isWord(toks[name + 1], 'COLUMN') ? name + 2 : name + 1;
  if (!toks[col] || (toks[col].t !== 'word' && toks[col].t !== 'name')) return 'ALTER TABLE ... ADD without a column name';
  if (!balanced(toks, col)) return 'ALTER TABLE ... ADD COLUMN whose definition has unbalanced parentheses';
  return null;
}

/** Whether the statement is INSERT OR IGNORE INTO d1_migrations (name) VALUES ('<own>'), token for token. */
function isOwnLedgerRow(toks, own) {
  if (!own || toks.length !== 12) return false;
  const words = [[0, 'INSERT'], [1, 'OR'], [2, 'IGNORE'], [3, 'INTO'], [4, 'D1_MIGRATIONS'], [6, 'NAME'], [8, 'VALUES']];
  const ops = [[5, '('], [7, ')'], [9, '('], [11, ')']];
  return words.every(([k, w]) => isWord(toks[k], w))
    && ops.every(([k, v]) => toks[k].t === 'op' && toks[k].v === v)
    && toks[10].t === 'string' && toks[10].v === `'${own}'`;
}

/** null when the statement only adds schema (or is the file's own ledger row), else the reason it does not. One shape per function. */
function nonAdditiveReason(toks, own) {
  if (isOwnLedgerRow(toks, own)) return null;
  if (isWord(toks[0], 'CREATE') && isWord(toks[1], 'TABLE')) return createTableReason(toks);
  if (isWord(toks[0], 'CREATE') && (isWord(toks[1], 'INDEX') || (isWord(toks[1], 'UNIQUE') && isWord(toks[2], 'INDEX')))) {
    return createIndexReason(toks);
  }
  if (isWord(toks[0], 'ALTER') && isWord(toks[1], 'TABLE')) return alterAddReason(toks);
  return `${statementKind(toks) || 'an unreadable statement'} is not additive`;
}

/** A statement as sent: its tokens, one space where the source had whitespace or a comment. */
const sqlOf = (toks) => toks.map((x, k) => (k && x.gap ? ` ${x.v}` : x.v)).join('');

const oneLine = (sql, max = 160) => (sql.length > max ? `${sql.slice(0, max)} ...` : sql);

/**
 * Whether a migration file only adds schema.
 * { additive, statements: [{ sql, kind }], offending: [{ n, of, sql, reason }] }
 * - every non-additive statement is named, numbered from 1. `sql` of a
 * statement is what would be sent: the source without its comments, each run
 * of whitespace one space. `name`, the file's own name, lets its ledger row
 * through; without it every INSERT waits.
 */
export function classifyMigration(text, { name = null } = {}) {
  let parsed;
  try {
    parsed = sqlStatements(text);
  } catch (err) {
    return { additive: false, statements: [], offending: [{ n: 0, of: 0, sql: '', reason: `the file cannot be read: ${err.message}` }] };
  }
  if (!parsed.length) {
    return { additive: false, statements: [], offending: [{ n: 0, of: 0, sql: '', reason: 'the file holds no statement' }] };
  }
  const statements = parsed.map((toks) => ({ sql: sqlOf(toks), kind: statementKind(toks), reason: nonAdditiveReason(toks, name) }));
  const offending = statements
    .map((s, k) => ({ n: k + 1, of: statements.length, sql: oneLine(s.sql), reason: s.reason }))
    .filter((s) => s.reason);
  return { additive: offending.length === 0, statements: statements.map(({ sql, kind }) => ({ sql, kind })), offending };
}


// ---- The plan (X3). The engine knows its schema is there by its
// ledger alone: a database without the ledger gets every file, unless the
// engine's tables are there already, which is refused (adopt the baseline
// first). A policy's files go to the policy's own ledger, after the
// engine's. A policy file never creates, alters, drops, indexes or puts a
// trigger on an engine table, nor writes one but by a plain or OR IGNORE
// insert into `labels`; it never names the engine's ledger, but in the one
// file the policy names as its adoption of the baseline, which may create
// that ledger if it is missing and record the engine's own files in it.

const FILE_NAME = /^\d{4}-[a-z0-9][a-z0-9-]*\.sql$/;
const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

const nameOf = (tok) => (tok.t === 'name' ? tok.v.slice(1, -1).replace(/""|``/g, (q) => q[0]) : tok.v).toLowerCase();
const isEngineTable = (name) => ENGINE_TABLES.includes(name) || name.startsWith('sqlite_') || name.startsWith('_cf_');

/** The object a [schema.]name at i names, lower case, or null. */
function objectAt(toks, i) {
  const end = skipName(toks, i);
  return end === -1 ? null : nameOf(toks[end - 1]);
}

/** Index after the words at i that are any of `words`. */
function skipWords(toks, i, ...words) {
  let j = i;
  while (isWord(toks[j], ...words)) j += 1;
  return j;
}

const skipIfExists = (toks, i) => (isWord(toks[i], 'IF') && isWord(toks[i + 1], 'EXISTS') ? i + 2 : i);

/**
 * Whether the statement creates the engine's ledger in the baseline's words:
 * CREATE TABLE IF NOT EXISTS [main.]<LEDGER> and the baseline's column list,
 * read as schemaShape reads a definition.
 */
function createsLedger(toks) {
  if (!isWord(toks[0], 'CREATE') || !isWord(toks[1], 'TABLE') || skipIfNotExists(toks, 2) !== 5) return false;
  const prefixed = toks[6]?.v === '.';
  if (prefixed && nameOf(toks[5]) !== 'main') return false;
  const rest = prefixed ? [...toks.slice(0, 5), { ...toks[7], gap: true }, ...toks.slice(8)] : toks;
  return normalized(sqlOf(rest)) === normalized(LEDGER_TABLE);
}

/** Whether the statement is INSERT OR IGNORE INTO <LEDGER> (name) VALUES ('<an engine file>'), token for token. */
function recordsEngineFile(toks) {
  if (toks.length !== 12) return false;
  const words = [[0, 'INSERT'], [1, 'OR'], [2, 'IGNORE'], [3, 'INTO'], [6, 'NAME'], [8, 'VALUES']];
  const ops = [[5, '('], [7, ')'], [9, '('], [11, ')']];
  return words.every(([k, w]) => isWord(toks[k], w)) && nameOf(toks[4]) === LEDGER
    && ops.every(([k, v]) => toks[k].t === 'op' && toks[k].v === v)
    && toks[10].t === 'string' && MIGRATIONS.includes(toks[10].v.slice(1, -1));
}

/** CREATE TABLE, INDEX or TRIGGER on an engine table: why, or null. */
function createTouch(toks, names) {
  const kind = skipWords(toks, 1, 'TEMP', 'TEMPORARY', 'UNIQUE', 'VIRTUAL');
  const at = skipIfNotExists(toks, kind + 1);
  const object = objectAt(toks, at);
  if (isWord(toks[kind], 'TABLE') && object && isEngineTable(object)) return `creates the engine's table ${object}`;
  const on = isWord(toks[kind], 'INDEX') ? skipName(toks, at) : -1;
  const table = on !== -1 && isWord(toks[on], 'ON') ? objectAt(toks, on + 1) : null;
  if (table && isEngineTable(table)) return `indexes the engine's table ${table}`;
  const engine = isWord(toks[kind], 'TRIGGER') ? [...new Set(names.filter(isEngineTable))] : [];
  return engine.length ? `holds a trigger that names the engine's ${engine.join(', ')}` : null;
}

/** DROP of an engine table or index: why, or null. */
function dropTouch(toks) {
  const object = objectAt(toks, skipIfExists(toks, 2));
  if (!object) return null;
  if (isWord(toks[1], 'TABLE') && isEngineTable(object)) return `drops the engine's table ${object}`;
  if (isWord(toks[1], 'INDEX') && ENGINE_INDEXES.includes(object)) return `drops the engine's index ${object}`;
  return null;
}

/** ALTER TABLE of an engine table, or renaming one to an engine table's name: why, or null. */
function alterTouch(toks) {
  const end = skipName(toks, 2);
  const renamed = end !== -1 && isWord(toks[end], 'RENAME') && isWord(toks[end + 1], 'TO') ? objectAt(toks, end + 2) : null;
  const engine = [objectAt(toks, 2), renamed].find((t) => t && isEngineTable(t));
  return engine ? `alters the engine's table ${engine}` : null;
}

/** Why a policy's statement touches the engine's schema or rows (X3), or null. */
function engineTouch(toks, adopting) {
  if (adopting && (createsLedger(toks) || recordsEngineFile(toks))) return null;
  const names = toks.filter((tok) => tok.t === 'word' || tok.t === 'name').map(nameOf);
  if (names.includes(LEDGER)) return `names the engine's ledger ${LEDGER}`;
  const head = toks[0]?.t === 'word' ? toks[0].v.toUpperCase() : '';
  if (head === 'ATTACH' || head === 'DETACH') return `${head}es a database`;
  if (head === 'CREATE') return createTouch(toks, names);
  if (head === 'DROP') return dropTouch(toks);
  if (head === 'ALTER') return alterTouch(toks);
  // Any other statement is a read or a write of the policy's own tables, or it is refused.
  const info = statementOf(sqlOf(toks));
  if (info.kind === 'read' || info.kind === 'policy') return null;
  return info.kind === 'engine' ? `writes the engine's ${info.tables.join(', ')}` : `is no statement a policy's file may hold (${info.kind})`;
}

/** The pending files of one ledger, with what refuses them. */
function planLedger({ ledger, files, applied, known, adopt, policy }, refusals) {
  const done = new Set(applied ?? []);
  const items = [];
  const names = files.map((f) => f?.name);
  if (names.some((n) => typeof n !== 'string' || !FILE_NAME.test(n))) {
    refusals.push(`${ledger}: a file is not named NNNN-lower-case-words.sql (${names.filter((n) => !FILE_NAME.test(String(n))).join(', ')})`);
    return items;
  }
  if (names.join('\n') !== [...names].sort().join('\n') || new Set(names).size !== names.length) {
    refusals.push(`${ledger}: the files are not given once each, in name order`);
    return items;
  }
  if (known) {
    const strange = [...names, ...done].filter((n) => !known.includes(n));
    if (strange.length) refusals.push(`${ledger}: ${[...new Set(strange)].join(', ')} is not a file of this package; a later version may have written it`);
  }
  for (const { name, text } of files) {
    if (done.has(name)) continue;
    let parsed;
    try {
      parsed = sqlStatements(String(text));
    } catch (e) {
      refusals.push(`${ledger}: ${name} cannot be read: ${e.message}`);
      continue;
    }
    const c = classifyMigration(String(text), { name: policy ? name : null });
    if (policy) {
      const adopting = name === adopt;
      const touch = parsed.map((toks, k) => ({ n: k + 1, why: engineTouch(toks, adopting) })).find((t) => t.why);
      if (touch) {
        refusals.push(`${ledger}: ${name}, statement ${touch.n}, ${touch.why}: a policy's file keeps to its own tables, and inserts into labels at most (X3)`);
        continue;
      }
    }
    items.push({ ledger, name, additive: c.additive, statements: [...c.statements.map((s) => s.sql), `INSERT OR IGNORE INTO ${ledger} (name) VALUES ('${name}')`] });
  }
  return items;
}

/**
 * What a database still needs: { apply: [{ ledger, name, additive,
 * statements }], refusals: [text] }, the engine's files first, then the
 * policy's, each item's statements ending with its ledger row, to be sent
 * as one batch. Any refusal empties `apply`, so nothing runs out of order.
 *
 *   applied  { [ledger]: names recorded }; a ledger absent or null is not there
 *   engine   [{ name, text }]: the engine's files, MIGRATIONS read
 *   policy   { ledger, adopt, files: [{ name, text }] }: the policy's
 *            `migrations` and its files' text; adopt, when given, names its
 *            adoption of the engine's baseline
 *   tables   the tables the database holds: with the engine's ledger absent,
 *            any engine table among them refuses the plan
 */
export function planMigrations({ applied = {}, engine = [], policy = null, tables = [] } = {}) {
  const refusals = [];
  const engineApplied = applied[LEDGER];
  if (engineApplied == null) {
    const there = tables.map((t) => String(t).toLowerCase()).filter((t) => ENGINE_TABLES.includes(t));
    if (there.length) refusals.push(`${LEDGER} is not there, but the engine's tables are (${there.join(', ')}): adopt the baseline first, by a file of the policy's own ledger that records it`);
  }
  const apply = planLedger({ ledger: LEDGER, files: engine, applied: engineApplied, known: MIGRATIONS }, refusals);
  if (policy) {
    const { ledger, adopt = null, files = [] } = policy;
    if (typeof ledger !== 'string' || !IDENTIFIER.test(ledger) || isEngineTable(ledger)) {
      refusals.push(`the policy's ledger ${JSON.stringify(ledger ?? null)} is a table name of its own, no engine table`);
    } else {
      apply.push(...planLedger({ ledger, files, applied: applied[ledger], adopt, policy: true }, refusals));
    }
  }
  return refusals.length ? { apply: [], refusals } : { apply, refusals };
}

// ---- The schema's shape: sqlite_master as SQLite keeps it, each definition
// as written but for what differs between a migration and a baseline and
// means nothing: comments, the quotes around a renamed table's name,
// IF NOT EXISTS and runs of whitespace (CRLF line ends among them). SQLite's
// own objects (sqlite_*) and D1's (_cf_*) are left out.

const normalized = (sql) => String(sql)
  .replace(/--[^\n]*/g, '')
  .replace(/"(\w+)"/g, '$1')
  .replace(/\s+/g, ' ')
  .replace(/\s*([(),])\s*/g, '$1')
  .replace(/IF NOT EXISTS /gi, '')
  .trim();

/** { "<type> <name>": normalised definition }, by type then name, of a database read as D1 reads (prepare().all()). */
export async function schemaShape(db) {
  const { results } = await db.prepare('SELECT type, name, sql FROM sqlite_master').all();
  const own = results.filter((r) => !/^(sqlite_|_cf_)/.test(r.name))
    .sort((a, b) => (a.type === b.type ? (a.name < b.name ? -1 : 1) : (a.type < b.type ? -1 : 1)));
  return Object.fromEntries(own.map((r) => [`${r.type} ${r.name}`, normalized(r.sql)]));
}
