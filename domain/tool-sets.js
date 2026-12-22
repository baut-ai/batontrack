/**
 * The tools a connection's actor lists and may call: an allow-list. The
 * policy answers `setFor(actor)` (`tools.setFor`), the tool names of that
 * actor's set or nothing; an actor it gives no set holds no tool. A tool the
 * catalog gains reaches exactly the actors whose set names it, so a policy
 * that builds a set from TOOL_NAMES opens every new tool to that set's actors;
 * one that writes its sets out keeps a new tool closed until it names it.
 * Listing a tool is not the boundary: a call checks the set first.
 */

/** Every tool the tracker serves, in the order it lists them. Frozen: no importer widens it. */
export const TOOL_NAMES = /* @__PURE__ */ Object.freeze([
  'whoami', 'task_get', 'tasks_query', 'task_create', 'task_update', 'reviewer_set', 'task_transition',
  'description_set', 'comment_add', 'comment_ack', 'checklist_set', 'checklist_add', 'checklist_edit',
  'checklist_remove', 'link_set', 'link_remove', 'epic_create', 'epic_update', 'epic_rollover', 'archive_get', 'roadmap_get',
  'projects_get', 'org_create', 'org_update', 'project_create', 'project_update',
]);

/**
 * The tools `actor` lists and may call: a copy of the set `setFor` answers, or
 * none when it answers no list. A copy, so no caller changes a policy's set.
 */
export const allowedTools = (setFor, actor) => {
  const set = setFor(actor);
  return Array.isArray(set) ? [...set] : [];
};

/** The answer to a call of a tool outside the actor's set. */
export const unknownToolText = (name, actor) => `Unknown tool ${name} for actor ${actor}.`;
