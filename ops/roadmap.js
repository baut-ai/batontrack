/**
 * The roadmap: the epics as rollover chains, each with the
 * live tasks that carry the roadmap label, their state, what blocks them and
 * who acts next. One read, open to every level; three statements in one batch.
 *
 *   roadmap({ project }) -> { epics: [Entry], completed: [Entry] }
 *   Entry = { key, keys, summary, status, project, progress: { done, cancelled, total, share }, items: [Item] }
 *   Item  = { key, summary, status, resolution, state, assignee, reviewer, blockers_cut,
 *             next: { actor, key, as } | null, blockers: [{ key, summary, status, assignee, reviewer, blocked_by }] }
 *
 * An entry is a chain of epics by `succeeds_id`, oldest first in `keys`,
 * listed only when one of its epics holds a task with the label; a task under
 * no epic is on no entry. Each entry is
 * under its last epic's key, summary, status and project (`project` given: that
 * project's entries alone); it is in `completed` when
 * that epic is Done. Entries go by their last epic's number. The archive is
 * not read. The label is the policy's `roadmap.label`, `roadmap` when it
 * names none.
 *
 * A blocker is an open task: the walk does not pass through a Done one, so
 * what only a Done task leads to is not listed. Each item lists at most
 * BLOCKERS_MAX, and the whole answer at most ANSWER_BLOCKERS_MAX, spent in
 * answer order; past either an item keeps its nearest and says
 * `blockers_cut`. `next` is found on the whole graph, not on the kept list,
 * within NEXT_VISITS_MAX blockers; its actor is null when nobody is assigned.
 */

import { projectArg } from './projects.js';

/** The label a roadmap item carries when the policy names none. */
export const ROADMAP_LABEL = 'roadmap';

/** How many blockers one item's walk collects before it stops and says so. */
export const BLOCKERS_MAX = 200;

/** How many blocker objects the whole answer carries, across its items. */
export const ANSWER_BLOCKERS_MAX = 2000;

/** How many blockers the search for `next` visits before it gives up (next null). */
export const NEXT_VISITS_MAX = 10000;

const ACCEPTANCE = ['In Review', 'QA'];

const EPICS = "SELECT id, num, key, summary, status, succeeds_id, project FROM issues WHERE kind = 'epic' ORDER BY num";
const ITEMS = `SELECT i.id, i.num, i.key, i.summary, i.status, i.resolution, i.assignee, i.reviewer, i.parent_id
  FROM issues i JOIN issue_labels l ON l.issue_id = i.id AND l.label = ? WHERE i.kind = 'task' ORDER BY i.num`;
// Every edge from an open blocker: who it blocks, and the blocker itself.
const OPEN_EDGES = `SELECT l.blocked_id, b.id, b.num, b.key, b.summary, b.status, b.assignee, b.reviewer
  FROM links l JOIN issues b ON b.id = l.blocker_id WHERE b.kind = 'task' AND b.status <> 'Done' ORDER BY b.num`;

/** An item's state: by resolution when Done, else by status. */
export function stateOf({ status, resolution }) {
  if (status === 'Done') return resolution === 'cancelled' ? 'cancelled' : 'done';
  if (ACCEPTANCE.includes(status)) return 'in-acceptance';
  return status === 'Selected' ? 'not-started' : 'in-progress';
}

/** Who acts next on an open issue: its reviewer in acceptance, its assignee otherwise. */
const turnOf = (issue) => {
  const as = ACCEPTANCE.includes(issue.status) ? 'reviewer' : 'assignee';
  return { actor: issue[as] ?? null, key: issue.key, as };
};

/** The chains: each epic no other succeeds, walked back by succeeds_id, oldest first. */
function chainsOf(epics) {
  const byId = new Map(epics.map((e) => [e.id, e]));
  const succeeded = new Set(epics.map((e) => e.succeeds_id).filter((id) => id !== null && byId.has(id)));
  return epics.filter((e) => !succeeded.has(e.id)).map((last) => {
    const chain = [];
    const seen = new Set();
    for (let e = last; e && !seen.has(e.id); e = byId.get(e.succeeds_id)) {
      seen.add(e.id);
      chain.unshift(e);
    }
    return { last, chain };
  });
}

