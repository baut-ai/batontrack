/**
 * A write's batch, and what a policy may add to it. The engine's statements go in as the operations make them.
 * A policy reaches the database through `state.db`, which reads only: each
 * statement it prepares is read for the tables it writes, and runs only if
 * it writes none. Its own writes go into the batch by `b.add`, which takes a
 * statement on the policy's own tables, or an insert into `labels` (X3), and
 * refuses one on any other engine table; an engine row is written by the
 * helpers below, each with its event (V2), or on an issue an event of the
 * same batch names.
 */
import { RESOLUTIONS, STATUSES } from './domain/vocab.js';
import { ENGINE_TABLES } from './schema.js';
import {
  copyComment, insertComment, insertEvent, insertEventOfNew, setChecklistState, setItemKeyAt, setItemKeyOf, touchIssue, updateIssue,
} from './queries/writes.js';

const CHECKLIST_STATES = ['todo', 'done', 'waived'];

/** The mark that closes each quote: a string's, and a name's of three kinds. */
const CLOSERS = { "'": "'", '"': '"', '[': ']', '\x60': '\x60' };

/** Where the quote opened at `i` closes (a doubled mark is one of its characters, but in a bracket), or -1 when it never does. */
function closeOf(s, i) {
  const close = CLOSERS[s[i]];
  for (let j = i + 1; ;) {
    const k = s.indexOf(close, j);
    if (k < 0 || close === ']' || s[k + 1] !== close) return k;
    j = k + 2;
  }
}

/**
 * The SQL read once, left to right, as SQLite reads it: a string literal
 * becomes '', a quoted name "name" with word characters alone left in it,
 * a comment a space; so a quote, a comment mark or a keyword inside any of
 * them names nothing. Null when a quote or a block comment is left open:
 * the engine reads no such statement.
 */
function bare(sql) {
  const s = String(sql);
  let out = '';
  for (let i = 0; i < s.length;) {
    if (s.startsWith('--', i)) {
      const end = s.indexOf('\n', i);
      out += ' ';
      if (end < 0) break;
      i = end;
    } else if (s.startsWith('/*', i)) {
      const end = s.indexOf('*/', i + 2);
      if (end < 0) return null;
      out += ' ';
      i = end + 2;
    } else if (Object.hasOwn(CLOSERS, s[i])) {
      const end = closeOf(s, i);
      if (end < 0) return null;
      out += s[i] === "'" ? "''" : `"${s.slice(i + 1, end).replace(/\W/g, '_')}"`;
      i = end + 1;
    } else {
      out += s[i];
      i += 1;
    }
  }
  return out;
}

/**
 * Each kind of write and where it names its table, in the SQL bare() gives:
 * group 1 a conflict clause, group 2 the table, quoted or not, a schema
 * before it or not. Built where it is read: a Worker that imports none of it
 * bundles none of it.
 */
const WRITES = /* @__PURE__ */ (() => {
  const NAME = String.raw`(?:(?:"\w*"|\w+)\s*\.\s*)?("\w*"|\w+)`;
  return [
    ['insert', new RegExp(String.raw`\bINSERT\s+(?:OR\s+(\w+)\s+)?INTO\s+${NAME}`, 'gi')],
    ['replace', new RegExp(String.raw`\bREPLACE\s+INTO\s+()${NAME}`, 'gi')],
    ['update', new RegExp(String.raw`(?<!\bDO\s+)\bUPDATE\s+(?:OR\s+(\w+)\s+)?${NAME}`, 'gi')],
    ['delete', new RegExp(String.raw`\bDELETE\s+FROM\s+()${NAME}`, 'gi')],
  ];
})();
const SCHEMA = /\b(CREATE|DROP|ALTER|ATTACH|DETACH|PRAGMA|VACUUM|REINDEX|ANALYZE)\b/i;

const unquote = (name) => name.replace(/^"|"$/g, '').toLowerCase();
const isEngine = (table) => ENGINE_TABLES.includes(table) || table.startsWith('sqlite_') || table.startsWith('_cf_');
/** X3: a policy inserts rows of its own into `labels`, plain or OR IGNORE; it never replaces, changes (an upsert among them) or deletes one. */
const labelInsert = (w, upsert) => w.table === 'labels' && w.verb === 'insert' && ['', 'ignore'].includes(w.or) && !upsert;

