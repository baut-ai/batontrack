/**
 * The MCP tool catalog: each tool's definition, in neutral words, and the
 * dispatch from a tool name to an operation of the tracker. What a
 * connection lists is its actor's set (domain/tool-sets.js), each definition
 * as the policy words it (X7 `tools.text`) with the policy's own arguments
 * added (X7 `tools.args`), built once per policy by `definitionsOf`.
 */

const str = (description) => ({ type: 'string', description });
const strs = (description) => ({ type: 'array', items: { type: 'string' }, description });
const DRY = { dry_run: { type: 'boolean', description: 'Run every rule and write nothing.' } };
const RET = { return: { type: 'string', enum: ['issue'], description: 'Add the issue as it now stands.' } };
const KEY = { key: str('t<n>, e<n>, or a legacy key') };

const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

/** Every tool's definition, in the order a list names them. */
export const TOOL_DEFS = /* @__PURE__ */ Object.freeze([
  { name: 'whoami', description: 'The actor this connection names.', inputSchema: obj({}) },
  { name: 'task_get', description: 'One issue: fields, labels, links, checklist, every comment with its acks, the last 20 events. A legacy key resolves to the live issue or the archive.',
    inputSchema: obj({ ...KEY }, ['key']) },
  { name: 'tasks_query', description: 'A named view, never cut short. Every page carries total and a cursor.',
    inputSchema: obj({
      view: str('the view name'), role: str('default: your own actor'), since: str('ISO time, for inbox and events'),
      status: str('board, epics'), assignee: str('board'), reviewer: str('board'), epic: str('board, epic_children'), label: str('board'),
      days: { type: 'number', description: 'done_recent, default 7' }, text: str('search'), key: str('events'), who: str('events: an actor'),
      project: str('a project id: its issues alone, in every view but inbox and events'),
      full: { type: 'boolean', description: 'Issue shape instead of Row' }, limit: { type: 'number' }, cursor: str('from the previous page'),
    }, ['view']) },
  { name: 'task_create', description: 'A task in Selected, in an open epic, with its assignee, its reviewer and its checklist. Refused with the rule\'s name otherwise.',
    inputSchema: obj({
      epic: str('the open epic, e<n>'), summary: str('one line'), assignee: str('a participant'), reviewer: str('a participant, not the assignee'),
      labels: strs('labels from the registry'),
      priority: str('Highest, High, Medium, Low, Lowest'), checklist: strs('the checklist, one item per entry'), description: str('Markdown'),
      blocks: strs('keys this task blocks'), blocked_by: strs('keys that block it'), start_at: str('YYYY-MM-DD'), flag: { type: 'boolean', description: 'a question for an owner' },
      ...DRY, ...RET,
    }, ['epic', 'summary', 'assignee', 'reviewer', 'priority', 'checklist']) },
  { name: 'task_update', description: 'Summary, priority, labels to add or remove, start_at, the flag, the epic, the assignee.',
    inputSchema: obj({ ...KEY, summary: str('one line'), priority: str('priority name'), labels_add: strs('labels'), labels_remove: strs('labels'),
      start_at: str('YYYY-MM-DD; an empty string clears it'), flag: { type: 'boolean' }, epic: str('e<n>'), assignee: str('a participant'),
      ...DRY, ...RET }, ['key']) },
  { name: 'reviewer_set', description: 'Replaces the task\'s reviewer.',
    inputSchema: obj({ ...KEY, reviewer: str('a participant'), ...DRY, ...RET }, ['key', 'reviewer']) },
  { name: 'task_transition', description: 'Moves an issue by status name; Done needs a resolution, done or cancelled.',
    inputSchema: obj({ ...KEY, to: str('Selected, In Progress, In Review, QA, Done'), resolution: str('done or cancelled, with Done'), ...DRY, ...RET }, ['key', 'to']) },
  { name: 'description_set', description: 'Replaces the Markdown description and keeps a revision.',
    inputSchema: obj({ ...KEY, description: str('Markdown'), ...DRY, ...RET }, ['key', 'description']) },
  { name: 'comment_add', description: 'One flat Markdown comment; @<id> mentions a participant.',
    inputSchema: obj({ ...KEY, body: str('Markdown'), ...DRY }, ['key', 'body']) },
  { name: 'comment_ack', description: 'Marks comments as seen, without writing one. Idempotent.',
    inputSchema: obj({ ids: { type: 'array', items: { type: 'number' }, description: 'comment ids' }, ...DRY }, ['ids']) },
  { name: 'checklist_set', description: 'Ticks or unticks checklist items. Waiving one needs a ground, which the server writes as a comment.',
    inputSchema: obj({ ...KEY, items: { type: 'array', items: obj({ id: { type: 'number' }, state: { type: 'string', enum: ['done', 'todo', 'waived'] } }, ['id', 'state']) },
      ground: str('required when an item goes to waived: why the reviewer accepts it unmet'), ...DRY, ...RET }, ['key', 'items']) },
  { name: 'checklist_add', description: 'Adds a checklist item.', inputSchema: obj({ ...KEY, text: str('one line'), position: { type: 'number' }, ...DRY }, ['key', 'text']) },
  { name: 'checklist_edit', description: 'Rewords or moves a checklist item.',
    inputSchema: obj({ ...KEY, id: { type: 'number' }, text: str('one line'), position: { type: 'number' }, ...DRY, ...RET }, ['key', 'id']) },
  { name: 'checklist_remove', description: 'Removes a checklist item; its text survives in the event.', inputSchema: obj({ ...KEY, id: { type: 'number' }, ...DRY, ...RET }, ['key', 'id']) },
  { name: 'link_set', description: 'blocker blocks blocked; a cycle is refused.', inputSchema: obj({ blocker: str('task key'), blocked: str('task key'), ...DRY }, ['blocker', 'blocked']) },
  { name: 'link_remove', description: 'Removes a blocks link.', inputSchema: obj({ blocker: str('task key'), blocked: str('task key'), ...DRY }, ['blocker', 'blocked']) },
  { name: 'epic_create', description: 'An epic in Selected.',
    inputSchema: obj({ summary: str('one line'), priority: str('priority name'), labels: strs('labels from the registry'), description: str('Markdown'), checklist: strs('the checklist'),
      project: str('the project it belongs to'), ...DRY, ...RET },
      ['summary', 'priority', 'labels', 'description']) },
  { name: 'epic_update', description: 'An epic\'s summary, priority, labels, and its project when it has none: an epic does not leave one.',
    inputSchema: obj({ ...KEY, summary: str('one line'), priority: str('priority name'), labels_add: strs('labels'), labels_remove: strs('labels'), project: str('a project id'),
      ...DRY, ...RET }, ['key']) },
  { name: 'epic_rollover', description: 'Continues a full epic in a new one: its summary numbered on, description, checklist, priority, labels and creator; every open task moves there; the old epic closes.',
    inputSchema: obj({ key: str('the open epic, e<n>'), ...DRY, ...RET }, ['key']) },
  { name: 'archive_get', description: 'An archived issue by its legacy key.', inputSchema: obj({ key: str('the legacy key') }, ['key']) },
  { name: 'roadmap_get', description: 'The roadmap: each epic chain with its roadmap-labelled tasks, their state, what blocks them and who acts next.',
    inputSchema: obj({ project: str('a project id: its epics alone') }) },
  { name: 'projects_get', description: 'Every organization with its projects: status, and the epics and tasks of each, open and all.', inputSchema: obj({}) },
  { name: 'org_create', description: 'An organization, which holds projects. An owner\'s.',
    inputSchema: obj({ id: str('short, lower-case, never changes'), name: str('one line'), ...DRY }, ['id', 'name']) },
  { name: 'org_update', description: 'Renames an organization. An owner\'s.', inputSchema: obj({ id: str('the organization'), name: str('one line'), ...DRY }, ['id', 'name']) },
  { name: 'project_create', description: 'A project of an organization: epics belong to it, their tasks with them. An owner\'s.',
    inputSchema: obj({ org: str('the organization'), id: str('short, lower-case, never changes'), name: str('one line'), status: str('draft, active (the default), paused or closed'), ...DRY },
      ['org', 'id', 'name']) },
  { name: 'project_update', description: 'A project\'s name and status; closed needs its epics Done. An owner\'s.',
    inputSchema: obj({ id: str('the project'), name: str('one line'), status: str('draft, active, paused or closed'), ...DRY }, ['id']) },
]);

