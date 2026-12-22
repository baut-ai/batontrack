/**
 * Every write statement, as prepared statements for one D1 batch. SQL only.
 * An issue not yet inserted is named by key: `(SELECT id FROM issues WHERE key = ?)`
 * resolves inside the batch, which D1 runs as one transaction in order.
 */

const ID = '(SELECT id FROM issues WHERE key = ?)';

export const bumpSequence = (db, name, expected) =>
  db.prepare('UPDATE sequences SET next = next + 1 WHERE name = ? AND next = ?').bind(name, expected);

export const insertIssue = (db, r) => db.prepare(`INSERT INTO issues (kind, num, key, legacy_key, legacy_updated, summary, description,
    status, resolution, resolved_at, priority, parent_id, assignee, reviewer, created_by, start_at, flagged_at, flagged_by, created_at, updated_at,
    succeeds_id, project)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${ID}, ?, ?, ?, ?, ?, ?, ?, ?, ${ID}, ?)`)
  .bind(r.kind, r.num, r.key, r.legacy_key ?? null, r.legacy_updated ?? null, r.summary, r.description ?? '', r.status,
    r.resolution ?? null, r.resolved_at ?? null, r.priority, r.epic ?? null, r.assignee ?? null, r.reviewer ?? null, r.created_by, r.start_at ?? null,
    r.flagged_at ?? null, r.flagged_by ?? null, r.created_at, r.updated_at, r.succeeds ?? null, r.project ?? null);

/**
 * The rollover's move of every open task of epic `from` to epic `to`: the
 * events first, one `epic` event a task, while the tasks still sit under
 * `from`; then the move itself. Two statements however many tasks.
 */
export const insertMoveEvents = (db, from, to, actor, now) => db.prepare(`INSERT INTO events (at, actor, kind, issue_id, from_value, to_value)
  SELECT ?, ?, 'epic', id, ?, ? FROM issues WHERE parent_id = ${ID} AND kind = 'task' AND status <> 'Done' ORDER BY num`)
  .bind(now, actor, from, to, from);

export const moveOpenTasks = (db, from, to, now) => db.prepare(`UPDATE issues SET parent_id = ${ID}, updated_at = ?
  WHERE parent_id = ${ID} AND kind = 'task' AND status <> 'Done'`).bind(to, now, from);

/** Columns a write may set on an issue by name; anything else is a defect of the caller. */
const COLUMNS = /* @__PURE__ */ new Set(['summary', 'description', 'desc_rev', 'status', 'resolution', 'resolved_at', 'priority', 'assignee', 'reviewer',
  'start_at', 'flagged_at', 'flagged_by', 'legacy_updated', 'created_by', 'created_at', 'project']);

/** UPDATE one issue: `set` is { column: value }; updated_at always moves. parent by epic key as `epic`. */
export function updateIssue(db, key, set, now) {
  const cols = Object.keys(set).filter((c) => c !== 'epic');
  for (const c of cols) if (!COLUMNS.has(c)) throw new Error(`updateIssue: no column ${c}`);
  const parts = cols.map((c) => `${c} = ?`);
  const params = cols.map((c) => set[c]);
  if ('epic' in set) {
    parts.push(`parent_id = ${ID}`);
    params.push(set.epic);
  }
  parts.push('updated_at = ?');
  return db.prepare(`UPDATE issues SET ${parts.join(', ')} WHERE key = ?`).bind(...params, now, key);
}

export const touchIssue = (db, key, now) => db.prepare('UPDATE issues SET updated_at = ? WHERE key = ?').bind(now, key);

export const insertEvent = (db, e) => db.prepare(`INSERT INTO events (at, actor, kind, issue_id, field, item, from_value, to_value, legacy_id)
  VALUES (?, ?, ?, ${ID}, ?, ?, ?, ?, ?) ON CONFLICT (legacy_id) DO NOTHING RETURNING id`)
  .bind(e.at, e.actor, e.kind, e.key, e.field ?? null, e.item == null ? null : String(e.item),
    e.from == null ? null : String(e.from), e.to == null ? null : String(e.to), e.legacy_id ?? null);

/**
 * An event whose item is a row inserted earlier in the same batch, named by a
 * subselect: the issue's last comment, or its checklist item at a position.
 */
const ITEM_OF = {
  last_comment: `(SELECT CAST(max(id) AS TEXT) FROM comments WHERE issue_id = ${ID})`,
  item_at: `(SELECT CAST(id AS TEXT) FROM checklist_items WHERE issue_id = ${ID} AND position = ?)`,
};

