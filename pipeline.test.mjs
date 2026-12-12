// The write pipeline: its steps in order, the policy's
// hooks at theirs, base rules held or replaced, one batch or nothing. The
// participants are neutral: alice a human owner, bob an agent member, vic a
// human viewer; the database a stand-in that keeps what it was sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Refusal } from './domain/refusal.js';
import { definePolicy } from './policy.js';
import { eventIdsOf, runWrite } from './pipeline.js';
import { writeBatch } from './batch.js';

const PEOPLE = { alice: { type: 'human', level: 'owner' }, bob: { type: 'agent', level: 'member' }, vic: { type: 'human', level: 'viewer' } };
const actors = (id) => PEOPLE[id] ?? null;

/** A database that prepares statements as plain records and keeps every batch it is sent. */
function fakeDb() {
  const sent = [];
  return {
    sent,
    prepare: (sql) => ({ bind: (...params) => ({ sql, params }) }),
    async batch(statements) {
      sent.push(statements);
      return statements.map((_, i) => ({ results: [{ id: 100 + i }] }));
    },
  };
}

const quiet = { args: () => {}, load: () => {} };

/** A context over a policy of `rules`, and the trace its steps leave. */
function world(rules = {}, extra = {}) {
  const trace = [];
  const db = fakeDb();
  const policy = definePolicy({ api: '1.0', actors, rules, ...extra });
  return { trace, db, ctx: { db, now: () => '2026-01-01T00:00:00Z', policy, expand: async (key) => ({ key, read: true }) } };
}

/** An operation's steps that trace themselves and write one change with its event. */
const steps = (trace, over = {}) => ({
  async load(op, s) { trace.push('load'); s.key = 't1'; },
  prepare() { trace.push('prepare'); },
  write(op, s, b) {
    trace.push('write');
    b.add({ sql: 'UPDATE issues' });
    b.event({ at: '2026-01-01T00:00:00Z', actor: op.actor, kind: 'comment', key: s.key });
  },
  ...over,
});

const comment = (actor, args = {}) => ({ name: 'comment.add', actor, args: { key: 't1', body: 'x', ...args } });

test('the steps run in the decision\'s order, the policy\'s hooks each at its place', async () => {
  const { trace, ctx, db } = world({
    args: (op, s) => { trace.push('policy.args'); return { ...s.args, seen: true }; },
    load: (op, s) => { trace.push(`policy.load ${s.key} ${s.args.seen}`); },
    replace: { B2: () => trace.push('B2'), B3: () => trace.push('B3'), B4: () => trace.push('B4') },
    check: [() => trace.push('check 1'), () => trace.push('check 2')],
  });
  const out = await runWrite(ctx, comment('bob'), steps(trace));
  assert.deepEqual(trace, ['policy.args', 'load', 'policy.load t1 true', 'B2', 'B3', 'B4', 'prepare', 'check 1', 'check 2', 'write']);
  assert.deepEqual(out, { ok: true, key: 't1', event_ids: [101] });
  assert.equal(db.sent.length, 1, 'one batch');
  assert.equal(db.sent[0].length, 2);
});

test('R0 comes first, before the policy normalises anything; an operation that reads its key first runs it itself', async () => {
  const { trace, ctx } = world({ args: () => { trace.push('policy.args'); } });
  await assert.rejects(runWrite(ctx, comment('bob', { author: 'alice' }), steps(trace)), (e) => e.rule === 'R0');
  assert.deepEqual(trace, []);
  const own = world();
  const out = await runWrite(own.ctx, comment('bob', { by: 'alice' }), steps(own.trace, { args: () => own.trace.push('own args') }));
  assert.equal(out.ok, true, 'the operation took R0 on itself');
  assert.deepEqual(own.trace, ['own args', 'load', 'prepare', 'write']);
});

test('a refusal anywhere sends nothing and leaves the pipeline as it was thrown', async () => {
  const mine = new Refusal('Q7', 'quiet-hours', 'Not before nine.');
  for (const at of ['args', 'load', 'B4', 'check', 'prepare', 'write']) {
    const throwIt = () => { throw mine; };
    const { ctx, db, trace } = world({
      ...(at === 'args' ? { args: throwIt } : {}), ...(at === 'load' ? { load: throwIt } : {}),
      ...(at === 'B4' ? { replace: { B4: throwIt } } : {}), ...(at === 'check' ? { check: [throwIt] } : {}),
    });
    const own = steps(trace, at === 'prepare' ? { prepare: throwIt } : at === 'write' ? { write(op, s, b) { b.add({}); throwIt(); } } : {});
    await assert.rejects(runWrite(ctx, comment('bob'), own), (e) => e === mine, at);
    assert.deepEqual(db.sent, [], `nothing sent when ${at} refuses`);
  }
});