/** Tool name -> (tracker, actor, args) => result. */
export const DISPATCH = /* @__PURE__ */ Object.freeze({
  whoami: (t, actor) => t.whoami(actor),
  task_get: (t, actor, a) => t.get(actor, a),
  tasks_query: (t, actor, a) => t.query(actor, a),
  task_create: (t, actor, a) => t.create(actor, a),
  task_update: (t, actor, a) => t.update(actor, a),
  reviewer_set: (t, actor, a) => t.reviewerSet(actor, a),
  task_transition: (t, actor, a) => t.transition(actor, a),
  description_set: (t, actor, a) => t.descriptionSet(actor, a),
  comment_add: (t, actor, a) => t.commentAdd(actor, a),
  comment_ack: (t, actor, a) => t.commentAck(actor, a),
  checklist_set: (t, actor, a) => t.checklistSet(actor, a),
  checklist_add: (t, actor, a) => t.checklistAdd(actor, a),
  checklist_edit: (t, actor, a) => t.checklistEdit(actor, a),
  checklist_remove: (t, actor, a) => t.checklistRemove(actor, a),
  link_set: (t, actor, a) => t.linkSet(actor, a),
  link_remove: (t, actor, a) => t.linkRemove(actor, a),
  epic_create: (t, actor, a) => t.epicCreate(actor, a),
  epic_update: (t, actor, a) => t.epicUpdate(actor, a),
  epic_rollover: (t, actor, a) => t.epicRollover(actor, a),
  archive_get: (t, actor, a) => t.archiveGet(actor, a),
  roadmap_get: (t, actor, a) => t.roadmap(actor, a),
  projects_get: (t, actor) => t.projects(actor),
  org_create: (t, actor, a) => t.orgCreate(actor, a),
  org_update: (t, actor, a) => t.orgUpdate(actor, a),
  project_create: (t, actor, a) => t.projectCreate(actor, a),
  project_update: (t, actor, a) => t.projectUpdate(actor, a),
});

