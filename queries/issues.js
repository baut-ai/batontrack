/**
 * Reads of one issue and of what the rules need around it. SQL only: no
 * rules, no shapes (those are domain/shapes.js), no HTTP.
 */

/** Every column of an issue, its epic's key and its labels as JSON. */
export const ISSUE_SELECT = `SELECT i.id, i.kind, i.num, i.key, i.legacy_key, i.legacy_updated, i.summary, i.description, i.desc_rev,
  i.status, i.resolution, i.resolved_at, i.priority, i.parent_id, p.key AS epic, COALESCE(i.project, p.project) AS project, i.assignee, i.reviewer, i.created_by, i.start_at,
  i.flagged_at, i.flagged_by, i.created_at, i.updated_at,
  (SELECT json_group_array(label) FROM (SELECT label FROM issue_labels WHERE issue_id = i.id ORDER BY label)) AS labels_json,
  (SELECT s.key FROM issues s WHERE s.id = i.succeeds_id) AS succeeds,
  (SELECT s.key FROM issues s WHERE s.succeeds_id = i.id) AS successor
  FROM issues i LEFT JOIN issues p ON p.id = i.parent_id`;

export const issueByKey = (db, key) => db.prepare(`${ISSUE_SELECT} WHERE i.key = ?`).bind(key).first();

export const issueByLegacyKey = (db, key) => db.prepare(`${ISSUE_SELECT} WHERE i.legacy_key = ?`).bind(key).first();

/** issuesByKeys as a statement for one D1 batch, `keys` at most SIDE_CHUNK. */
export const issueRowsOfKeys = (db, keys) => db.prepare(`${ISSUE_SELECT} WHERE i.key IN (${keys.map(() => '?').join(', ')})`).bind(...keys);

export const issuesByKeys = async (db, keys) => (keys.length ? (await issueRowsOfKeys(db, keys).all()).results : []);

export const archivedByKey = (db, key) => db.prepare('SELECT * FROM archive_issues WHERE key = ?').bind(key).first();

export const archiveComments = async (db, key) =>
  (await db.prepare('SELECT id, legacy_id, author, legacy_author, body, created_at FROM archive_comments WHERE key = ? ORDER BY id').bind(key).all()).results;

/** Whether an issue has ever changed status. */
export const hasTransitioned = async (db, issueId) =>
  Boolean(await db.prepare("SELECT 1 AS x FROM events WHERE issue_id = ? AND kind = 'status' LIMIT 1").bind(issueId).first());

/** Open epics other than `exceptId`, by priority: { Highest: [keys], High: [keys] }. */
export async function openEpicsByPriority(db, exceptId = 0) {
  const r = await db.prepare("SELECT key, priority FROM issues WHERE kind = 'epic' AND status <> 'Done' AND id <> ? ORDER BY num")
    .bind(exceptId).all();
  const out = {};
  for (const { key, priority } of r.results) (out[priority] ||= []).push(key);
  return out;
}

/** Every link as [blockerKey, blockedKey]: what a cycle check walks. */
export async function linkEdges(db) {
  const r = await db.prepare(`SELECT a.key AS blocker, b.key AS blocked FROM links l
    JOIN issues a ON a.id = l.blocker_id JOIN issues b ON b.id = l.blocked_id`).all();
  return r.results.map((x) => [x.blocker, x.blocked]);
}

export const linkExists = (db, blockerId, blockedId) =>
  db.prepare('SELECT 1 AS x FROM links WHERE blocker_id = ? AND blocked_id = ?').bind(blockerId, blockedId).first();

export const checklistOf = async (db, issueId) =>
  (await db.prepare('SELECT id, position, text, state, legacy_local_id, item_key, updated_by, updated_at FROM checklist_items WHERE issue_id = ? ORDER BY position')
    .bind(issueId).all()).results;

export async function commentsOf(db, issueId) {
  const r = await db.prepare(`SELECT c.id, c.author, c.legacy_author, c.legacy_id, c.body, c.created_at,
      (SELECT json_group_array(actor) FROM (SELECT actor FROM comment_mentions WHERE comment_id = c.id ORDER BY actor)) AS mentions_json,
      (SELECT json_group_array(json_object('actor', actor, 'at', at)) FROM (SELECT actor, at FROM comment_acks WHERE comment_id = c.id ORDER BY at, actor)) AS acks_json
    FROM comments c WHERE c.issue_id = ? ORDER BY c.id`).bind(issueId).all();
  return r.results;
}