/** The open blockers of each issue id, by number. */
function blockersOf(edges) {
  const out = new Map();
  for (const e of edges) {
    if (!out.has(e.blocked_id)) out.set(e.blocked_id, []);
    out.get(e.blocked_id).push(e);
  }
  return out;
}

/** Every open blocker reachable from `item`, once, nearest first, at most `limit`; and whether the walk stopped there. */
function walk(item, open, limit) {
  const found = new Map();
  const queue = [item.id];
  let cut = false;
  for (let i = 0; i < queue.length && !cut; i += 1) {
    for (const b of open.get(queue[i]) ?? []) {
      if (b.id === item.id || found.has(b.id)) continue;
      if (found.size >= limit) {
        cut = true;
        break;
      }
      found.set(b.id, b);
      queue.push(b.id);
    }
  }
  return { found, cut };
}

/**
 * The first unblocked link: the item when nothing open blocks it, else depth
 * first by number over the whole graph, the first open blocker with none of
 * its own; null past NEXT_VISITS_MAX visits or when every one is blocked.
 */
function nextOf(item, open) {
  if (item.status === 'Done') return null;
  if (!(open.get(item.id) ?? []).length) return turnOf(item);
  const seen = new Set([item.id]);
  const stack = [{ list: open.get(item.id), at: 0 }];
  while (stack.length) {
    const top = stack[stack.length - 1];
    if (top.at === top.list.length) {
      stack.pop();
      continue;
    }
    const b = top.list[top.at];
    top.at += 1;
    if (seen.has(b.id)) continue;
    if (seen.size > NEXT_VISITS_MAX) return null;
    seen.add(b.id);
    const own = open.get(b.id) ?? [];
    if (!own.length) return turnOf(b);
    stack.push({ list: own, at: 0 });
  }
  return null;
}

function itemOf(row, open, budget) {
  const { found, cut } = walk(row, open, Math.min(BLOCKERS_MAX, budget.left));
  budget.left -= found.size;
  const blockers = [...found.values()].sort((a, b) => a.num - b.num).map((b) => ({
    key: b.key, summary: b.summary, status: b.status, assignee: b.assignee, reviewer: b.reviewer,
    blocked_by: (open.get(b.id) ?? []).map((x) => x.key),
  }));
  return {
    key: row.key, summary: row.summary, status: row.status, resolution: row.resolution, state: stateOf(row),
    assignee: row.assignee, reviewer: row.reviewer, blockers_cut: cut, next: nextOf(row, open), blockers,
  };
}

/** done / (total - cancelled), null when nothing is left to count. */
function progressOf(items) {
  const done = items.filter((i) => i.state === 'done').length;
  const cancelled = items.filter((i) => i.state === 'cancelled').length;
  const total = items.length;
  return { done, cancelled, total, share: total - cancelled > 0 ? done / (total - cancelled) : null };
}

/** The roadmap of the board `ctx` reads. `actor` is the caller's; every level reads it. */
export async function roadmap(ctx, actor, args = {}) {
  const project = args.project === undefined ? null : (await projectArg(ctx, args.project)).id;
  const label = ctx.policy.roadmap.label;
  const [epics, items, edges] = (await ctx.db.batch([
    ctx.db.prepare(EPICS), ctx.db.prepare(ITEMS).bind(label), ctx.db.prepare(OPEN_EDGES),
  ])).map((r) => r.results);
  const open = blockersOf(edges);
  const out = { epics: [], completed: [] };
  const budget = { left: ANSWER_BLOCKERS_MAX };
  for (const { last, chain } of chainsOf(epics)) {
    if (project && last.project !== project) continue;
    const ids = new Set(chain.map((e) => e.id));
    const own = items.filter((t) => ids.has(t.parent_id)).map((t) => itemOf(t, open, budget));
    if (!own.length) continue;
    const entry = { key: last.key, keys: chain.map((e) => e.key), summary: last.summary, status: last.status, project: last.project ?? null, progress: progressOf(own), items: own };
    (last.status === 'Done' ? out.completed : out.epics).push(entry);
  }
  return out;
}
