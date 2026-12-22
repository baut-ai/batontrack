/**
 * Comments, acks, the checklist and links, each on the write pipeline as
 * task-writes.js: their reads, their argument checks, their plan and their
 * statements here, the rules the base and the policy's.
 */
import { mentionsIn } from '../domain/mentions.js';
import { argError } from '../domain/refusal.js';
import { stateOf } from '../domain/shapes.js';
import { CHECKLIST_TEXT_MAX, COMMENT_MAX } from '../domain/vocab.js';
import { waiverComment } from '../domain/waiver.js';
import { checkAckIds, oneLine, requiredText } from '../rules/general.js';
import { checkLinkProjects } from '../rules/projects.js';
import * as q from '../queries/issues.js';
import * as w from '../queries/writes.js';
import { eventIdsOf } from '../pipeline.js';
import { issueOf, live, write } from './context.js';
import { commentPlan } from './plans.js';

/** Who a comment can mention: a person or an agent, as the tracker knows its actors. */
const mentionable = (ctx) => (name) => {
  const who = ctx.actors(name);
  return Boolean(who) && (who.type === 'human' || who.type === 'agent');
};

/** The comment and its mentions, its event counted with the call's. */
function commentStatements(ctx, b, { key, actor, body, at }) {
  const mentions = mentionsIn(body, mentionable(ctx));
  b.add(w.insertComment(ctx.db, { key, author: actor, body, created_at: at }));
  if (mentions.length) b.add(w.insertMentionsOfLast(ctx.db, key, mentions));
  return mentions;
}

export const commentAdd = (ctx, actor, args = {}) => write(ctx, 'comment.add', actor, args, {
  load: (op, s) => issueOf(ctx, s),
  plan: (op, s) => commentPlan(ctx, s),
  write(op, s, b) {
    const { at } = s;
    s.mentions = commentStatements(ctx, b, { key: s.key, actor: op.actor, body: s.plan.body, at });
    b.add(w.touchIssue(ctx.db, s.key, at));
    b.eventOfNew({ at, actor: op.actor, kind: 'comment', key: s.key }, 'last_comment');
  },
  answer: (results, op, s, b) => ({ ok: true, key: s.key, comment_id: results[0].results[0].id, mentions: s.mentions, event_ids: eventIdsOf(results, b) }),
});

export const commentAck = (ctx, actor, args = {}) => write(ctx, 'comment.ack', actor, args, {
  async load(op, s) {
    s.raw = Array.isArray(s.args.ids) ? s.args.ids : [];
    s.existing = await q.existingCommentIds(ctx.db, s.raw.map(Number).filter(Number.isInteger));
  },
  prepare(op, s) { s.ids = checkAckIds(s.raw, s.existing); },
  plan: (op, s) => ({ ids: s.ids }),
  write(op, s, b) {
    for (const id of s.plan.ids) b.add(w.insertAck(ctx.db, id, op.actor, s.at));
  },
  dry: (op, s) => ({ ok: true, dry_run: true, acked: s.ids }),
  answer: (results, op, s) => ({ ok: true, acked: s.ids, event_ids: [] }),
});

const CHECKLIST_STATES = ['todo', 'done', 'waived'];

/** The item changes a checklist_set call makes, [{ cur, to }]; an unknown item or state is an argument error. */
function checklistMoves(issue, items, have) {
  const moves = [];
  for (const it of items) {
    const cur = have.get(Number(it.id));
    if (!cur) throw argError(`${issue.key} has no checklist item ${it.id}.`);
    if (!CHECKLIST_STATES.includes(it.state)) throw argError('state is done, todo or waived.');
    if (cur.state !== it.state) moves.push({ cur, to: it.state });
  }
  return moves;
}

/** A checklist_set's rows that go to waived, and the comment that says so on their ground. */
function waiverOf(args, moves) {
  const waived = moves.filter((m) => m.to === 'waived').map((m) => m.cur);
  if (!waived.length) return null;
  if (typeof args.ground !== 'string' || !args.ground.trim()) throw argError('a waived item needs a ground: say why it is accepted unmet.');
  const body = waiverComment(waived, args.ground);
  if (body.length > COMMENT_MAX) throw argError(`the waiver's comment is at most ${COMMENT_MAX} characters; this one is ${body.length}.`);
  return body;
}

/**
 * checklist_set: each row's new state with its event; then the policy's
 * write (X2), what the settled rows cause; then the waiver comment (one line
 * an item, its event counted with the call's) and the issue's touch.
 */
