/**
 * The named views of tasks_query: one SQL read each, with its count, never cut
 * short. SQL only; the Row shape is domain/shapes.js. A policy's views
 * (`views`) are read the same way: (params, today) -> { where, binds, order },
 * the where naming the Row's columns, the epic's key as `p.key`.
 */

const STATUS_ORDER = "CASE i.status WHEN 'Selected' THEN 0 WHEN 'In Progress' THEN 1 WHEN 'In Review' THEN 2 WHEN 'QA' THEN 3 ELSE 4 END";
const PRIORITY_ORDER = "CASE i.priority WHEN 'Highest' THEN 0 WHEN 'High' THEN 1 WHEN 'Medium' THEN 2 WHEN 'Low' THEN 3 ELSE 4 END";

/** A view row: the issue's Row columns, counts included. */
export const ROW_SELECT = `SELECT i.id, i.key, i.kind, i.legacy_key, i.summary, i.status, i.resolution, i.priority, p.key AS epic, COALESCE(i.project, p.project) AS project,
  i.assignee, i.reviewer, i.created_by, i.start_at, i.flagged_at, i.flagged_by, i.updated_at, i.resolved_at,
  (SELECT json_group_array(label) FROM (SELECT label FROM issue_labels WHERE issue_id = i.id ORDER BY label)) AS labels_json,
  (SELECT count(*) FROM links l JOIN issues b ON b.id = l.blocker_id WHERE l.blocked_id = i.id AND b.status <> 'Done') AS blocked_by_open,
  (SELECT count(*) FROM links l JOIN issues b ON b.id = l.blocked_id WHERE l.blocker_id = i.id AND b.status <> 'Done') AS blocks_open,
  (SELECT count(*) FROM checklist_items c WHERE c.issue_id = i.id AND c.state = 'done') AS checklist_done,
  (SELECT count(*) FROM checklist_items c WHERE c.issue_id = i.id AND c.state = 'waived') AS checklist_waived,
  (SELECT count(*) FROM checklist_items c WHERE c.issue_id = i.id) AS checklist_total
  FROM issues i LEFT JOIN issues p ON p.id = i.parent_id`;

const hasLabel = (param) => `EXISTS (SELECT 1 FROM issue_labels x WHERE x.issue_id = i.id AND x.label = ${param})`;

/** The engine's views: (params, today) -> { where, binds, order }. */
export const VIEWS = {
  my_queue: ({ role }, today) => ({
    where: "i.kind = 'task' AND i.status <> 'Done' AND i.assignee = ?",
    binds: [role],
    order: `(i.flagged_at IS NULL AND (i.start_at IS NULL OR i.start_at <= '${today}') AND blocked_by_open = 0) DESC, ${PRIORITY_ORDER}, i.num`,
  }),
  my_reviews: ({ role }) => ({
    where: "i.kind = 'task' AND i.status IN ('In Review', 'QA') AND i.reviewer = ?",
    binds: [role],
    order: `${PRIORITY_ORDER}, i.updated_at`,
  }),
  board: ({ status, assignee, reviewer, epic, label }) => {
    const parts = ["i.status <> 'Done'"];
    const binds = [];
    if (status) { parts.push('i.status = ?'); binds.push(status); }
    if (assignee) { parts.push('i.assignee = ?'); binds.push(assignee); }
    if (reviewer) { parts.push('i.reviewer = ?'); binds.push(reviewer); }
    if (epic) { parts.push('p.key = ?'); binds.push(epic); }
    if (label) { parts.push(hasLabel('?')); binds.push(label); }
    return { where: parts.join(' AND '), binds, order: `${STATUS_ORDER}, ${PRIORITY_ORDER}, i.kind, i.num` };
  },
  epics: ({ status }) => ({
    where: status ? "i.kind = 'epic' AND i.status = ?" : "i.kind = 'epic'",
    binds: status ? [status] : [],
    order: `${PRIORITY_ORDER}, i.num`,
  }),
  epic_children: ({ epic }) => ({ where: "i.kind = 'task' AND p.key = ?", binds: [epic], order: `${STATUS_ORDER}, i.num` }),
  done_recent: ({ since }) => ({ where: "i.status = 'Done' AND i.resolved_at >= ?", binds: [since], order: 'i.resolved_at DESC, i.num' }),
  flagged: () => ({ where: "i.status <> 'Done' AND i.flagged_at IS NOT NULL", binds: [], order: 'i.flagged_at, i.num' }),
  search: ({ text }) => ({
    where: 'lower(i.key) = ?1 OR upper(i.legacy_key) = upper(?1) OR i.summary LIKE ?2',
    binds: [String(text).toLowerCase(), `%${String(text).replace(/[%_]/g, '')}%`],
    order: `${STATUS_ORDER}, i.num`,
  }),
};

