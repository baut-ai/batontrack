/**
 * The write pipeline: one write, from its arguments to one
 * D1 batch or nothing. An operation gives its own parts (`steps`), the policy
 * its rules (policy.js), and they run in this order:
 *
 *   1  R0 on the arguments (or the operation's `args`, for one that reads its
 *      key first), then the policy's `args`, which may normalise them;
 *   2  the rows the operation reads (`load`), then the policy's `load`; a
 *      `load` that answers ends the write there, having nothing to do;
 *   3  V4, V5, and
 *   4  B1, B2, B3, B4, each of B2-B4 the policy's replacement where it gives
 *      one; a rule the policy states inline waits for step 5;
 *      then the operation's reading of its arguments against its rows (`prepare`);
 *   5  the policy's checks, then the rules it stated inline, so none is skipped;
 *   6  the operation's plan (`plan`): what it writes, made from its
 *      arguments and rows, refusing an argument it cannot write; its
 *      statements and events (`write`); the policy's `write` (X2), what the
 *      change causes, in the same batch; the operation's closing statements
 *      (`after`), which follow what the change caused; a write with nothing
 *      to change answers unchanged, and one with a change carries an event (V2);
 *   7  dry_run stops; else the statements go as one D1 batch.
 *
 * What the base rules check is what is written. The operation keeps a record
 * of its own, `own`: the arguments as the policy's `args` left them, frozen,
 * and the rows its `load` and `prepare` read. The base rules read that
 * record, and the operation's plan and statements are made from it. The
 * policy's rules get `state` instead: `db`, which reads only (batch.js),
 * `now`, `args`, `key`, `at` (from step 6), `live(key, { write })` (the issue
 * a key argument names, as the operations read it) and copies of the
 * operation's rows, which they may read, extend, rewrite or empty with no
 * effect on what the base rules check or what is written. A policy writes
 * only through its `write` (X2), into the batch (batch.js effectsOf).
 *
 * Nothing is sent before step 7, so a refusal anywhere writes nothing, and it
 * leaves the pipeline as it was thrown: the same Refusal on every surface.
 */
import { checkNoWriterArg } from './rules/general.js';
import { BASE, OPERATIONS, STEPS } from './rules/base.js';
import { isPolicy } from './policy.js';
import { effectsOf, readOnly, writeBatch } from './batch.js';

/** Writes that change no issue and so carry no event: an ack, and an organization's or a project's, logged in project_events (V2). */
const NO_EVENT = ['comment.ack', 'org.create', 'org.update', 'project.create', 'project.update'];

/** `value` and everything in it, frozen. */
function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

/** A copy no later step can change. */
const frozenCopy = (value) => deepFreeze(structuredClone(value));

/**
 * Runs `step` over `own`, then copies onto the policy's `state` each field
 * of `own` the step set: what the policy made of the others stays its own.
 * The arguments are copied at step 1 alone.
 */
async function sharing(state, own, step) {
  const before = new Map(Object.entries(own));
  const out = await step();
  for (const [name, value] of Object.entries(own)) {
    if (name !== 'args' && (!before.has(name) || before.get(name) !== value)) state[name] = structuredClone(value);
  }
  return out;
}

/** The ids of the events a batch wrote, in its order. */
export const eventIdsOf = (results, b) => b.events.map((i) => results[i]?.results?.[0]?.id).filter((x) => x != null);

async function answerOf(ctx, results, own, b) {
  const out = { ok: true, key: own.key, event_ids: eventIdsOf(results, b) };
  if (own.args.return === 'issue' && own.key && ctx.expand) out.issue = await ctx.expand(own.key);
  return out;
}

