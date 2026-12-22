/**
 * What each write writes, made from its arguments and its rows (pipeline.js,
 * step 6): the task or epic to create, a task's or an epic's changes, a
 * reviewer's change, a move, a comment's body, a rollover's successor. Each
 * refuses the arguments it checks (ARG, or R3 for a closed vocabulary); a
 * policy's checks, run before, refuse in their own words. A value a plan
 * leaves to the schema is refused by the database when the batch runs, as
 * before: epic_update's empty summary meets the summary's CHECK.
 * The arguments are the call's as the policy's `args` left them, frozen, and
 * the rows the operation's own: what the base rules checked.
 */
import { argError } from '../domain/refusal.js';
import { labelFitsKind } from '../domain/registry.js';
import { COMMENT_MAX, CHECKLIST_TEXT_MAX, PRIORITIES, RESOLUTIONS, STATUSES, SUMMARY_MAX, isOpen } from '../domain/vocab.js';
import { checkDate, checkEnum, descriptionText, oneLine, requiredText, stringList } from '../rules/general.js';
import { holdsTasks, named, reassigned } from '../rules/base.js';

const lower = (args, name) => stringList(args, name).map((l) => l.toLowerCase());

/** The labels `list` adds to an issue of `kind`: each a row of the policy's registry that sits on that kind. */
function registered(ctx, list, kind) {
  const rows = ctx.registry();
  for (const l of list) {
    if (!rows[l]) throw argError(`label ${l} is not in the registry.`);
    if (!labelFitsKind(rows, l, kind)) throw argError(`label ${l} does not sit on ${kind === 'epic' ? 'an epic' : 'a task'}.`);
  }
  return list;
}

/** The epic a key argument named, when it is one and open. */
function openEpic(given, row) {
  if (!row || row.kind !== 'epic' || !isOpen(row.status)) throw argError(`epic ${given} is no open epic.`);
  return row;
}

/** A checklist argument: a list of item texts, each one line. */
export function checklistTexts(args, name = 'checklist') {
  const items = stringList(args, name);
  for (const t of items) oneLine('a checklist item', t, CHECKLIST_TEXT_MAX);
  return items;
}

/** task_create: the task, its labels, DoD and links. The assignee and the reviewer are B1's. */
export function createPlan(ctx, { args, epicRow, blocks, blocked }) {
  const summary = oneLine('summary', requiredText(args, 'summary'), SUMMARY_MAX);
  const priority = requiredText(args, 'priority');
  checkEnum('priority', priority, PRIORITIES);
  const epic = args.epic ? openEpic(args.epic, epicRow).key : null;
  return {
    summary,
    priority,
    epic,
    assignee: named(args.assignee),
    reviewer: named(args.reviewer),
    labels: registered(ctx, lower(args, 'labels'), 'task'),
    checklist: checklistTexts(args),
    description: descriptionText(args.description),
    flag: args.flag === true,
    start_at: args.start_at === undefined ? null : checkDate('start_at', args.start_at),
    blocks: blocks.map((t) => t.key),
    blocked: blocked.map((t) => t.key),
  };
}

/** epic_create: the epic, its project, labels and DoD. */
export function epicCreatePlan(ctx, { args, project }) {
  const summary = oneLine('summary', requiredText(args, 'summary'), SUMMARY_MAX);
  const priority = requiredText(args, 'priority');
  checkEnum('priority', priority, PRIORITIES);
  return {
    summary, priority, labels: registered(ctx, lower(args, 'labels'), 'epic'), description: descriptionText(args.description), checklist: checklistTexts(args),
    project: project?.id ?? null,
  };
}

/** The label set after a task_update: { add, remove } against the issue's labels, each in the order it is written. */
function labelChanges(ctx, issue, args) {
  const adds = lower(args, 'labels_add').filter((l) => !issue.labels.includes(l));
  const removes = lower(args, 'labels_remove').filter((l) => issue.labels.includes(l));
  const labels = issue.labels.filter((l) => !removes.includes(l)).concat(adds);
  return { add: registered(ctx, labels.filter((l) => !issue.labels.includes(l)), 'task'), remove: issue.labels.filter((l) => !labels.includes(l)) };
}