/**
 * What one statement does, read from its SQL: { kind, tables }. `read`
 * writes nothing; `policy` writes the policy's own tables (or inserts into
 * `labels`); `engine` writes an engine table; `schema` changes the schema;
 * `many` is more than one statement; `unclosed` leaves a quote or a block
 * comment open; `unknown` is none the engine can read.
 */
export function statementOf(sql) {
  const read = bare(sql);
  if (read === null) return { kind: 'unclosed', tables: [] };
  const text = read.trim().replace(/;\s*$/, '');
  // A schema word counts where SQLite reads one, outside a quoted name: "drop" or [analyze] names a column.
  if (SCHEMA.test(text.replace(/"\w*"/g, '""'))) return { kind: 'schema', tables: [] };
  if (text.includes(';')) return { kind: 'many', tables: [] };
  const writes = WRITES.flatMap(([verb, re]) => [...text.matchAll(re)].map((m) => ({ verb, or: (m[1] ?? '').toLowerCase(), table: unquote(m[2]) })));
  if (!writes.length) return { kind: /^(SELECT|WITH|VALUES)\b/i.test(text) ? 'read' : 'unknown', tables: [] };
  const upsert = /\bON\s+CONFLICT\b/i.test(text);
  const engine = writes.filter((w) => isEngine(w.table) && !labelInsert(w, upsert)).map((w) => w.table);
  return engine.length ? { kind: 'engine', tables: [...new Set(engine)] } : { kind: 'policy', tables: [...new Set(writes.map((w) => w.table))] };
}

const what = ({ kind, tables }) => ({
  engine: `writes the engine's ${tables.join(', ')}`,
  policy: `writes ${tables.join(', ')}`,
  schema: 'changes the schema',
  many: 'is more than one statement',
  unclosed: 'leaves a quote or a comment open',
  unknown: 'is no statement the engine can read',
})[kind];

/** The statements a policy prepared with `state.db`: wrapper -> { st, info }. */
const prepared = new WeakMap();

/**
 * `db` for a policy's rules (`state.db`): it prepares and binds as D1 does,
 * and runs a statement, alone or in a batch, only if it writes nothing. A
 * policy's write is a statement it hands `b.add`, sent with the write's
 * batch or not at all, so a dry run writes nothing.
 */
export function readOnly(db) {
  const reading = (info, run) => {
    if (info.kind !== 'read') throw new TypeError(`state.db reads only: this statement ${what(info)}; a policy's write goes in the batch (X2).`);
    return run();
  };
  const wrap = (st, info) => {
    const w = Object.freeze({
      bind: (...values) => wrap(st.bind(...values), info),
      first: (...a) => reading(info, () => st.first(...a)),
      all: (...a) => reading(info, () => st.all(...a)),
      run: (...a) => reading(info, () => st.run(...a)),
      raw: (...a) => reading(info, () => st.raw(...a)),
    });
    prepared.set(w, { st, info });
    return w;
  };
  return Object.freeze({
    prepare: (sql) => wrap(db.prepare(sql), statementOf(sql)),
    batch: (list) => db.batch(list.map((w) => {
      const p = prepared.get(w);
      if (!p) throw new TypeError('state.db batches the statements it prepared.');
      return reading(p.info, () => p.st);
    })),
    exec() { throw new TypeError('state.db reads only: exec runs SQL the engine does not read.'); },
  });
}

/** The statements of one write, and which of them are events. */
export function writeBatch(db) {
  const statements = [];
  const events = [];
  const recorded = new Set();
  const rows = new Set();
  return {
    statements,
    events,
    /** The issues an event of this batch names. */
    recorded,
    /** The checklist rows this batch inserts, as `<key> <position>`. */
    rows,
    add(st) { statements.push(st); },
    /** A statement inserting the checklist row of `key` at `position`. */
    row(st, key, position) {
      statements.push(st);
      rows.add(`${key} ${position}`);
    },
    event(e) { events.push(statements.length); statements.push(insertEvent(db, e)); recorded.add(e.key); },
    eventOfNew(e, ...of) { events.push(statements.length); statements.push(insertEventOfNew(db, e, ...of)); recorded.add(e.key); },
    first(st) {
      statements.unshift(st);
      events.forEach((_, i) => { events[i] += 1; });
    },
  };
}

