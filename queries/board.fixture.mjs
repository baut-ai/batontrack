// The engine's query tests run on this: the package's test database
// (testing.js, FakeD1, its migrations alone) and a small board written by the
// engine's own statements. The participants are made up: ana, ben and cleo;
// the archive's keys are a made-up legacy form, OLD-<n>. Not packed: `files`
// takes queries/*.js.
import { FakeD1 } from '../testing.js';
import * as w from './writes.js';

/** An empty board: the package's migrations, in order. */
export const emptyDb = () => new FakeD1();

export const NOW = '2026-01-05T10:00:00Z';
const at = (minutes) => new Date(Date.parse(NOW) + minutes * 60_000).toISOString().replace('.000Z', 'Z');

const issue = (r) => ({ description: '', status: 'Selected', priority: 'Medium', created_at: at(r.num), updated_at: at(r.num), ...r });

/**
 * Two epics, the second continuing the first. Under the first, two tasks: the
 * first imported from a legacy key, the second blocking it and flagged; under
 * the second epic, a task Done. Labels, a checklist, two comments, a mention
 * and an ack on the first task; an archived task that blocked its legacy key,
 * with one comment.
 */
export async function board() {
  const db = emptyDb();
  // The board's own labels, as a policy's migration inserts them.
  db.rows(`INSERT INTO labels (name, kinds, setters, removers) VALUES ('urgent', 'both', '[]', '[]'), ('docs', 'task', '[]', '[]') RETURNING name`);
  const s = [
    w.insertIssue(db, issue({ kind: 'epic', num: 1, key: 'e1', summary: 'Spring', priority: 'High', created_by: 'ana' })),
    w.insertIssue(db, issue({ kind: 'epic', num: 2, key: 'e2', summary: 'Spring, continued', created_by: 'ana', succeeds: 'e1' })),
    w.insertIssue(db, issue({ kind: 'task', num: 1, key: 't1', legacy_key: 'OLD-2', legacy_updated: at(0), summary: 'Plant the beds', priority: 'High',
      epic: 'e1', assignee: 'ben', reviewer: 'cleo', created_by: 'ana' })),
    w.insertIssue(db, issue({ kind: 'task', num: 2, key: 't2', summary: 'Order the seeds', status: 'In Review', epic: 'e1', assignee: 'cleo',
      reviewer: 'ben', created_by: 'ana', flagged_at: at(30), flagged_by: 'ben' })),
    w.insertIssue(db, issue({ kind: 'task', num: 3, key: 't3', summary: 'Mend the fence', status: 'Done', resolution: 'done', resolved_at: at(40),
      epic: 'e2', assignee: 'ben', reviewer: 'ana', created_by: 'ana' })),
    ...['e1', 'e2', 't1', 't2', 't3'].map((key, i) => w.insertEvent(db, { at: at(i), actor: 'ana', kind: 'create', key })),
    w.addLabel(db, 't1', 'urgent', 'ana', at(5)),
    w.addLabel(db, 't2', 'urgent', 'ana', at(5)),
    w.addLabel(db, 't2', 'docs', 'ben', at(6)),
    w.insertLink(db, 't2', 't1', 'ana', at(7)),
    w.insertChecklistItem(db, 't1', 1, 'Dig', 'done', 'ben', at(8)),
    w.insertChecklistItem(db, 't1', 2, 'Water', 'todo', 'ben', at(8)),
    w.insertComment(db, { key: 't1', author: 'cleo', body: '@ben the beds?', created_at: at(10) }),
    w.insertMentionsOfLast(db, 't1', ['ben']),
    w.insertEventOfNew(db, { at: at(10), actor: 'cleo', kind: 'comment', key: 't1' }, 'last_comment'),
    w.insertComment(db, { key: 't1', author: 'ben', body: 'Dug.', created_at: at(20) }),
    w.insertEvent(db, { at: at(41), actor: 'ben', kind: 'status', key: 't3', from: 'QA', to: 'Done' }),
    db.prepare(`INSERT INTO archive_issues (key, kind, summary, status, resolution, parent_key, assignee, created_by, labels, links, resolved_at, imported_at)
      VALUES ('OLD-1', 'task', 'Draw the plan', 'Done', 'done', 'OLD-9', 'cleo', 'ana', '["kept"]', '[{"blocks":"OLD-2"}]', ?, ?)`).bind(at(35), at(0)),
    db.prepare(`INSERT INTO archive_comments (key, author, body, created_at) VALUES ('OLD-1', 'ana', 'Drawn.', ?)`).bind(at(1)),
  ];
  await db.batch(s);
  const [{ id }] = db.rows("SELECT id FROM comments WHERE body = 'Dug.'");
  await db.batch([w.insertAck(db, id, 'cleo', at(21))]);
  return db;
}

/** The id of the live issue at `key`. */
export const idOf = (db, key) => db.rows('SELECT id FROM issues WHERE key = ?', key)[0].id;