/**
 * The links of an issue, with the ones the archive holds: a link to an issue
 * that was archived before the board took its issues over has no row in
 * `links`, only the entry of that archived issue's own `links` (the import
 * skips an end it has no row for). Archived ends come under their archive key.
 */
export async function linksOf(db, issueId) {
  const r = await db.prepare(`SELECT 'blocks' AS dir, b.key, b.legacy_key, b.status FROM links l JOIN issues b ON b.id = l.blocked_id WHERE l.blocker_id = ?1
    UNION ALL SELECT 'blocked_by' AS dir, a.key, a.legacy_key, a.status FROM links l JOIN issues a ON a.id = l.blocker_id WHERE l.blocked_id = ?1
    UNION ALL SELECT 'blocked_by' AS dir, a.key, NULL AS legacy_key, a.status FROM archive_issues a, json_each(a.links) e
      WHERE json_extract(e.value, '$.blocks') = (SELECT legacy_key FROM issues WHERE id = ?1)
        AND NOT EXISTS (SELECT 1 FROM issues x WHERE x.legacy_key = a.key)
    UNION ALL SELECT 'blocks' AS dir, a.key, NULL AS legacy_key, a.status FROM archive_issues a, json_each(a.links) e
      WHERE json_extract(e.value, '$.blocked_by') = (SELECT legacy_key FROM issues WHERE id = ?1)
        AND NOT EXISTS (SELECT 1 FROM issues x WHERE x.legacy_key = a.key)
    ORDER BY 1, 2`).bind(issueId).all();
  return r.results;
}

export async function eventsOf(db, issueId, limit) {
  const r = await db.prepare(`SELECT * FROM (SELECT e.id, e.at, e.actor, e.kind, e.field, e.item, e.from_value, e.to_value
    FROM events e WHERE e.issue_id = ? ORDER BY e.id DESC LIMIT ?) ORDER BY id`).bind(issueId, limit).all();
  return r.results;
}

// ------------------------------------------------------------------ the side tables of many issues
//
// The same four reads as checklistOf, commentsOf, linksOf and eventsOf, for a
// set of issues at once: each row carries `issue_id`, and the rows of one
// issue come in the order the single read gives them. Statements, not reads:
// a full read sends them in one D1 batch. A set is at most SIDE_CHUNK ids,
// under D1's 100 bound parameters a query.

export const SIDE_CHUNK = 90;

const ids = (n) => `WITH ids(id) AS (VALUES ${Array.from({ length: n }, () => '(?)').join(', ')})`;

export const checklistsOfMany = (db, issueIds) => db.prepare(`${ids(issueIds.length)}
  SELECT issue_id, id, position, text, state, legacy_local_id, item_key, updated_by, updated_at FROM checklist_items
  WHERE issue_id IN (SELECT id FROM ids) ORDER BY issue_id, position`).bind(...issueIds);

export const commentsOfMany = (db, issueIds) => db.prepare(`${ids(issueIds.length)}
  SELECT c.issue_id, c.id, c.author, c.legacy_author, c.legacy_id, c.body, c.created_at,
      (SELECT json_group_array(actor) FROM (SELECT actor FROM comment_mentions WHERE comment_id = c.id ORDER BY actor)) AS mentions_json,
      (SELECT json_group_array(json_object('actor', actor, 'at', at)) FROM (SELECT actor, at FROM comment_acks WHERE comment_id = c.id ORDER BY at, actor)) AS acks_json
    FROM comments c WHERE c.issue_id IN (SELECT id FROM ids) ORDER BY c.issue_id, c.id`).bind(...issueIds);

/**
 * linksOf for many. The archive is scanned once a direction for the whole set,
 * each of its link entries looked up by legacy_key: CROSS JOIN keeps the
 * archive outermost. Joined the other way round SQLite scanned the archive
 * once per issue (on D1: 80 open issues, 488k rows read, 1.1 s; this form 56k
 * rows, 23 ms).
 */