/**
 * What the policy's `write` adds to the batch `b` (X2), and `settle()`, which
 * the pipeline calls once the batch is whole. A fault of the policy is a
 * TypeError naming it, before anything is sent; `move`, `checklistState`,
 * `itemKey` and `copyComment` read what they change, so they answer promises:
 *
 *   add(st)            a statement `state.db` prepared on the policy's own tables
 *   event(e)           an event { actor, kind, key, field, item, from, to } of the call's
 *                      actor, or of a service actor, at the write's time
 *   comment(c)         a comment { key, author, body } of either, with its event
 *   move(m)            an open issue's status { key, from, to, resolution, actor }, by a
 *                      service actor; `from` its status as read, a resolution with Done only
 *   checklistState(c)  a checklist row's state { key, item, from, to, actor }, by a
 *                      service actor; the row the issue's, `from` its state as read
 *   itemKey(k)         a checklist row's item key { key, item, from, to, actor }, with its
 *                      event, the row the issue's, `from` its key as read; or
 *                      { key, position, to } on a row this batch inserts
 *   touch(key)         an issue's updated_at
 *   copyComment(c)     the comment `from`, of an issue the batch names, carried onto
 *                      { key }, its author and body as written
 *
 * touch and copyComment change an issue an event of the whole batch must
 * name (V2), and the comment copyComment carries is one of such an issue.
 */