test('B2-B4 replaced run in place of the base; B1 and V5 are held whatever the policy replaces', async () => {
  const base = world();
  await assert.rejects(runWrite(base.ctx, comment('nobody'), steps(base.trace)), (e) => e.rule === 'B4');
  const lax = world({ replace: { B4: () => {} } });
  assert.equal((await runWrite(lax.ctx, comment('nobody'), steps(lax.trace))).ok, true, 'the policy\'s B4 lets its own actor write');
  await assert.rejects(runWrite(lax.ctx, comment('vic'), steps(lax.trace)), (e) => e.rule === 'V5', 'no policy lets a viewer write');
  const create = { name: 'task.create', actor: 'bob', args: { assignee: 'bob' } };
  await assert.rejects(runWrite(lax.ctx, create, steps(lax.trace)), (e) => e.rule === 'B1' && e.ruleName === 'reviewer-at-creation');
});

test('a rule the policy states inline waits for its checks, and still runs after them', async () => {
  const create = (args) => ({ name: 'task.create', actor: 'bob', args });
  const mine = new Refusal('C9', 'summary-first', 'A task is named first.');
  const refuseUnnamed = (op, s) => { if (!s.args.summary) throw mine; };
  const before = world({ check: [refuseUnnamed] });
  await assert.rejects(runWrite(before.ctx, create({}), steps(before.trace)), (e) => e.rule === 'B1', 'B1 before the checks');
  const inline = world({ check: [refuseUnnamed], inline: ['B1'] });
  await assert.rejects(runWrite(inline.ctx, create({}), steps(inline.trace)), (e) => e === mine, 'the policy\'s own refusal first');
  await assert.rejects(runWrite(inline.ctx, create({ summary: 'S', assignee: 'bob' }), steps(inline.trace)), (e) => e.rule === 'B1',
    'B1 still refuses what the checks let through');
  const seen = [];
  const replaced = world({ replace: { B2: () => { seen.push('my B2'); } }, inline: ['B2'], check: [() => { seen.push('check'); }] });
  const s = await runWrite(replaced.ctx, { name: 'task.reviewer', actor: 'bob', args: { key: 't1', reviewer: 'alice' } }, steps(replaced.trace, {
    write(op, own, b) { b.add({}); b.event({}); seen.push('write'); },
  }));
  assert.equal(s.ok, true);
  assert.deepEqual(seen, ['check', 'my B2', 'write'], 'an inline replacement runs after the checks');
});

test('a load that answers ends the write there: nothing checked, nothing sent', async () => {
  const { ctx, db, trace } = world({ check: [() => trace.push('check')] });
  const out = await runWrite(ctx, comment('bob'), steps(trace, { load: () => ({ ok: true, key: 't1', event_ids: [], unchanged: true }) }));
  assert.deepEqual(out, { ok: true, key: 't1', event_ids: [], unchanged: true });
  assert.deepEqual([trace, db.sent], [[], []]);
});

test('nothing to write answers unchanged, a dry run stops before the batch, return issue reads it back', async () => {
  const { ctx, db, trace } = world();
  assert.deepEqual(await runWrite(ctx, comment('bob'), steps(trace, { write: () => {} })), { ok: true, key: 't1', event_ids: [], unchanged: true });
  assert.deepEqual(await runWrite(ctx, comment('bob', { dry_run: true }), steps(trace)), { ok: true, dry_run: true, key: 't1' });
  assert.deepEqual(db.sent, []);
  const out = await runWrite(ctx, comment('bob', { return: 'issue' }), steps(trace));
  assert.deepEqual(out, { ok: true, key: 't1', event_ids: [101], issue: { key: 't1', read: true } });
  const custom = await runWrite(ctx, comment('bob', { dry_run: true }), steps(trace, { dry: () => ({ mine: true }) }));
  assert.deepEqual(custom, { mine: true });
});

test('V2: a change sent without its event is a fault of the operation, not a refusal; an ack carries none', async () => {
  const { ctx, db, trace } = world();
  const noEvent = steps(trace, { write: (op, s, b) => b.add({ sql: 'UPDATE issues' }) });
  await assert.rejects(runWrite(ctx, comment('bob'), noEvent), (e) => !(e instanceof Refusal) && /no event: every change carries its event \(V2\)/.test(e.message));
  const ack = await runWrite(ctx, { name: 'comment.ack', actor: 'bob', args: { ids: [1] } }, noEvent);
  assert.equal(ack.ok, true);
  assert.equal(db.sent.length, 1);
});