/** The properties with the policy's arguments added before the common ones (dry_run, return), else last. */
function withArgs(properties, extra) {
  if (!extra) return properties;
  const out = {};
  let placed = false;
  for (const [name, schema] of Object.entries(properties)) {
    if (!placed && (name === 'dry_run' || name === 'return')) {
      Object.assign(out, extra);
      placed = true;
    }
    out[name] = schema;
  }
  return placed ? out : { ...out, ...extra };
}

/** One definition as the policy words it, with its arguments. */
function definitionOf(def, tools) {
  const said = (prop, text) => (tools.text ? tools.text(def.name, prop, text) ?? text : text);
  const schema = def.inputSchema;
  const properties = Object.fromEntries(Object.entries(schema.properties).map(([name, p]) => [name,
    p.description === undefined ? p : { ...p, description: said(name, p.description) }]));
  return {
    name: def.name,
    description: said(null, def.description),
    inputSchema: { ...schema, properties: withArgs(properties, tools.args?.[def.name]) },
  };
}

const built = /* @__PURE__ */ new WeakMap();

/** The catalog as `policy` words it and extends it, built once per policy. */
export function definitionsOf(policy) {
  if (!built.has(policy)) built.set(policy, Object.freeze(TOOL_DEFS.map((def) => definitionOf(def, policy.tools))));
  return built.get(policy);
}
