/**
 * Organizations and projects: org_create, org_update, project_create,
 * project_update on the write pipeline, and the read projects_get. Their
 * events are rows of project_events, since the board's hang on an issue; an
 * answer names the organization or the project, not an issue's key.
 */
import { argError } from '../domain/refusal.js';
import { checkEnum, oneLine, requiredText } from '../rules/general.js';
import { PROJECT_STATUSES, checkClosing, checkProjectOwner } from '../rules/projects.js';
import * as q from '../queries/projects.js';
import { write } from './context.js';

const ID = /^[a-z][a-z0-9-]{0,39}$/;
const NAME_MAX = 80;

const idArg = (args, name) => requiredText(args, name).toLowerCase();

function newId(args, name) {
  const id = idArg(args, name);
  if (!ID.test(id)) throw argError(`${name} is a letter, then letters, digits or hyphens, at most 40 characters; "${id}" is not.`);
  return id;
}

const nameArg = (args) => oneLine('name', requiredText(args, 'name'), NAME_MAX);

/** The project a filter or an epic's argument names; refuses one that does not exist. */
export async function projectArg(ctx, input, name = 'project') {
  const id = idArg({ [name]: input }, name);
  const row = await q.projectById(ctx.db, id);
  if (!row) throw argError(`No project ${id}.`);
  return row;
}

async function orgArg(ctx, args, name) {
  const id = idArg(args, name);
  const row = await q.orgById(ctx.db, id);
  if (!row) throw argError(`No organization ${id}.`);
  return row;
}

/** One write of `noun` ("org" or "project"): P1 before its own `prepare`, its answers naming `s.id`. */
const change = (ctx, noun, name, actor, args, steps) => write(ctx, name, actor, args, {
  ...steps,
  async prepare(op, s) {
    checkProjectOwner(op.actor, ctx.actors(op.actor));
    await steps.prepare(op, s);
  },
  unchanged: (op, s) => ({ ok: true, [noun]: s.id, unchanged: true }),
  dry: (op, s) => ({ ok: true, dry_run: true, [noun]: s.id }),
  answer: (results, op, s) => ({ ok: true, [noun]: s.id }),
});

export const orgCreate = (ctx, actor, args = {}) => change(ctx, 'org', 'org.create', actor, args, {
  async prepare(op, s) {
    s.id = newId(s.args, 'id');
    if (await q.orgById(ctx.db, s.id)) throw argError(`The organization ${s.id} exists.`);
  },
  plan: (op, s) => ({ name: nameArg(s.args) }),
  write(op, s, b) {
    b.add(q.insertOrg(ctx.db, { id: s.id, name: s.plan.name, actor: op.actor, at: s.at }));
    b.add(q.insertProjectEvent(ctx.db, { at: s.at, actor: op.actor, kind: 'create', org: s.id, to: s.plan.name }));
  },
});

export const orgUpdate = (ctx, actor, args = {}) => change(ctx, 'org', 'org.update', actor, args, {
  async prepare(op, s) {
    s.org = await orgArg(ctx, s.args, 'id');
    s.id = s.org.id;
  },
  plan: (op, s) => ({ name: nameArg(s.args) }),
  write(op, s, b) {
    const { org, plan: { name } } = s;
    if (name === org.name) return;
    b.add(q.renameOrg(ctx.db, org.id, name));
    b.add(q.insertProjectEvent(ctx.db, { at: s.at, actor: op.actor, kind: 'name', org: org.id, from: org.name, to: name }));
  },
});

export const projectCreate = (ctx, actor, args = {}) => change(ctx, 'project', 'project.create', actor, args, {
  async prepare(op, s) {
    s.org = await orgArg(ctx, s.args, 'org');
    s.id = newId(s.args, 'id');
    if (await q.projectById(ctx.db, s.id)) throw argError(`The project ${s.id} exists.`);
  },
  plan(op, s) {
    const { status = 'active' } = s.args;
    checkEnum('status', status, PROJECT_STATUSES);
    return { name: nameArg(s.args), status };
  },
  write(op, s, b) {
    const { id, org, plan: { name, status }, at } = s;
    b.add(q.insertProject(ctx.db, { id, org: org.id, name, status, actor: op.actor, at }));
    b.add(q.insertProjectEvent(ctx.db, { at, actor: op.actor, kind: 'create', org: org.id, project: id, to: status }));
  },
});

export const projectUpdate = (ctx, actor, args = {}) => change(ctx, 'project', 'project.update', actor, args, {
  async prepare(op, s) {
    s.project = await projectArg(ctx, s.args.id, 'id');
    s.id = s.project.id;
    if (s.args.status === 'closed') checkClosing(s.id, await q.openEpicKeys(ctx.db, s.id));
  },
  plan(op, s) {
    const { status = s.project.status } = s.args;
    checkEnum('status', status, PROJECT_STATUSES);
    return { name: s.args.name === undefined ? s.project.name : nameArg(s.args), status };
  },
  write(op, s, b) {
    const { project, plan, at } = s;
    const changed = ['name', 'status'].filter((f) => plan[f] !== project[f]);
    if (!changed.length) return;
    b.add(q.updateProject(ctx.db, project.id, plan));
    for (const kind of changed) {
      b.add(q.insertProjectEvent(ctx.db, { at, actor: op.actor, kind, org: project.org, project: project.id, from: project[kind], to: plan[kind] }));
    }
  },
});

/** Every organization with its projects, by name, each with its epics and tasks counted, open and all. */
export async function projects(ctx) {
  const [orgs, rows] = (await ctx.db.batch([q.allOrgs(ctx.db), q.allProjects(ctx.db)])).map((r) => r.results);
  return {
    organizations: orgs.map((o) => ({
      ...o,
      projects: rows.filter((p) => p.org === o.id).map((p) => ({
        id: p.id, name: p.name, status: p.status, epics: { open: p.epics_open, total: p.epics_total }, tasks: { open: p.tasks_open, total: p.tasks_total },
      })),
    })),
  };
}