export function effectsOf(b, { db, at, actor, actors }) {
  const pending = [];
  const service = (who, of) => {
    if (actors(who)?.type !== 'service') throw new TypeError(`${of} is written by a service actor the policy declares; ${who} is none.`);
  };
  const oursOr = (who, of) => {
    if (who !== actor) service(who, of);
  };
  /** `key` must carry an event of the whole batch, or the write is refused with `why`. */
  const named = (key, why) => pending.push([key, why]);
  const inflight = [];
  let closed = false;
  const opened = (of) => {
    if (closed) throw new TypeError(`${of} came after the write's batch was made: the policy's write awaits what it adds.`);
  };
  /**
   * A helper that reads what it changes. The policy gets its promise, and
   * sees a fault if it awaits it; settle() waits for its outcome, held here
   * at once, so a fault refuses the write there, awaited by the policy or
   * not, and never surfaces as a rejection nobody handled.
   */
  const reading = (of, f) => (arg) => {
    opened(of);
    const p = f(arg);
    inflight.push(p.then(() => null, (fault) => ({ fault })));
    return p;
  };
  return Object.freeze({
    at,
    add(st) {
      opened('a statement');
      const p = prepared.get(st);
      if (!p) throw new TypeError('b.add takes a statement the policy prepared with state.db.');
      if (p.info.kind !== 'policy') {
        throw new TypeError(`b.add takes a write of the policy's own tables; this statement ${p.info.kind === 'read' ? 'writes nothing' : what(p.info)}: an engine row is written by a helper, with its event (V2).`);
      }
      b.add(p.st);
    },
    event({ actor: by, kind, key, field, item, from, to }) {
      opened('an event');
      oursOr(by, `an event of ${kind}`);
      b.event({ at, actor: by, kind, key, field, item, from, to });
    },
    comment({ key, author, body }) {
      opened('a comment');
      oursOr(author, 'a comment');
      if (typeof body !== 'string' || !body.trim()) throw new TypeError('a comment has a body.');
      b.add(insertComment(db, { key, author, body, created_at: at }));
      b.eventOfNew({ at, actor: author, kind: 'comment', key }, 'last_comment');
    },
    move: reading('a move', async ({ key, from, to, resolution = null, actor: by }) => {
      service(by, 'a move');
      if (!STATUSES.includes(to)) throw new TypeError(`a move goes to a status, one of ${STATUSES.join(', ')}; ${JSON.stringify(to)} is none.`);
      const done = to === 'Done';
      if (done && !RESOLUTIONS.includes(resolution)) throw new TypeError(`a move to Done takes a resolution, ${RESOLUTIONS.join(' or ')}; ${JSON.stringify(resolution)} is none.`);
      if (!done && resolution !== null) throw new TypeError(`a move to ${to} takes no resolution; it was given ${JSON.stringify(resolution)}.`);
      if (from === 'Done') throw new TypeError(`a move of the policy's moves an open issue; ${key} is Done.`);
      const row = await db.prepare('SELECT status FROM issues WHERE key = ?').bind(key).first();
      if (!row || row.status !== from) throw new TypeError(`a move from ${from} finds ${key} ${row ? `in ${row.status}` : 'missing'}.`);
      b.add(updateIssue(db, key, done ? { status: to, resolution, resolved_at: at } : { status: to }, at));
      b.event({ at, actor: by, kind: 'status', key, from, to });
      if (done) b.event({ at, actor: by, kind: 'status', key, field: 'resolution', from: null, to: resolution });
    }),
    checklistState: reading("a checklist row's state", async ({ key, item, from, to, actor: by }) => {
      service(by, 'a checklist row\'s state');
      if (!CHECKLIST_STATES.includes(to)) throw new TypeError(`a checklist row's state is ${CHECKLIST_STATES.join(', ')}; ${JSON.stringify(to)} is none.`);
      const row = await db.prepare('SELECT c.state, i.key FROM checklist_items c JOIN issues i ON i.id = c.issue_id WHERE c.id = ?').bind(item).first();
      if (!row || row.key !== key || row.state !== from) {
        throw new TypeError(`checklist row ${item} ${row ? `is ${row.key}'s, in ${row.state}` : 'is missing'}; the move names ${key}, from ${from}.`);
      }
      b.add(setChecklistState(db, item, to, by, at));
      b.event({ at, actor: by, kind: 'checklist_set', key, item, from, to });
    }),
    itemKey: reading('an item key', async ({ key, item, position, from = null, to, actor: by }) => {
      if (typeof to !== 'string' || !to) throw new TypeError('an item key is a string.');
      if (position !== undefined) {
        if (!b.rows.has(`${key} ${position}`)) throw new TypeError(`an item key by position keys a row this batch inserts; ${key} gets no row ${position} in it.`);
        b.add(setItemKeyAt(db, key, position, to));
        return;
      }
      oursOr(by, 'an item key');
      const row = await db.prepare('SELECT c.item_key, i.key FROM checklist_items c JOIN issues i ON i.id = c.issue_id WHERE c.id = ?').bind(item).first();
      if (!row || row.key !== key || (row.item_key ?? null) !== from) {
        throw new TypeError(`checklist row ${item} ${row ? `is ${row.key}'s, keyed ${row.item_key ?? 'none'}` : 'is missing'}; the key names ${key}, from ${from ?? 'none'}.`);
      }
      b.add(setItemKeyOf(db, key, item, to));
      b.event({ at, actor: by, kind: 'checklist_edit', key, item, field: 'item_key', from, to });
    }),
    touch(key) {
      opened('a touch');
      b.add(touchIssue(db, key, at));
      named(key, `a touch changes ${key}, which no event of this write names (V2).`);
    },
    copyComment: reading('a comment carried over', async ({ key, from }) => {
      const source = await db.prepare('SELECT i.key FROM comments c JOIN issues i ON i.id = c.issue_id WHERE c.id = ?').bind(from).first();
      if (!source) throw new TypeError(`comment ${from} is missing: a comment carried over is one the tracker holds.`);
      b.add(copyComment(db, key, from, at));
      named(key, `a comment carried over changes ${key}, which no event of this write names (V2).`);
      named(source.key, `comment ${from}, carried over, is ${source.key}'s, which no event of this write names: a comment is carried from an issue the write changes.`);
    }),
    /** Called by the pipeline with the batch whole: what the helpers read is done, and each issue named above carries an event of it. */
    async settle() {
      const failed = (await Promise.all(inflight)).find(Boolean);
      closed = true;
      if (failed) throw failed.fault;
      for (const [key, why] of pending) if (!b.recorded.has(key)) throw new TypeError(why);
    },
  });
}
