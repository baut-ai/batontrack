/**
 * The rules of organizations and projects. Pure: rows as rule state in, a
 * Refusal thrown or nothing. An issue's `project` is its epic's, null for an
 * epic without one and its tasks; such an issue is bound by none of these,
 * so a tracker without projects meets no new refusal.
 *
 *   P1  an organization and a project are an owner's to create and change
 *   P2  an epic takes its project once and a task stays in it; a blocks link
 *       joins no two projects, and a rollover chain is in one
 *   P3  a closed project has no open epic
 *
 * They are held where the operations read their rows (`prepare`), so no
 * policy replaces one.
 */
import { Refusal } from '../domain/refusal.js';

export const PROJECT_STATUSES = /* @__PURE__ */ Object.freeze(['draft', 'active', 'paused', 'closed']);

/** P1. `who` is the actor to the base rules. */
export function checkProjectOwner(actor, who) {
  if (who?.level !== 'owner') throw new Refusal('P1', 'owner-keeps-projects', `${actor} may not change organizations or projects: an owner does.`);
}

const other = (a, b) => Boolean(a) && Boolean(b) && a !== b;

/** P2: a link of two issues, each { key, project }; the task being created has no key yet. */
export function checkLinkProjects(a, b) {
  if (other(a.project, b.project)) {
    throw new Refusal('P2', 'one-project', `A link stays in one project: ${a.key ?? 'the new task'} is in ${a.project}, ${b.key} in ${b.project}.`);
  }
}

/** P2: a task moved to another epic keeps its project. */
export function checkTaskMove(task, epic) {
  if (task.project && task.project !== epic.project) {
    throw new Refusal('P2', 'one-project', `${task.key} stays in its project ${task.project}; ${epic.key} is in ${epic.project ?? 'none'}.`);
  }
}

/** P2: an epic that has a project keeps it. */
export function checkEpicProject(epic, project) {
  if (other(epic.project, project)) throw new Refusal('P2', 'one-project', `${epic.key} is in the project ${epic.project} and does not leave it.`);
}

/** P2: what already ties issues joining `project` to another one: a link, or an epic of the chain; null for nothing. */
export function checkTies(project, { link = null, chained = null }) {
  if (link) throw new Refusal('P2', 'one-project', `${link.blocker} blocks ${link.blocked}, which would then join ${project} and ${link.project}: remove the link first.`);
  if (chained) throw new Refusal('P2', 'one-project', `${chained.key} of the same rollover chain is in ${chained.project}.`);
}

/** P3: an epic that is, or becomes, open is in no closed project. */
export function checkOpenProject(project) {
  if (project?.status === 'closed') throw new Refusal('P3', 'closed-project', `The project ${project.id} is closed and takes no open epic.`);
}

/** P3: a project closes once its epics are done. `open` are the keys of its open epics. */
export function checkClosing(id, open) {
  if (open.length) throw new Refusal('P3', 'closed-project', `${id} has open epics (${open.join(', ')}): close them first.`);
}
