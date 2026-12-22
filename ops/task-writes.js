/**
 * Creating and changing issues: task_create, epic_create, epic_rollover,
 * task_update, epic_update, reviewer_set, task_transition, description_set.
 * Each runs on the write pipeline (pipeline.js) with the policy in ctx:
 * these are its reads, its argument checks over them, its plan (plans.js)
 * and its statements; the rules are the base and the policy's, and one batch
 * goes or nothing.
 */
import { keyOf, sequenceOf } from '../domain/keys.js';
import { Refusal, argError } from '../domain/refusal.js';
import { stateOf } from '../domain/shapes.js';
import { isOpen } from '../domain/vocab.js';
import { checkNoWriterArg, descriptionText } from '../rules/general.js';
import { checkEpicProject, checkLinkProjects, checkOpenProject, checkTaskMove, checkTies } from '../rules/projects.js';
import * as q from '../queries/issues.js';
import { foreignInChain, foreignLink, projectById } from '../queries/projects.js';
import * as w from '../queries/writes.js';
import { eventIdsOf } from '../pipeline.js';
import { issueOf, live, write } from './context.js';
import { projectArg } from './projects.js';
import { createPlan, epicCreatePlan, epicUpdatePlan, reviewerPlan, rolloverPlan, transitionPlan, updatePlan } from './plans.js';

/** The targets of a blocks or blocked_by list, as rule state; refuses unknown keys. */
export async function targets(ctx, keys) {
  const out = [];
  for (const k of keys) out.push(stateOf(await live(ctx, k)));
  return out;
}

/** Allocates the next key of a kind, inside the batch: the sequence's guard fails the batch on a race. */
export async function nextKey(ctx, kind) {
  const next = await q.sequenceNext(ctx.db, sequenceOf(kind));
  if (!next) throw new Error(`sequence ${sequenceOf(kind)} is not seeded: the engine's baseline seeds it (migrations/0001-baseline.sql)`);
  return { num: next, key: keyOf(kind, next) };
}

/** An issue's labels, each with its event: `rows` as [{ label, set_by }], each set by its own setter. */
function labelAdds(ctx, b, { key, rows, actor, at }) {
  for (const { label, set_by: by } of rows) {
    b.add(w.addLabel(ctx.db, key, label, by, at));
    b.event({ at, actor, kind: 'label_add', key, field: label });
  }
}

/** An epic's project as an event: of the kind `epic`, since the kinds an event may have are the schema's. */
const projectEvent = (b, { key, to, actor, at }) => b.event({ at, actor, kind: 'epic', key, field: 'project', from: null, to });

export const create = (ctx, actor, given = {}) => write(ctx, 'task.create', actor, given, {
  async load(op, s) {
    s.epicRow = s.args.epic ? await epicArg(ctx, s.args.epic) : null;
    s.epic = s.epicRow && stateOf(s.epicRow);
    s.blocks = await targets(ctx, stringKeys(s.args.blocks));
    s.blocked = await targets(ctx, stringKeys(s.args.blocked_by));
    s.edges = await q.linkEdges(ctx.db);
  },
  prepare(op, s) {
    for (const t of [...s.blocks, ...s.blocked]) checkLinkProjects({ project: s.epic?.project }, t);
  },
  plan: (op, s) => createPlan(ctx, s),
  async write(op, s, b) {
    const { plan, at } = s;
    const { num, key } = await nextKey(ctx, 'task');
    s.key = key;
    b.add(w.bumpSequence(ctx.db, 't', num));
    b.add(w.insertIssue(ctx.db, {
      kind: 'task', num, key, summary: plan.summary, description: plan.description, status: 'Selected', priority: plan.priority,
      epic: plan.epic, assignee: plan.assignee, reviewer: plan.reviewer, created_by: op.actor, start_at: plan.start_at,
      flagged_at: plan.flag ? at : null, flagged_by: plan.flag ? op.actor : null, created_at: at, updated_at: at,
    }));
    b.add(w.insertRevision(ctx.db, key, 1, plan.description, op.actor, at));
    b.event({ at, actor: op.actor, kind: 'create', key, to: 'Selected' });
    labelAdds(ctx, b, { key, rows: plan.labels.map((label) => ({ label, set_by: op.actor })), actor: op.actor, at });
    plan.checklist.forEach((text, i) => b.row(w.insertChecklistItem(ctx.db, key, i + 1, text, 'todo', op.actor, at), key, i + 1));
    if (plan.flag) b.event({ at, actor: op.actor, kind: 'flag', key, to: 'set' });
    for (const t of plan.blocks) {
      b.add(w.insertLink(ctx.db, key, t, op.actor, at));
      b.event({ at, actor: op.actor, kind: 'link_add', key, field: 'blocks', item: t });
    }
    for (const t of plan.blocked) {
      b.add(w.insertLink(ctx.db, t, key, op.actor, at));
      b.event({ at, actor: op.actor, kind: 'link_add', key, field: 'blocked_by', item: t });
    }
  },
  dry: () => ({ ok: true, dry_run: true, key: null }),
});

