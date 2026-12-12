/**
 * The invariant V4: a link is of one type, blocks, joins two tasks (N1) and
 * closes no cycle (N2). Pure: the issues as rule state and the existing links
 * in, a Refusal thrown or nothing.
 */
import { Refusal } from '../domain/refusal.js';

/** N1: a link joins two tasks. */
export function checkLinkEnds(issues) {
  for (const i of issues) {
    if (i.kind !== 'task') throw new Refusal('N1', 'task-to-task', `A link joins two tasks; ${i.key} is an epic.`);
  }
}

/**
 * A path from `from` to `to` along blocker -> blocked edges, as a key list, or
 * null. Breadth first, so the path named is a shortest one.
 */
export function findCycle(edges, from, to) {
  const next = new Map();
  for (const [a, b] of edges) {
    if (!next.has(a)) next.set(a, []);
    next.get(a).push(b);
  }
  const prev = new Map([[from, null]]);
  const queue = [from];
  while (queue.length) {
    const k = queue.shift();
    if (k === to) {
      const path = [];
      for (let c = k; c !== null; c = prev.get(c)) path.unshift(c);
      return path;
    }
    for (const n of next.get(k) || []) {
      if (!prev.has(n)) {
        prev.set(n, k);
        queue.push(n);
      }
    }
  }
  return null;
}

/** link_set: N1, N2. `edges` is every existing link as [blocker, blocked]. */
export function checkLinkSet(blocker, blocked, edges) {
  checkLinkEnds([blocker, blocked]);
  if (blocker.key === blocked.key) throw new Refusal('N2', 'no-cycle', `${blocker.key} cannot block itself.`);
  const back = findCycle(edges, blocked.key, blocker.key);
  if (back) {
    throw new Refusal('N2', 'no-cycle', `${blocker.key} blocks ${blocked.key} would close a cycle: ${[blocker.key, ...back].join(' -> ')}.`);
  }
}

/**
 * task_create's links: N1 on every end, then N2 for the new task, which blocks
 * each of `blocks` and is blocked by each of `blockedBy`.
 */
export function checkNewTaskLinks(blocks, blockedBy, edges) {
  checkLinkEnds([...blocks, ...blockedBy]);
  for (const a of blocks) {
    for (const b of blockedBy) {
      // The new task X: X blocks a, b blocks X. A path a -> ... -> b closes a cycle.
      const path = a.key === b.key ? [a.key] : findCycle(edges, a.key, b.key);
      if (path) {
        throw new Refusal('N2', 'no-cycle', `the new task blocks ${a.key} and is blocked by ${b.key}, which would close a cycle: ${['new', ...path, 'new'].join(' -> ')}.`);
      }
    }
  }
}
