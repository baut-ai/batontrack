/**
 * The tracker: every operation an instance's surfaces call (MCP tools, RPC
 * entrypoints, REST), bound to one database and one policy. Each write runs
 * on the write pipeline (pipeline.js): its reads, the base rules and the
 * policy's, its statements and events as one D1 batch, or nothing at all on
 * a refusal or a dry run. The actor is always the first argument and comes
 * from the connection.
 *
 * createTracker({ db, now, policy, identity }):
 *   db        the D1 database, or one that answers as it does
 *   now       the clock, ISO instants; the wall clock by default
 *   policy    what definePolicy returned, refused at the start otherwise
 *   identity  who an actor is (X5): `actor(id)` answering { type, level, ... }
 *             or null. Without one, the policy's `actors` answer; a policy
 *             that names no actors reads the participants of `db`
 *             (auth/participants.js), once at the start of every call, so a
 *             disable holds from the next call on.
 *
 * What the policy holds the tracker reads: `legacyKeys` for every key
 * argument, `labels` for what a write may add, `tools.setFor` for an actor's
 * tools, `tools.whoami` for the tool whoami, `fields` on every full read, `views` for tasks_query, `rules` and
 * `write` on every write.
 */
import { createRegistry } from './domain/registry.js';
import { allowedTools } from './domain/tool-sets.js';
import { isoOf } from './domain/vocab.js';
import { isPolicy, NO_ACTORS } from './policy.js';
import { participantsIdentity, readsParticipants } from './auth/participants.js';
import { VIEWS } from './queries/views.js';
import { legacyForm, live } from './ops/context.js';
import * as reads from './ops/reads.js';
import * as taskWrites from './ops/task-writes.js';
import * as contentWrites from './ops/content-writes.js';
import { roadmap } from './ops/roadmap.js';
import * as projects from './ops/projects.js';

const NONE = /* @__PURE__ */ Object.freeze({});

/** Who an actor is to the base rules: the identity's answer once an instance gives one, else the policy's. */
function actorsOf(policy, identity) {
  if (identity === undefined || identity === null) return policy.actors;
  if (typeof identity !== 'object' || typeof identity.actor !== 'function') throw new TypeError('identity answers actor(id).');
  if (identity.actor.constructor?.name === 'AsyncFunction') {
    throw new TypeError('identity.actor(id) answers at once; an identity that reads a database gives known(), one read per call, as participantsIdentity does.');
  }
  return (id) => {
    const who = identity.actor(id);
    if (typeof who?.then === 'function') throw new TypeError('identity.actor(id) answered a promise: an identity that reads a database gives known().');
    return who;
  };
}

/** The identity that answers from the participants: the one given, or the default when neither it nor the policy names actors. */
function participantsOf(policy, identity, db) {
  if (identity === undefined || identity === null) return policy.actors === NO_ACTORS ? participantsIdentity(db) : null;
  return readsParticipants(identity) ? identity : null;
}

export function createTracker({ db, now = () => isoOf(Date.now()), policy, identity } = {}) {
  if (!isPolicy(policy)) throw new TypeError('createTracker takes the policy definePolicy returned.');
  const registry = policy.labels ? createRegistry(policy.labels) : null;
  const people = participantsOf(policy, identity, db);
  const ctx = {
    db,
    now,
    policy,
    actors: people ? NO_ACTORS : actorsOf(policy, identity),
    fields: policy.fields,
    views: policy.views ?? VIEWS,
    registry: () => (registry ? registry.current() : NONE),
    legacyForm: legacyForm(policy),
  };
  const withReads = (c) => {
    c.live = (input, opts) => live(c, input, opts);
    c.expand = (key) => reads.get(c, null, { key });
    return c;
  };
  withReads(ctx);
  /** The context of one call: with the participants, as read at its start. */
  const callCtx = people
    ? async () => {
      const known = await people.known();
      return withReads({ ...ctx, actors: (id) => known.get(id) ?? null });
    }
    : null;
  const bind = (f) => (callCtx ? async (...args) => f(await callCtx(), ...args) : (...args) => f(ctx, ...args));
  /** Who an actor is to the base rules, as `{ actor, type, level }`. */
  const whoIs = (c, actor) => {
    const known = c.actors(actor);
    return { actor, type: known?.type ?? null, level: known?.level ?? null };
  };
  /** The tool whoami: the policy's answer, else who the actor is to the base rules. */
  const whoami = policy.tools.whoami
    ? (actor) => policy.tools.whoami(actor)
    : bind(whoIs);
  return {
    db,
    policy,
    tools: (actor) => allowedTools(policy.tools.setFor, actor),
    whoami,
    live: ctx.live,
    get: bind(reads.get),
    query: bind(reads.query),
    archiveGet: bind(reads.archiveGet),
    roadmap: bind(roadmap),
    projects: bind(projects.projects),
    board: bind(reads.board),
    epics: bind(reads.epics),
    done: bind(reads.done),
    doneWindow: bind(reads.doneWindow),
    children: bind(reads.children),
    issues: bind(reads.issues),
    resolve: bind(reads.resolve),
    inbox: bind(reads.inbox),
    create: bind(taskWrites.create),
    epicCreate: bind(taskWrites.epicCreate),
    update: bind(taskWrites.update),
    epicUpdate: bind(taskWrites.epicUpdate),
    epicRollover: bind(taskWrites.epicRollover),
    reviewerSet: bind(taskWrites.reviewerSet),
    transition: bind(taskWrites.transition),
    descriptionSet: bind(taskWrites.descriptionSet),
    commentAdd: bind(contentWrites.commentAdd),
    commentAck: bind(contentWrites.commentAck),
    checklistSet: bind(contentWrites.checklistSet),
    checklistAdd: bind(contentWrites.checklistAdd),
    checklistEdit: bind(contentWrites.checklistEdit),
    checklistRemove: bind(contentWrites.checklistRemove),
    linkSet: bind(contentWrites.linkSet),
    linkRemove: bind(contentWrites.linkRemove),
    orgCreate: bind(projects.orgCreate),
    orgUpdate: bind(projects.orgUpdate),
    projectCreate: bind(projects.projectCreate),
    projectUpdate: bind(projects.projectUpdate),
  };
}