export const epicCreate = (ctx, actor, args = {}) => write(ctx, 'epic.create', actor, args, {
  async prepare(op, s) {
    s.project = s.args.project === undefined ? null : await projectArg(ctx, s.args.project);
    checkOpenProject(s.project);
  },
  plan: (op, s) => epicCreatePlan(ctx, s),
  async write(op, s, b) {
    const { plan, at } = s;
    const { num, key } = await nextKey(ctx, 'epic');
    s.key = key;
    b.add(w.bumpSequence(ctx.db, 'e', num));
    b.add(w.insertIssue(ctx.db, { kind: 'epic', num, key, summary: plan.summary, description: plan.description, status: 'Selected',
      priority: plan.priority, created_by: op.actor, created_at: at, updated_at: at, project: plan.project }));
    b.add(w.insertRevision(ctx.db, key, 1, plan.description, op.actor, at));
    b.event({ at, actor: op.actor, kind: 'create', key, to: 'Selected' });
    if (plan.project) projectEvent(b, { key, to: plan.project, actor: op.actor, at });
    labelAdds(ctx, b, { key, rows: plan.labels.map((label) => ({ label, set_by: op.actor })), actor: op.actor, at });
    plan.checklist.forEach((text, i) => b.row(w.insertChecklistItem(ctx.db, key, i + 1, text, 'todo', op.actor, at), key, i + 1));
  },
  dry: () => ({ ok: true, dry_run: true, key: null }),
});

/**
 * epic_rollover: the epic that continues one grown too long, in one batch.
 * The new epic takes the old one's summary numbered on (successorSummary),
 * its description, DoD items in their states, priority, project, labels with
 * who set them and creator; then the policy's write may carry more onto it (X2); then
 * every open task moves to it, each epic gets a comment naming the other, and
 * the old epic closes, `done`, keeping its Done tasks. The key is read before
 * R0, as it always was.
 */