/** Steps 1 and 2: the arguments, then the reads; a load's answer ends the write. */
async function argsAndLoads(call, own, state, steps, rules) {
  if (steps.args) await steps.args(call, own);
  else checkNoWriterArg(call.args);
  const normal = rules.args ? await rules.args(call, state) : undefined;
  if (normal !== undefined && (normal === null || typeof normal !== 'object' || Array.isArray(normal))) {
    throw new TypeError(`rules.args returns the arguments as an object, or nothing to keep them; it returned ${JSON.stringify(normal)}.`);
  }
  if (normal !== undefined) own.args = frozenCopy(normal);
  state.args = structuredClone(own.args);
  const early = steps.load ? await sharing(state, own, () => steps.load(call, own)) : undefined;
  if (early === undefined && rules.load) await rules.load(call, state);
  return early;
}

/** Steps 3 to 5: the base rules not stated inline, over the operation's record; its own checks; the policy's, then the inline rules. */
async function rulesOf(call, own, state, steps, policy, actors) {
  const { rules } = policy;
  const rule = (id) => (rules.replace[id] ? rules.replace[id](call, state) : BASE[id](call, own, actors));
  for (const id of STEPS) if (!rules.inline.includes(id)) await rule(id);
  if (steps.prepare) await sharing(state, own, () => steps.prepare(call, own));
  for (const check of rules.check) await check(call, state);
  for (const id of rules.inline) await rule(id);
}

/** Steps 6 and 7: the plan, the statements and what the policy adds, unchanged, V2, the dry run, the batch. */
async function sendOf(ctx, call, own, state, steps, actors) {
  const at = ctx.now();
  own.at = at;
  state.at = at;
  own.plan = frozenCopy(steps.plan ? await steps.plan(call, own) : {});
  const b = writeBatch(ctx.db);
  await steps.write(call, own, b);
  state.key = own.key;
  const effects = effectsOf(b, { db: ctx.db, at, actor: call.actor, actors });
  if (ctx.policy.write) await ctx.policy.write(call, state, effects);
  if (steps.after) await steps.after(call, own, b);
  await effects.settle();
  if (!b.statements.length) return (steps.unchanged ?? unchangedOf)(call, own);
  if (!b.events.length && !NO_EVENT.includes(call.name)) {
    throw new Error(`${call.name} would send ${b.statements.length} statements and no event: every change carries its event (V2).`);
  }
  if (own.args.dry_run === true) return (steps.dry ?? dryOf)(call, own);
  const results = await ctx.db.batch(b.statements);
  return steps.answer ? steps.answer(results, call, own, b) : answerOf(ctx, results, own, b);
}

const unchangedOf = (call, own) => ({ ok: true, key: own.key, event_ids: [], unchanged: true });
const dryOf = (call, own) => ({ ok: true, dry_run: true, key: own.key });

/**
 * Runs the write `op` ({ name, actor, args }) of `ctx` ({ db, now, policy,
 * actors, live, expand }) through the steps above; `actors` is who an actor
 * is to the base rules, the policy's when absent. `steps`: `args`, `load`,
 * `prepare`, `plan`, `write(op, own, b)`, `after` and the answers
 * `unchanged`, `dry`, `answer`, each optional but `write`, each given the
 * call and the operation's own record.
 */
export async function runWrite(ctx, op, steps) {
  if (!isPolicy(ctx.policy)) throw new TypeError('runWrite takes the policy definePolicy returned.');
  if (!OPERATIONS.includes(op.name)) throw new TypeError(`${op.name} is no write of the pipeline; it runs ${OPERATIONS.join(', ')}.`);
  const call = Object.freeze({ name: op.name, actor: op.actor, args: frozenCopy(op.args ?? {}) });
  const own = { args: call.args, key: null };
  const state = { db: readOnly(ctx.db), now: ctx.now, live: ctx.live, args: structuredClone(call.args), key: null };
  const actors = ctx.actors ?? ctx.policy.actors;
  const early = await argsAndLoads(call, own, state, steps, ctx.policy.rules);
  if (early !== undefined) return early;
  await rulesOf(call, own, state, steps, ctx.policy, actors);
  return sendOf(ctx, call, own, state, steps, actors);
}
