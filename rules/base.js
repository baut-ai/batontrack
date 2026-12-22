/**
 * The base rules and the invariants, as the write
 * pipeline runs them: each is `(op, own, actors)` over the operation's own
 * record (pipeline.js): its arguments, frozen once the policy's `args` has
 * run, and the rows it read, which no rule of the policy reaches. So what a
 * rule checks is what the operation writes. Each throws a Refusal or returns.
 *
 *   V4  a link joins two tasks and closes no cycle (rules/links.js, N1 and N2)
 *   V5  a viewer reads only: held like an invariant, so no policy lets one write
 *   B1  a task is created with an assignee and a reviewer, each a human or an
 *       agent at member or owner level
 *   B2  the reviewer is not the assignee
 *   B3  Done, either resolution, by the task's reviewer or an owner; an epic's
 *       status by an owner, a rollover's close of an epic too
 *   B4  every other write by a member or an owner
 *
 * V1 to V3 are held where the writes are made: no engine statement deletes an
 * issue, comment, ack, event, revision or archive row, and one that removes a
 * label, a link or a checklist item is written with its event (V1, the
 * statements of queries/writes.js); every change carries its event in the
 * same batch (V2, pipeline.js); a write naming an archived key is refused
 * where the operation reads the key (V3, rules/general.js archivedRefusal).
 *
 * `actors(id)` is the policy's answer for an actor: { type, level } with type
 * human, agent or service and level owner, member or viewer, or null for an
 * actor it does not know. That is all a policy says of its actors until the
 * engine holds participants of its own: then a participant's row answers the
 * type and level, and a disabled one is no holder.
 */
import { Refusal } from '../domain/refusal.js';
import { checkLinkSet, checkNewTaskLinks } from './links.js';

/** The writes, as the pipeline names them. */
export const OPERATIONS = /* @__PURE__ */ Object.freeze([
  'task.create', 'task.update', 'task.reviewer', 'task.transition', 'issue.description', 'comment.add', 'comment.ack',
  'checklist.set', 'checklist.add', 'checklist.edit', 'checklist.remove', 'link.set', 'link.remove',
  'epic.create', 'epic.update', 'epic.rollover',
  'org.create', 'org.update', 'project.create', 'project.update',
]);

/** The rules of steps 3 and 4, in the order they run. */
export const STEPS = /* @__PURE__ */ Object.freeze(['V4', 'V5', 'B1', 'B2', 'B3', 'B4']);

/** The rules a policy may replace; the others it may state inline, never drop. */
export const REPLACEABLE = /* @__PURE__ */ Object.freeze(['B2', 'B3', 'B4']);

/** An actor argument as the rules read it and the writes store it: trimmed, lower-case, '' for none. */
export const named = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
/** task_update's new assignee, as B2 reads it and the change writes it. */
export const reassigned = (args) => String(args.assignee).trim().toLowerCase();
/** Whether an actor holds tasks: a human or an agent at member or owner level. */
export const holdsTasks = (who) => Boolean(who) && ['human', 'agent'].includes(who.type) && ['member', 'owner'].includes(who.level);
const isOwner = (who) => who?.level === 'owner';
const writes = (who) => who?.level === 'member' || who?.level === 'owner';

/** B1 for one of the two: named, and a holder of tasks. */
function holder(field, value, actors) {
  const id = named(value);
  if (holdsTasks(id ? actors(id) : null)) return id;
  throw new Refusal('B1', `${field}-at-creation`, id
    ? `${field} ${id} is not a human or agent at member or owner level.`
    : `${field} is required: a human or agent at member or owner level.`);
}

function reviewerNotAssignee(assignee, reviewer) {
  if (assignee && assignee === reviewer) {
    throw new Refusal('B2', 'reviewer-not-assignee', `${assignee} would review its own task; the reviewer is not the assignee.`);
  }
}

// Frozen where read: a Worker that imports none of it bundles none of it.
export const BASE = /* @__PURE__ */ Object.freeze({
  V4(op, s) {
    if (op.name === 'task.create') checkNewTaskLinks(s.blocks || [], s.blocked || [], s.edges || []);
    if (op.name === 'link.set') checkLinkSet(s.link.blocker, s.link.blocked, s.edges || []);
  },
  V5(op, s, actors) {
    if (actors(op.actor)?.level === 'viewer') throw new Refusal('V5', 'viewer-reads', `${op.actor} reads only: a viewer writes nothing.`);
  },
  B1(op, s, actors) {
    if (op.name !== 'task.create') return;
    holder('assignee', s.args.assignee, actors);
    holder('reviewer', s.args.reviewer, actors);
  },
  B2(op, s) {
    if (op.name === 'task.create') reviewerNotAssignee(named(s.args.assignee), named(s.args.reviewer));
    if (op.name === 'task.reviewer') reviewerNotAssignee(s.issue.assignee, named(s.args.reviewer));
    if (op.name === 'task.update' && s.args.assignee !== undefined) reviewerNotAssignee(reassigned(s.args), s.issue.reviewer);
  },
  B3(op, s, actors) {
    if (op.name !== 'task.transition' && op.name !== 'epic.rollover') return;
    const { issue } = s;
    const who = actors(op.actor);
    if (issue.kind === 'epic' && !isOwner(who)) {
      throw new Refusal('B3', 'owner-moves-epic', `${op.actor} may not move ${issue.key}: an epic's status is an owner's.`);
    }
    if (op.name === 'epic.rollover') return;
    if (s.args.to === 'Done' && op.actor !== issue.reviewer && !isOwner(who)) {
      throw new Refusal('B3', 'reviewer-sets-done', `${op.actor} may not set ${issue.key} Done: its reviewer or an owner does.`);
    }
  },
  B4(op, s, actors) {
    if (!writes(actors(op.actor))) throw new Refusal('B4', 'member-writes', `${op.actor} may not write: a member or an owner does.`);
  },
});