export const epicRollover = (ctx, actor, args = {}) => write(ctx, 'epic.rollover', actor, args, {
  args: () => {},
  async load(op, s) {
    await issueOf(ctx, s);
    s.issue = { ...s.issue, summary: s.row.summary };
    s.children = s.issue.kind === 'epic' ? await q.childCount(ctx.db, s.row.id) : 0;
    checkNoWriterArg(s.args);
  },
  async plan(op, s) {
    const { summary } = rolloverPlan(ctx, s);
    const [labels, checklist, open] = await Promise.all([
      q.labelRowsOf(ctx.db, s.row.id), q.checklistOf(ctx.db, s.row.id), q.childCount(ctx.db, s.row.id, { open: true }),
    ]);
    return { summary, labels, checklist, open };
  },
  async write(op, s, b) {
    const { row, plan, at } = s;
    const { num, key } = await nextKey(ctx, 'epic');
    s.key = key;
    b.add(w.bumpSequence(ctx.db, 'e', num));
    b.add(w.insertIssue(ctx.db, { kind: 'epic', num, key, summary: plan.summary, description: row.description, status: 'Selected',
      priority: row.priority, created_by: row.created_by, created_at: at, updated_at: at, succeeds: row.key, project: row.project }));
    b.add(w.insertRevision(ctx.db, key, 1, row.description, op.actor, at));
    b.event({ at, actor: op.actor, kind: 'create', key, to: 'Selected' });
    if (row.project) projectEvent(b, { key, to: row.project, actor: op.actor, at });
    labelAdds(ctx, b, { key, rows: plan.labels, actor: op.actor, at });
    plan.checklist.forEach((c, i) => b.row(w.insertChecklistItem(ctx.db, key, i + 1, c.text, c.state, op.actor, at), key, i + 1));
  },
  after(op, s, b) {
    const { row, plan, at, children, key } = s;
    const { actor } = op;
    b.add(w.insertMoveEvents(ctx.db, row.key, key, actor, at));
    b.add(w.moveOpenTasks(ctx.db, row.key, key, at));
    // The two notes' events are not the call's own: the answer's event_ids leave them out, as they always did.
    const note = (body, on) => {
      b.add(w.insertComment(ctx.db, { key: on, author: actor, body, created_at: at }));
      b.add(w.insertEventOfNew(ctx.db, { at, actor, kind: 'comment', key: on }, 'last_comment'));
    };
    note(`Rolled over at ${children} tasks: continued by ${key} "${plan.summary}", where its ${plan.open} open tasks moved. Its Done tasks stay here.`, row.key);
    note(`Continues ${row.key} "${row.summary}", rolled over at ${children} tasks: its description, DoD, priority, labels and creator, and its ${plan.open} open tasks.`, key);
    b.add(w.updateIssue(ctx.db, row.key, { status: 'Done', resolution: 'done', resolved_at: at }, at));
    b.event({ at, actor, kind: 'status', key: row.key, from: row.status, to: 'Done' });
    b.event({ at, actor, kind: 'status', key: row.key, field: 'resolution', from: null, to: 'done' });
  },
  dry: (op, s) => ({ ok: true, dry_run: true, key: null, ...rolled(s) }),
  async answer(results, op, s, b) {
    const out = { ok: true, key: s.key, event_ids: eventIdsOf(results, b) };
    if (s.args.return === 'issue') out.issue = await ctx.expand(s.key);
    return { ...out, ...rolled(s) };
  },
});

const rolled = (s) => ({ from: s.row.key, summary: s.plan.summary, moved: s.plan.open, children: s.children });

/** An epic named by an argument, as a row, or null for one that does not exist (the plan, or a policy's check, then refuses). */
async function epicArg(ctx, key) {
  const row = await live(ctx, key, { write: false }).catch((e) => {
    if (e instanceof Refusal && e.rule !== 'ARG') throw e;
    return null;
  });
  return row ? continued(ctx, row) : null;
}

/**
 * A rolled-over epic stands for the last epic of its chain: a task created in
 * or moved to it lands there, so a schedule row or a document that still
 * names the old key keeps working.
 */
async function continued(ctx, row) {
  if (row.kind !== 'epic' || row.status !== 'Done' || !row.successor) return row;
  return live(ctx, await q.lastOfChain(ctx.db, row.id), { write: false });
}

/** The label adds and removes of a change, each with its event. */
function labelStatements(ctx, b, { key, add, remove, actor, at }) {
  labelAdds(ctx, b, { key, rows: add.map((label) => ({ label, set_by: actor })), actor, at });
  for (const l of remove) {
    b.add(w.removeLabel(ctx.db, key, l));
    b.event({ at, actor, kind: 'label_remove', key, field: l });
  }
}

/** The fields of a change that differ from the row, as columns and events. */
function fieldStatements(b, row, ch, { actor, at }) {
  const set = {};
  for (const name of ['summary', 'priority', 'assignee', 'start_at']) {
    if (ch[name] === undefined || ch[name] === row[name]) continue;
    set[name] = ch[name];
    b.event({ at, actor, kind: name, key: row.key, from: row[name], to: ch[name] });
  }
  if (ch.epic !== undefined && ch.epic !== row.epic) {
    set.epic = ch.epic;
    b.event({ at, actor, kind: 'epic', key: row.key, from: row.epic, to: ch.epic });
  }
  if (ch.project !== undefined) {
    set.project = ch.project;
    projectEvent(b, { key: row.key, to: ch.project, actor, at });
  }
  if (ch.flag !== undefined) {
    set.flagged_at = ch.flag ? at : null;
    set.flagged_by = ch.flag ? actor : null;
    b.event({ at, actor, kind: 'flag', key: row.key, from: ch.flag ? null : 'set', to: ch.flag ? 'set' : null });
  }
  return set;
}