test('the pipeline takes a policy definePolicy built and a write it knows', async () => {
  const { ctx, trace } = world();
  await assert.rejects(runWrite({ ...ctx, policy: { ...ctx.policy } }, comment('bob'), steps(trace)), /takes the policy definePolicy returned/);
  await assert.rejects(runWrite(ctx, { name: 'issue.delete', actor: 'bob', args: {} }, steps(trace)), /issue.delete is no write of the pipeline/);
});

test('the batch builder counts its events, a first statement included, and the answer reads their ids', () => {
  const db = fakeDb();
  const b = writeBatch(db);
  b.add({ sql: 'a' });
  b.event({ kind: 'x' });
  b.eventOfNew({ kind: 'y' }, 'last_comment');
  b.first({ sql: 'first' });
  assert.deepEqual(b.events, [2, 3]);
  assert.deepEqual(eventIdsOf([{}, {}, { results: [{ id: 7 }] }, { results: [{ id: 8 }] }], b), [7, 8]);
});

test('step 6: the plan, the statements, the policy\'s write, the closing statements; the plan frozen, the policy\'s write in the same batch', async () => {
  const { trace, ctx, db } = world({}, {
    write(op, s, b) {
      trace.push(`policy.write ${s.key} ${s.at}`);
      b.add(s.db.prepare('INSERT INTO mine (x) VALUES (1)').bind());
    },
  });
  let plan;
  const out = await runWrite(ctx, comment('bob'), steps(trace, {
    plan(op, own) { trace.push('plan'); return { body: own.args.body, nested: { list: [1] } }; },
    write(op, own, b) {
      trace.push('write');
      plan = own.plan;
      b.add({ sql: 'UPDATE issues' });
      b.event({ at: own.at, actor: op.actor, kind: 'comment', key: own.key });
    },
    after(op, own, b) { trace.push('after'); b.add({ sql: 'UPDATE issues SET updated_at' }); },
  }));
  assert.deepEqual(trace, ['load', 'prepare', 'plan', 'write', 'policy.write t1 2026-01-01T00:00:00Z', 'after']);
  assert.ok(Object.isFrozen(plan) && Object.isFrozen(plan.nested.list), 'the plan, and everything in it, frozen');
  assert.deepEqual(db.sent[0].map((st) => st.sql.split(' (')[0]), ['UPDATE issues', 'INSERT INTO events', 'INSERT INTO mine', 'UPDATE issues SET updated_at']);
  assert.deepEqual(out.event_ids, [101]);
});

test('the base rules read the operation\'s own record: a policy that rewrites or empties its copies changes nothing they check or the write reads', async () => {
  const seen = {};
  const { ctx } = world({
    load(op, s) { s.args.assignee = 'bob'; s.args = { assignee: 'alice' }; s.rows.length = 0; s.rows = []; },
    check: [(op, s) => { s.issue.kind = 'epic'; seen.state = s; }],
    inline: ['B1'],
  });
  const create = (args) => ({ name: 'task.create', actor: 'bob', args });
  const own = {
    load(op, o) { o.rows = [1, 2]; o.issue = { kind: 'task' }; },
    write(op, o, b) {
      seen.own = { args: o.args, rows: o.rows, kind: o.issue.kind };
      b.add({});
      b.event({});
    },
  };
  await assert.rejects(runWrite(ctx, create({ assignee: 'vic', reviewer: 'alice' }), own), (e) => e.rule === 'B1' && /assignee vic is not/.test(e.text),
    'B1 refuses the call\'s assignee, whatever the policy left in its state');
  await runWrite(ctx, create({ assignee: 'bob', reviewer: 'alice' }), own);
  assert.deepEqual(seen.own, { args: { assignee: 'bob', reviewer: 'alice' }, rows: [1, 2], kind: 'task' });
  assert.deepEqual([seen.state.args, seen.state.rows, seen.state.issue.kind], [{ assignee: 'alice' }, [], 'epic'], 'the policy\'s copies are its own');
  const mutate = world({ check: [(op) => { op.args.assignee = 'vic'; }] });
  await assert.rejects(runWrite(mutate.ctx, create({ assignee: 'bob', reviewer: 'alice' }), own), TypeError, 'the call\'s arguments are frozen');
});