/** task_update: the fields it changes, { summary?, priority?, assignee?, add, remove, start_at?, flag?, epic? }. */
export function updatePlan(ctx, { args, issue, newEpic }) {
  if (issue.kind !== 'task') throw argError(`${issue.key} is an epic: epic_update changes an epic.`);
  const out = {};
  if (args.summary !== undefined) {
    out.summary = oneLine('summary', String(args.summary).trim(), SUMMARY_MAX);
    if (!out.summary) throw argError('summary is required.');
  }
  if (args.priority !== undefined) {
    checkEnum('priority', String(args.priority), PRIORITIES);
    out.priority = args.priority;
  }
  if (args.assignee !== undefined) {
    out.assignee = reassigned(args);
    if (!holdsTasks(ctx.actors(out.assignee))) throw argError(`assignee ${out.assignee} is not a human or agent at member or owner level.`);
  }
  Object.assign(out, labelChanges(ctx, issue, args));
  if (args.start_at !== undefined) out.start_at = checkDate('start_at', args.start_at);
  if (args.flag !== undefined) {
    if (typeof args.flag !== 'boolean') throw argError('flag is true or false.');
    if (args.flag !== Boolean(issue.flagged)) out.flag = args.flag;
  }
  if (args.epic !== undefined) out.epic = openEpic(args.epic, newEpic).key;
  return out;
}

/** epic_update: { summary?, priority?, project?, add, remove }, the labels each in the order the call gives them. */
export function epicUpdatePlan(ctx, { args, issue, project }) {
  if (issue.kind !== 'epic') throw argError(`${issue.key} is a task: task_update changes a task.`);
  const out = {};
  if (args.summary !== undefined) out.summary = oneLine('summary', String(args.summary).trim(), SUMMARY_MAX);
  if (args.priority !== undefined) {
    checkEnum('priority', args.priority, PRIORITIES);
    if (args.priority !== issue.priority) out.priority = args.priority;
  }
  if (project && project.id !== issue.project) out.project = project.id;
  out.add = registered(ctx, lower(args, 'labels_add').filter((l) => !issue.labels.includes(l)), 'epic');
  out.remove = lower(args, 'labels_remove').filter((l) => issue.labels.includes(l));
  return out;
}

/** reviewer_set: { from, to }. B2 checked `to` against the assignee. */
export function reviewerPlan(ctx, { args, issue }) {
  if (issue.kind !== 'task') throw argError(`${issue.key} is an epic and has no reviewer.`);
  const to = named(args.reviewer);
  if (!holdsTasks(ctx.actors(to))) throw argError(`reviewer ${to || '(none)'} is not a human or agent at member or owner level.`);
  const from = issue.reviewer || null;
  if (to === from) throw argError(`${issue.key}'s reviewer is already ${to}.`);
  return { from, to };
}

/** task_transition: { to, resolution }, a resolution with Done and only with it. B3 checked who moves. */
export function transitionPlan(ctx, { args, issue }) {
  const { to, resolution } = args;
  checkEnum('status', to, STATUSES);
  if (to === issue.status) throw argError(`${issue.key} is already in ${to}.`);
  if (to !== 'Done') {
    if (resolution !== undefined && resolution !== null) throw argError('resolution goes only with Done.');
    return { to, resolution: null };
  }
  if (!resolution) throw argError('Done needs a resolution: done or cancelled.');
  checkEnum('resolution', resolution, RESOLUTIONS);
  return { to, resolution };
}

/** comment_add: the body, as given. */
export function commentPlan(ctx, { args }) {
  const { body } = args;
  if (typeof body !== 'string' || !body.trim()) throw argError('body is required.');
  if (body.length > COMMENT_MAX) throw argError(`body is at most ${COMMENT_MAX} characters; this one is ${body.length}.`);
  return { body };
}

/** Where an epic's name ends in its summary: the first of these, or the summary's end. */
const NAME_ENDS = [' - ', ' · ', ': '];

/**
 * The summary of the epic that continues `summary`: its name, the text
 * before the first separator, numbered on. `OPS - operations` gives
 * `OPS-2 - operations`, and that one `OPS-3 - operations`.
 */
export function successorSummary(summary) {
  const text = String(summary || '').trim();
  const ends = NAME_ENDS.map((sep) => text.indexOf(sep)).filter((i) => i > 0);
  const at = ends.length ? Math.min(...ends) : text.length;
  const name = text.slice(0, at);
  const m = /^(.*\S)-(\d+)$/.exec(name);
  const next = m ? `${m[1]}-${Number(m[2]) + 1}` : `${name}-2`;
  return next + text.slice(at);
}

/** epic_rollover: the successor's summary, for an open epic. */
export function rolloverPlan(ctx, { issue }) {
  if (issue.kind !== 'epic') throw argError(`${issue.key} is a task: epic_rollover rolls an epic over.`);
  if (!isOpen(issue.status)) throw argError(`${issue.key} is Done; an open epic is rolled over.`);
  return { summary: oneLine('summary', successorSummary(issue.summary), SUMMARY_MAX) };
}