export const checklistSet = (ctx, actor, args = {}) => write(ctx, 'checklist.set', actor, args, {
  async load(op, s) {
    await issueOf(ctx, s);
    s.items = Array.isArray(s.args.items) ? s.args.items : [];
    s.waiving = s.items.some((it) => it.state === 'waived');
  },
  async prepare(op, s) {
    if (!s.items.length) throw argError('items is a list of { id, state }.');
    const have = new Map((await q.checklistOf(ctx.db, s.issue.id)).map((c) => [c.id, c]));
    s.moves = checklistMoves(s.issue, s.items, have);
  },
  plan: (op, s) => ({ moves: s.moves, waiver: waiverOf(s.args, s.moves) }),
  write(op, s, b) {
    const { at } = s;
    for (const { cur, to } of s.plan.moves) {
      b.add(w.setChecklistState(ctx.db, cur.id, to, op.actor, at));
      b.event({ at, actor: op.actor, kind: 'checklist_set', key: s.key, item: cur.id, from: cur.state, to });
    }
  },
  after(op, s, b) {
    if (!s.plan.moves.length) return;
    if (s.plan.waiver) {
      commentStatements(ctx, b, { key: s.key, actor: op.actor, body: s.plan.waiver, at: s.at });
      b.eventOfNew({ at: s.at, actor: op.actor, kind: 'comment', key: s.key }, 'last_comment');
    }
    b.add(w.touchIssue(ctx.db, s.key, s.at));
  },
});

/** The statements that put `order` (item ids) at positions 1..n. */
function reorder(ctx, b, key, order) {
  b.add(w.parkPositions(ctx.db, key));
  order.forEach((id, i) => b.add(w.setPosition(ctx.db, id, i + 1)));
}

const position = (value, max) => {
  if (value === undefined || value === null) return max;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > max) throw argError(`position is a whole number from 1 to ${max}.`);
  return n;
};

const checklistText = (args) => oneLine('text', requiredText(args, 'text'), CHECKLIST_TEXT_MAX);

export const checklistAdd = (ctx, actor, args = {}) => write(ctx, 'checklist.add', actor, args, {
  load: (op, s) => issueOf(ctx, s),
  async prepare(op, s) {
    s.text = checklistText(s.args);
    s.cur = await q.checklistOf(ctx.db, s.issue.id);
    s.pos = position(s.args.position, s.cur.length + 1);
  },
  plan: (op, s) => ({ text: s.text, pos: s.pos }),
  write(op, s, b) {
    const { cur, at, plan: { text, pos } } = s;
    if (pos <= cur.length) {
      // The items at and after pos move down one, through parked positions (positions are unique).
      b.add(w.parkPositions(ctx.db, s.key));
      cur.forEach((c, i) => b.add(w.setPosition(ctx.db, c.id, i + 1 >= pos ? i + 2 : i + 1)));
    }
    b.row(w.insertChecklistItem(ctx.db, s.key, pos, text, 'todo', op.actor, at), s.key, pos);
    b.add(w.touchIssue(ctx.db, s.key, at));
    b.eventOfNew({ at, actor: op.actor, kind: 'checklist_add', key: s.key, to: text }, 'item_at', pos);
  },
  answer: (results, op, s, b) => ({ ok: true, key: s.key, item_id: Number(results[results.length - 1].results[0].item), event_ids: eventIdsOf(results, b) }),
});

/** checklist_edit and checklist_remove: the issue, its rows and the one `args.id` names. */
const itemSteps = (ctx) => ({
  load: (op, s) => issueOf(ctx, s),
  async prepare(op, s) {
    s.cur = await q.checklistOf(ctx.db, s.issue.id);
    s.item = s.cur.find((c) => c.id === Number(s.args.id));
    if (!s.item) throw argError(`${s.key} has no checklist item ${s.args.id}.`);
  },
});

/** checklist_edit's new text and position, each only when given and different. */
function editPlan({ args, cur, item }) {
  const out = {};
  if (args.text !== undefined) {
    const text = checklistText(args);
    if (text !== item.text) out.text = text;
  }
  if (args.position !== undefined) {
    const pos = position(args.position, cur.length);
    if (pos !== item.position) out.pos = pos;
  }
  return out;
}

