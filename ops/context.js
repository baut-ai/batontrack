/**
 * What every operation shares: the key lookup and the write. ctx is the
 * tracker's (tracker.js): { db, now, policy, actors, fields, views,
 * registry, legacyForm, expand }; expand(key) is the issue as it now stands,
 * which tracker.js binds to the read, so this module imports none of the
 * operations.
 */
import { parseKey } from '../domain/keys.js';
import { argError } from '../domain/refusal.js';
import { stateOf } from '../domain/shapes.js';
import { archivedRefusal, unknownKey } from '../rules/general.js';
import { runWrite } from '../pipeline.js';
import { archivedByKey, issueByKey, issueByLegacyKey } from '../queries/issues.js';

/**
 * How a refusal names the policy's legacy keys: the key its `canonical` makes
 * of a match whose number is the placeholder `<n>`, when the placeholder
 * comes through it intact; '' when it does not (a canonical that reads the
 * number, or throws), so a refusal names the form in plain words; null when
 * the policy has no legacy keys.
 */
export function legacyForm(policy) {
  if (!policy.legacyKeys) return null;
  try {
    const text = policy.legacyKeys.canonical(Object.assign(['<n>', '<n>'], { index: 0, input: '<n>' }));
    return typeof text === 'string' && text.includes('<n>') ? text : '';
  } catch {
    return '';
  }
}

/** The key forms a refusal lists: the live ones, and the policy's legacy form where it has one. */
export const keyForms = (ctx) => (ctx.legacyForm === null ? 't<n> or e<n>' : `t<n>, e<n> or ${ctx.legacyForm || 'a legacy key'}`);

/** What a key argument names, by the policy's legacy keys too. */
export const keyArg = (ctx, input) => parseKey(input, ctx.policy.legacyKeys);

/**
 * What live() answers for `input` once read: `k` its parsed key, `row` the
 * live row it names or none, `archived` whether the archive holds its legacy
 * key. For a reader that resolves many keys at once.
 */
export function liveOf(ctx, input, k, row, archived, { write = true } = {}) {
  if (!k) {
    throw argError(`key is ${keyForms(ctx)}; "${input ?? ''}" is none of them.`);
  }
  if (row) return row;
  if (k.form === 'legacy' && archived) {
    if (write) throw archivedRefusal(k.key);
    return null;
  }
  throw unknownKey(input);
}

/** A live issue row, or the refusal for a key that names none: archived (A0) or unknown. */
export async function live(ctx, input, { write = true } = {}) {
  const k = keyArg(ctx, input);
  if (!k) return liveOf(ctx, input, k, null, false, { write });
  const row = k.form === 'live' ? await issueByKey(ctx.db, k.key) : await issueByLegacyKey(ctx.db, k.key);
  const archived = !row && k.form === 'legacy' && Boolean(await archivedByKey(ctx.db, k.key));
  return liveOf(ctx, input, k, row, archived, { write });
}

/** One write `name` of `actor` with `args` on the pipeline, the operation's `steps` given (task-writes.js, content-writes.js). */
export const write = (ctx, name, actor, args, steps) => runWrite(ctx, { name, actor, args }, steps);

/** A write's read of the issue `args.key` names, live (A0 for an archived key): row, rule state and the answer's key. */
export async function issueOf(ctx, s) {
  s.row = await live(ctx, s.args.key);
  s.issue = stateOf(s.row);
  s.key = s.issue.key;
}