/**
 * One page of a view, `view` one of VIEWS or a policy's: { total, rows }, of
 * one project's issues when `project` names it. The view's where may name the
 * computed columns, so the read wraps ROW_SELECT once.
 */
export async function readView(db, view, params, { today, limit, offset, project = null }) {
  const v = view(params, today);
  const inner = `SELECT * FROM (${ROW_SELECT.replace('SELECT i.id,', 'SELECT i.num, i.id,')}) AS i`;
  const own = v.where.replace(/\bp\.key\b/g, 'i.epic');
  const where = project ? `(${own}) AND i.project = ?` : own;
  const order = v.order;
  const binds = project ? [...v.binds, project] : v.binds;
  const total = await db.prepare(`SELECT count(*) AS n FROM (${inner}) AS i WHERE ${where}`).bind(...binds).first('n');
  const rows = (await db.prepare(`SELECT * FROM (${inner}) AS i WHERE ${where} ORDER BY ${order} LIMIT ${Number(limit)} OFFSET ${Number(offset)}`)
    .bind(...binds).all()).results;
  return { total, rows };
}

/**
 * The epic_children view of many epics, a statement for one D1 batch: the
 * tasks under any of `parentIds`, by status order then key number, each row's
 * `epic` its parent's key. Neither paged nor counted: the reader cuts each
 * epic's list where the view's page would.
 */
export const childRowsOf = (db, parentIds) => db.prepare(`${ROW_SELECT}
  WHERE i.kind = 'task' AND i.parent_id IN (${parentIds.map(() => '?').join(', ')}) ORDER BY ${STATUS_ORDER}, i.num`).bind(...parentIds);

/** The last comment of each issue in `ids`: { issue_id: { author, body, created_at } }. */
export async function lastComments(db, ids) {
  if (!ids.length) return {};
  const r = await db.prepare(`SELECT c.issue_id, c.author, c.body, c.created_at FROM comments c
    WHERE c.id IN (SELECT max(id) FROM comments WHERE issue_id IN (${ids.map(() => '?').join(', ')}) GROUP BY issue_id)`).bind(...ids).all();
  return Object.fromEntries(r.results.map((x) => [x.issue_id, x]));
}

/**
 * The inbox of `role`: comments after `since`, not by the actor and not acked
 * by it, on tasks where it is assignee, creator or reviewer, or that mention
 * it. By comment id.
 */
const INBOX_WHERE = `c.created_at > ?1 AND c.author <> ?2
  AND NOT EXISTS (SELECT 1 FROM comment_acks a WHERE a.comment_id = c.id AND a.actor = ?2)
  AND (i.assignee = ?2 OR i.created_by = ?2 OR i.reviewer = ?2
    OR EXISTS (SELECT 1 FROM comment_mentions m WHERE m.comment_id = c.id AND m.actor = ?2))`;

export async function readInbox(db, role, since, { limit, offset }) {
  const from = 'FROM comments c JOIN issues i ON i.id = c.issue_id';
  const total = await db.prepare(`SELECT count(*) AS n ${from} WHERE ${INBOX_WHERE}`).bind(since, role).first('n');
  const rows = (await db.prepare(`SELECT c.id, c.issue_id, i.key, c.author, c.body, c.created_at,
      (SELECT json_group_array(actor) FROM comment_mentions m WHERE m.comment_id = c.id) AS mentions_json
    ${from} WHERE ${INBOX_WHERE} ORDER BY c.id LIMIT ${Number(limit)} OFFSET ${Number(offset)}`).bind(since, role).all()).results;
  return { total, rows };
}

/** The events view: by key, actor and since, each optional; by id. */
export async function readEvents(db, { issueId, actor, since }, { limit, offset }) {
  const parts = ['1 = 1'];
  const binds = [];
  if (issueId) { parts.push('e.issue_id = ?'); binds.push(issueId); }
  if (actor) { parts.push('e.actor = ?'); binds.push(actor); }
  if (since) { parts.push('e.at > ?'); binds.push(since); }
  const where = parts.join(' AND ');
  const from = 'FROM events e JOIN issues i ON i.id = e.issue_id';
  const total = await db.prepare(`SELECT count(*) AS n ${from} WHERE ${where}`).bind(...binds).first('n');
  const rows = (await db.prepare(`SELECT e.id, e.at, e.actor, e.kind, i.key, e.field, e.item, e.from_value, e.to_value
    ${from} WHERE ${where} ORDER BY e.id LIMIT ${Number(limit)} OFFSET ${Number(offset)}`).bind(...binds).all()).results;
  return { total, rows };
}