export const linksOfMany = (db, issueIds) => db.prepare(`${ids(issueIds.length)}
  SELECT l.blocker_id AS issue_id, 'blocks' AS dir, b.key, b.legacy_key, b.status FROM links l JOIN issues b ON b.id = l.blocked_id WHERE l.blocker_id IN (SELECT id FROM ids)
  UNION ALL SELECT l.blocked_id AS issue_id, 'blocked_by' AS dir, a.key, a.legacy_key, a.status FROM links l JOIN issues a ON a.id = l.blocker_id WHERE l.blocked_id IN (SELECT id FROM ids)
  UNION ALL SELECT i.id AS issue_id, 'blocked_by' AS dir, a.key, NULL AS legacy_key, a.status
    FROM archive_issues a CROSS JOIN json_each(a.links) e CROSS JOIN issues i
    WHERE i.legacy_key = json_extract(e.value, '$.blocks') AND i.id IN (SELECT id FROM ids)
      AND NOT EXISTS (SELECT 1 FROM issues x WHERE x.legacy_key = a.key)
  UNION ALL SELECT i.id AS issue_id, 'blocks' AS dir, a.key, NULL AS legacy_key, a.status
    FROM archive_issues a CROSS JOIN json_each(a.links) e CROSS JOIN issues i
    WHERE i.legacy_key = json_extract(e.value, '$.blocked_by') AND i.id IN (SELECT id FROM ids)
      AND NOT EXISTS (SELECT 1 FROM issues x WHERE x.legacy_key = a.key)
  ORDER BY 1, 2, 3`).bind(...issueIds);

/** eventsOf for many: each issue's last `limit` events, oldest first. */
export const eventsOfMany = (db, issueIds, limit) => db.prepare(`${ids(issueIds.length)}
  SELECT issue_id, id, at, actor, kind, field, item, from_value, to_value FROM (
    SELECT e.issue_id, e.id, e.at, e.actor, e.kind, e.field, e.item, e.from_value, e.to_value,
      ROW_NUMBER() OVER (PARTITION BY e.issue_id ORDER BY e.id DESC) AS rn
    FROM events e WHERE e.issue_id IN (SELECT id FROM ids))
  WHERE rn <= ? ORDER BY issue_id, id`).bind(...issueIds, limit);

export const issuesByLegacyKeys = async (db, keys) => (keys.length
  ? (await db.prepare(`${ISSUE_SELECT} WHERE i.legacy_key IN (${keys.map(() => '?').join(', ')})`).bind(...keys).all()).results
  : []);

// The key reads of an epic's children, statements for one D1 batch like the
// side tables above, each list at most SIDE_CHUNK keys: the issues the live
// keys and the legacy keys name, the legacy keys the archive holds, and the
// archived tasks of many parents, unordered (the reader orders each epic's).

export const issueIdsByKeys = (db, keys) => db.prepare(`SELECT id, key, legacy_key FROM issues WHERE key IN (${list(keys.length)})`).bind(...keys);

export const issueIdsByLegacyKeys = (db, keys) =>
  db.prepare(`SELECT id, key, legacy_key FROM issues WHERE legacy_key IN (${list(keys.length)})`).bind(...keys);

export const archivedKeys = (db, keys) => db.prepare(`SELECT key FROM archive_issues WHERE key IN (${list(keys.length)})`).bind(...keys);

export const archivedTasksOfMany = (db, parents) =>
  db.prepare(`SELECT a.* FROM archive_issues a WHERE a.kind = 'task' AND a.parent_key IN (${list(parents.length)})`).bind(...parents);

/** The comment ids among `ids` that exist. */
export async function existingCommentIds(db, ids) {
  if (!ids.length) return new Set();
  const r = await db.prepare(`SELECT id FROM comments WHERE id IN (${ids.map(() => '?').join(', ')})`).bind(...ids).all();
  return new Set(r.results.map((x) => x.id));
}

export const openIssueRows = async (db) =>
  (await db.prepare(`${ISSUE_SELECT} WHERE i.status <> 'Done' ORDER BY i.kind, i.num`).all()).results;

/** Every epic, each with `child_count`: its live tasks in every status, what the epic_children view pages over. */
export const epicRows = async (db) => (await db.prepare(`SELECT e.*,
  (SELECT count(*) FROM issues c WHERE c.parent_id = e.id AND c.kind = 'task') AS child_count
  FROM (${ISSUE_SELECT} WHERE i.kind = 'epic') AS e ORDER BY e.num`).all()).results;