export const insertEventOfNew = (db, e, of, position) => db.prepare(`INSERT INTO events (at, actor, kind, issue_id, field, item, from_value, to_value)
  VALUES (?, ?, ?, ${ID}, ?, ${ITEM_OF[of]}, ?, ?) RETURNING id, item`)
  .bind(e.at, e.actor, e.kind, e.key, e.field ?? null, e.key, ...(of === 'item_at' ? [position] : []), e.from ?? null, e.to ?? null);

export const addLabel = (db, key, label, actor, now) =>
  db.prepare(`INSERT OR IGNORE INTO issue_labels (issue_id, label, set_by, set_at) VALUES (${ID}, ?, ?, ?)`).bind(key, label, actor, now);

export const removeLabel = (db, key, label) =>
  db.prepare(`DELETE FROM issue_labels WHERE issue_id = ${ID} AND label = ?`).bind(key, label);

export const insertLink = (db, blocker, blocked, actor, now) =>
  db.prepare(`INSERT OR IGNORE INTO links (blocker_id, blocked_id, created_by, created_at) VALUES (${ID}, ${ID}, ?, ?)`)
    .bind(blocker, blocked, actor, now);

export const deleteLink = (db, blocker, blocked) =>
  db.prepare(`DELETE FROM links WHERE blocker_id = ${ID} AND blocked_id = ${ID}`).bind(blocker, blocked);

export const insertChecklistItem = (db, key, position, text, state, actor, now, legacyLocalId = null) =>
  db.prepare(`INSERT INTO checklist_items (issue_id, position, text, state, legacy_local_id, created_by, created_at, updated_by, updated_at)
    VALUES (${ID}, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`).bind(key, position, text, state, legacyLocalId, actor, now, actor, now);

export const setChecklistState = (db, id, state, actor, now) =>
  db.prepare('UPDATE checklist_items SET state = ?, updated_by = ?, updated_at = ? WHERE id = ?').bind(state, actor, now, id);

export const setChecklistText = (db, id, text, actor, now) =>
  db.prepare('UPDATE checklist_items SET text = ?, updated_by = ?, updated_at = ? WHERE id = ?').bind(text, actor, now, id);

/** A row's item key, the row at `position` of the issue `key`: one inserted earlier in the same batch. */
export const setItemKeyAt = (db, key, position, itemKey) =>
  db.prepare(`UPDATE checklist_items SET item_key = ? WHERE issue_id = ${ID} AND position = ?`).bind(itemKey, key, position);

/** A row's item key, the row `id` of the issue `key`: a row of another issue is left alone. */
export const setItemKeyOf = (db, key, id, itemKey) =>
  db.prepare(`UPDATE checklist_items SET item_key = ? WHERE id = ? AND issue_id = ${ID}`).bind(itemKey, id, key);

/**
 * Positions are unique per issue, so a reorder first parks every item far past
 * the end, then sets each one's new position.
 */
export const parkPositions = (db, key) =>
  db.prepare(`UPDATE checklist_items SET position = position + 1000000 WHERE issue_id = ${ID}`).bind(key);

export const setPosition = (db, id, position) =>
  db.prepare('UPDATE checklist_items SET position = ? WHERE id = ?').bind(position, id);

export const deleteChecklistItem = (db, id) => db.prepare('DELETE FROM checklist_items WHERE id = ?').bind(id);

export const insertComment = (db, c) => db.prepare(`INSERT INTO comments (issue_id, author, body, created_at, legacy_id, legacy_author)
  VALUES (${ID}, ?, ?, ?, ?, ?) RETURNING id`).bind(c.key, c.author, c.body, c.created_at, c.legacy_id ?? null, c.legacy_author ?? null);

/** The comment `from` carried onto the issue `key` as written, its author and body, at `now`. */
export const copyComment = (db, key, from, now) => db.prepare(`INSERT INTO comments (issue_id, author, body, created_at, legacy_id, legacy_author)
  SELECT ${ID}, author, body, ?, NULL, NULL FROM comments WHERE id = ?`).bind(key, now, from);

/** Mentions of the comment just inserted in the same batch: the last comment id of the issue. */
export const insertMentionsOfLast = (db, key, actors) => db.prepare(`INSERT OR IGNORE INTO comment_mentions (comment_id, actor)
  SELECT (SELECT max(id) FROM comments WHERE issue_id = ${ID}), value FROM json_each(?)`).bind(key, JSON.stringify(actors));

export const insertAck = (db, commentId, actor, now) =>
  db.prepare('INSERT OR IGNORE INTO comment_acks (comment_id, actor, at) VALUES (?, ?, ?)').bind(commentId, actor, now);

export const insertRevision = (db, key, rev, body, actor, now) =>
  db.prepare(`INSERT INTO description_revisions (issue_id, rev, body, actor, at) VALUES (${ID}, ?, ?, ?, ?)`).bind(key, rev, body, actor, now);