/** A change's statements with its UPDATE of the issue first; nothing to send is unchanged. */
function changeStatements(ctx, b, s, op, ch) {
  const set = fieldStatements(b, s.row, ch, { actor: op.actor, at: s.at });
  labelStatements(ctx, b, { key: s.key, add: ch.add, remove: ch.remove, actor: op.actor, at: s.at });
  if (b.statements.length) b.first(w.updateIssue(ctx.db, s.key, set, s.at));
}

export const update = (ctx, actor, args = {}) => write(ctx, 'task.update', actor, args, {
  async load(op, s) {
    await issueOf(ctx, s);
    s.newEpic = s.args.epic === undefined ? null : await epicArg(ctx, s.args.epic);
  },
  async prepare(op, s) {
    const { issue, newEpic } = s;
    if (issue.kind !== 'task' || newEpic?.kind !== 'epic') return;
    checkTaskMove(issue, newEpic);
    if (newEpic.project && !issue.project) checkTies(newEpic.project, { link: await foreignLink(ctx.db, issue.id, newEpic.project) });
  },
  plan: (op, s) => updatePlan(ctx, s),
  write: (op, s, b) => changeStatements(ctx, b, s, op, s.plan),
});

/** epic_update: its key is read before R0, as it always was. */
export const epicUpdate = (ctx, actor, args = {}) => write(ctx, 'epic.update', actor, args, {
  args: () => {},
  async load(op, s) {
    await issueOf(ctx, s);
    checkNoWriterArg(s.args);
  },
  async prepare(op, s) {
    const { issue } = s;
    if (s.args.project === undefined || issue.kind !== 'epic') return;
    s.project = await projectArg(ctx, s.args.project);
    const { id } = s.project;
    if (id === issue.project) return;
    checkEpicProject(issue, id);
    if (isOpen(issue.status)) checkOpenProject(s.project);
    checkTies(id, { link: await foreignLink(ctx.db, issue.id, id), chained: await foreignInChain(ctx.db, issue.id, id) });
  },
  plan: (op, s) => epicUpdatePlan(ctx, s),
  write: (op, s, b) => changeStatements(ctx, b, s, op, s.plan),
});

export const reviewerSet = (ctx, actor, args = {}) => write(ctx, 'task.reviewer', actor, args, {
  load: (op, s) => issueOf(ctx, s),
  plan: (op, s) => reviewerPlan(ctx, s),
  write(op, s, b) {
    const { plan: { from, to }, at } = s;
    b.add(w.updateIssue(ctx.db, s.key, { reviewer: to }, at));
    b.event({ at, actor: op.actor, kind: 'reviewer', key: s.key, from, to });
  },
});

export const transition = (ctx, actor, args = {}) => write(ctx, 'task.transition', actor, args, {
  load: (op, s) => issueOf(ctx, s),
  async prepare(op, s) {
    const { issue } = s;
    if (issue.kind === 'epic' && issue.project && !isOpen(issue.status)) checkOpenProject(await projectById(ctx.db, issue.project));
  },
  plan: (op, s) => transitionPlan(ctx, s),
  write(op, s, b) {
    const { plan: { to, resolution }, at } = s;
    b.add(w.updateIssue(ctx.db, s.key, { status: to, resolution, resolved_at: to === 'Done' ? at : null }, at));
    b.event({ at, actor: op.actor, kind: 'status', key: s.key, from: s.row.status, to });
    if (resolution) b.event({ at, actor: op.actor, kind: 'status', key: s.key, field: 'resolution', from: s.row.resolution, to: resolution });
  },
});

export const descriptionSet = (ctx, actor, args = {}) => write(ctx, 'issue.description', actor, args, {
  load: (op, s) => issueOf(ctx, s),
  prepare(op, s) {
    if (typeof s.args.description !== 'string') throw argError('description is required.');
    s.body = descriptionText(s.args.description);
  },
  plan: (op, s) => ({ body: s.body, rev: s.row.desc_rev + 1 }),
  write(op, s, b) {
    const { plan: { body, rev }, at } = s;
    b.add(w.updateIssue(ctx.db, s.key, { description: body, desc_rev: rev }, at));
    b.add(w.insertRevision(ctx.db, s.key, rev, body, op.actor, at));
    b.event({ at, actor: op.actor, kind: 'description', key: s.key, from: s.row.desc_rev, to: rev });
  },
});

const stringKeys = (v) => (Array.isArray(v) ? [...new Set(v.map(String))] : v === undefined || v === null ? [] : [String(v)]);