/** The live tasks of an epic in every status, the count a rollover reads; with `open`, those not Done. */
export const childCount = (db, epicId, { open = false } = {}) => db.prepare(`SELECT count(*) AS n FROM issues
  WHERE parent_id = ? AND kind = 'task'${open ? " AND status <> 'Done'" : ''}`).bind(epicId).first('n');

/** An issue's labels with who set each and when: what a rollover carries over. */
export const labelRowsOf = async (db, issueId) =>
  (await db.prepare('SELECT label, set_by, set_at FROM issue_labels WHERE issue_id = ? ORDER BY label').bind(issueId).all()).results;

/** The last epic of the rollover chain that starts at `epicId`: the epic itself when none continues it. */
export const lastOfChain = (db, epicId) => db.prepare(`WITH RECURSIVE chain (id, key, depth) AS (
    SELECT id, key, 0 FROM issues WHERE id = ?
    UNION ALL SELECT s.id, s.key, c.depth + 1 FROM issues s JOIN chain c ON s.succeeds_id = c.id WHERE c.depth < 100)
  SELECT key FROM chain ORDER BY depth DESC LIMIT 1`).bind(epicId).first('key');

const list = (n) => Array.from({ length: n }, () => '?').join(', ');
const some = (v) => Array.isArray(v) && v.length > 0;

/** Issues in Done matching every filter given: { since, epics, not_created_by, not_label, assignees, limit }. */
export async function doneRows(db, f) {
  const parts = ["i.status = 'Done'"];
  const binds = [];
  const add = (sql, ...values) => { parts.push(sql); binds.push(...values); };
  if (f.since) add('i.resolved_at >= ?', f.since);
  if (some(f.epics)) add(`p.key IN (${list(f.epics.length)})`, ...f.epics);
  if (f.not_created_by) add('i.created_by <> ?', f.not_created_by);
  if (f.not_label) add('NOT EXISTS (SELECT 1 FROM issue_labels x WHERE x.issue_id = i.id AND x.label = ?)', f.not_label);
  if (some(f.assignees)) add(`i.assignee IN (${list(f.assignees.length)})`, ...f.assignees);
  const r = await db.prepare(`${ISSUE_SELECT} WHERE ${parts.join(' AND ')} ORDER BY i.resolved_at DESC LIMIT ${Number(f.limit)}`).bind(...binds).all();
  return r.results;
}

/**
 * Every task closed in [since, until): the live ones in Done and the archive's
 * that no live row took over, each with its epic's labels (the live epic's, or
 * for an archived parent the live epic it became, else its archived row). A
 * count by week reads only these fields, so no issue is assembled whole.
 */
export async function doneWindowRows(db, since, until) {
  const live = await db.prepare(`SELECT i.key, i.legacy_key, i.summary, i.resolved_at, p.key AS epic,
      (SELECT json_group_array(label) FROM issue_labels WHERE issue_id = i.id) AS labels_json,
      (SELECT json_group_array(label) FROM issue_labels WHERE issue_id = p.id) AS epic_labels_json
    FROM issues i LEFT JOIN issues p ON p.id = i.parent_id
    WHERE i.kind = 'task' AND i.status = 'Done' AND i.resolved_at >= ? AND i.resolved_at < ?
    ORDER BY i.resolved_at`).bind(since, until).all();
  const archived = await db.prepare(`SELECT a.key, a.summary, a.resolved_at, a.labels AS labels_json,
      COALESCE(le.key, a.parent_key) AS epic,
      CASE WHEN le.id IS NULL THEN ae.labels ELSE (SELECT json_group_array(label) FROM issue_labels WHERE issue_id = le.id) END AS epic_labels_json
    FROM archive_issues a
    LEFT JOIN issues le ON le.legacy_key = a.parent_key
    LEFT JOIN archive_issues ae ON ae.key = a.parent_key
    WHERE a.kind = 'task' AND a.resolved_at >= ? AND a.resolved_at < ?
      AND NOT EXISTS (SELECT 1 FROM issues x WHERE x.legacy_key = a.key)
    ORDER BY a.resolved_at`).bind(since, until).all();
  return { live: live.results, archived: archived.results };
}

export const sequenceNext = (db, name) => db.prepare('SELECT next FROM sequences WHERE name = ?').bind(name).first('next');
