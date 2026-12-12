/**
 * The label registry: every label a board may hold, the kind of issue it sits
 * on, and who may set and remove it. The rows are the policy's (`labels`):
 * `rows`, which every board of the policy has, and `added()`, the rows an
 * instance adds while it runs, which never replace one of `rows`.
 *
 * A row is { name, kinds, setters, removers, rule }: `kinds` is 'task',
 * 'epic' or 'both'; `rule` names the rule that goes beyond the lists, or is
 * null. A setter or remover list holds actor ids and tokens: 'creator'
 * (whoever creates the task, at creation only), 'assignee' (the task's
 * assignee), and any token the policy answers for when it asks (listAllows).
 */

const NONE = [];

/** A row as the registry holds it: its five fields, frozen, `rule` null when absent. */
export const labelRow = ({ name, kinds, setters, removers, rule }) => Object.freeze({
  name, kinds, setters: Object.freeze([...setters]), removers: Object.freeze([...removers]), rule: rule ?? null,
});

/** What a list of added rows holds, as the registry reads it: equal for equal rows, whatever the list's identity. */
const contentOf = (rows) => JSON.stringify(rows.map(({ name, kinds, setters, removers, rule }) => [name, kinds, setters, removers, rule ?? null]));

/**
 * The registry over the policy's rows: `core`, name -> row for `rows`, and
 * `current()`, the core rows then those of `added()` whose name is not a core
 * one. `added()` is read on every call, so a row pushed onto its list or
 * changed in place shows at the next; the registry is rebuilt only when what
 * the rows hold changes, and stays the same object while it does not.
 *
 * @param {{ rows: object[], added?: () => object[] }} labels
 */
export function createRegistry({ rows, added = () => NONE }) {
  const core = Object.freeze(Object.fromEntries(rows.map((row) => [row.name, labelRow(row)])));
  let built = { content: null, registry: core };
  const current = () => {
    const extra = added();
    const content = contentOf(extra);
    if (built.content !== content) {
      const fresh = extra.filter((row) => !Object.hasOwn(core, row.name)).map((row) => [row.name, labelRow(row)]);
      built = { content, registry: Object.freeze({ ...core, ...Object.fromEntries(fresh) }) };
    }
    return built.registry;
  };
  return { core, current };
}

/** Whether `label` may sit on an issue of `kind`: it has a row, and the row's kinds take it. */
export const labelFitsKind = (registry, label, kind) => {
  const row = registry[label];
  return Boolean(row) && (row.kinds === 'both' || row.kinds === kind);
};

/**
 * Whether a setter or remover list names `actor`.
 * ctx: { atCreate, assignee, tokens, owner }. 'creator' holds at creation
 * only; 'assignee' when the actor is the task's assignee (at creation, the
 * assignee argument); any other token when `tokens` holds it true. An owner
 * may set and remove every label, whatever the list.
 */
export function listAllows(list, actor, { atCreate = false, assignee = null, tokens = {}, owner = false } = {}) {
  if (owner) return true;
  return list.some((t) => t === actor
    || (t === 'creator' && atCreate)
    || (t === 'assignee' && assignee === actor)
    || (Object.hasOwn(tokens, t) && Boolean(tokens[t])));
}

/** The names closest to an unknown label: a shared prefix or one inside the other, at most three. */
export function nearestLabels(names, name) {
  const s = String(name).toLowerCase();
  const scored = names.map((l) => {
    let p = 0;
    while (p < l.length && p < s.length && l[p] === s[p]) p += 1;
    return { l, score: p + (l.includes(s) || s.includes(l) ? 5 : 0) };
  }).filter((x) => x.score > 1).sort((a, b) => b.score - a.score || a.l.localeCompare(b.l));
  return scored.slice(0, 3).map((x) => x.l);
}