export const checklistEdit = (ctx, actor, args = {}) => write(ctx, 'checklist.edit', actor, args, {
  ...itemSteps(ctx),
  plan: (op, s) => editPlan(s),
  write(op, s, b) {
    const { cur, item, at, plan } = s;
    if (plan.text !== undefined) {
      b.add(w.setChecklistText(ctx.db, item.id, plan.text, op.actor, at));
      b.event({ at, actor: op.actor, kind: 'checklist_edit', key: s.key, item: item.id, field: 'text', from: item.text, to: plan.text });
    }
    if (plan.pos !== undefined) {
      const order = cur.map((c) => c.id).filter((id) => id !== item.id);
      order.splice(plan.pos - 1, 0, item.id);
      reorder(ctx, b, s.key, order);
      b.event({ at, actor: op.actor, kind: 'checklist_edit', key: s.key, item: item.id, field: 'position', from: item.position, to: plan.pos });
    }
    if (b.statements.length) b.add(w.touchIssue(ctx.db, s.key, at));
  },
});

export const checklistRemove = (ctx, actor, args = {}) => write(ctx, 'checklist.remove', actor, args, {
  ...itemSteps(ctx),
  plan: (op, s) => ({ item: s.item.id, rest: s.cur.filter((c) => c.id !== s.item.id).map((c) => c.id) }),
  write(op, s, b) {
    const { item, at, plan } = s;
    b.add(w.deleteChecklistItem(ctx.db, plan.item));
    b.event({ at, actor: op.actor, kind: 'checklist_remove', key: s.key, item: item.id, from: item.text });
    if (plan.rest.length) reorder(ctx, b, s.key, plan.rest);
    b.add(w.touchIssue(ctx.db, s.key, at));
  },
});

/** The two ends of a link call, live, as rows and as rule state; the answer names the blocker. */
async function endsOf(ctx, s) {
  s.rows = { blocker: await live(ctx, s.args.blocker), blocked: await live(ctx, s.args.blocked) };
  s.link = { blocker: stateOf(s.rows.blocker), blocked: stateOf(s.rows.blocked) };
  s.key = s.link.blocker.key;
}

/** A link's answer: its events, never the issue read back. */
const linkAnswer = (results, op, s, b) => ({ ok: true, key: s.key, event_ids: eventIdsOf(results, b) });

/** A link's two keys, as V4 checked them. */
const linkPlan = (s) => ({ blocker: s.link.blocker.key, blocked: s.link.blocked.key });

export const linkSet = (ctx, actor, args = {}) => write(ctx, 'link.set', actor, args, {
  async load(op, s) {
    await endsOf(ctx, s);
    if (await q.linkExists(ctx.db, s.rows.blocker.id, s.rows.blocked.id)) return { ok: true, key: s.key, event_ids: [], unchanged: true };
    s.edges = await q.linkEdges(ctx.db);
    return undefined;
  },
  prepare: (op, s) => checkLinkProjects(s.link.blocker, s.link.blocked),
  plan: (op, s) => linkPlan(s),
  write(op, s, b) {
    const { plan: { blocker, blocked }, at } = s;
    b.add(w.insertLink(ctx.db, blocker, blocked, op.actor, at));
    b.event({ at, actor: op.actor, kind: 'link_add', key: blocker, field: 'blocks', item: blocked });
    b.event({ at, actor: op.actor, kind: 'link_add', key: blocked, field: 'blocked_by', item: blocker });
    b.add(w.touchIssue(ctx.db, blocker, at));
    b.add(w.touchIssue(ctx.db, blocked, at));
  },
  answer: linkAnswer,
});

export const linkRemove = (ctx, actor, args = {}) => write(ctx, 'link.remove', actor, args, {
  load: (op, s) => endsOf(ctx, s),
  async prepare(op, s) {
    if (!(await q.linkExists(ctx.db, s.rows.blocker.id, s.rows.blocked.id))) throw argError(`${s.link.blocker.key} does not block ${s.link.blocked.key}.`);
  },
  plan: (op, s) => linkPlan(s),
  write(op, s, b) {
    const { plan: { blocker, blocked }, at } = s;
    b.add(w.deleteLink(ctx.db, blocker, blocked));
    b.event({ at, actor: op.actor, kind: 'link_remove', key: blocker, field: 'blocks', item: blocked });
    b.event({ at, actor: op.actor, kind: 'link_remove', key: blocked, field: 'blocked_by', item: blocker });
  },
  answer: linkAnswer,
});
