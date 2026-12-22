/** Organizations and projects: their reads and their write statements. SQL only. */

export const orgById = (db, id) => db.prepare('SELECT * FROM organizations WHERE id = ?').bind(id).first();

export const projectById = (db, id) => db.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first();

/** Two statements for one batch: every organization; every project with the counts of its epics and their tasks. */
export const allOrgs = (db) => db.prepare('SELECT id, name FROM organizations ORDER BY name, id');

export const allProjects = (db) => db.prepare(`SELECT p.id, p.org, p.name, p.status,
    count(DISTINCT e.id) AS epics_total, count(DISTINCT CASE WHEN e.status <> 'Done' THEN e.id END) AS epics_open,
    count(t.id) AS tasks_total, count(CASE WHEN t.status <> 'Done' THEN 1 END) AS tasks_open
  FROM projects p LEFT JOIN issues e ON e.project = p.id LEFT JOIN issues t ON t.parent_id = e.id
  GROUP BY p.id ORDER BY p.name, p.id`);

export const openEpicKeys = async (db, project) =>
  (await db.prepare("SELECT key FROM issues WHERE project = ? AND status <> 'Done' ORDER BY num").bind(project).all()).results.map((r) => r.key);

/**
 * The first link that ties the issue `id`, a task or an epic by its tasks, to
 * a project other than `project`: { blocker, blocked, project } or null.
 */
export const foreignLink = (db, id, project) => db.prepare(`SELECT a.key AS blocker, b.key AS blocked,
    CASE WHEN ea.project <> ?2 THEN ea.project ELSE eb.project END AS project
  FROM links l JOIN issues a ON a.id = l.blocker_id JOIN issues b ON b.id = l.blocked_id
    LEFT JOIN issues ea ON ea.id = a.parent_id LEFT JOIN issues eb ON eb.id = b.parent_id
  WHERE (?1 IN (a.id, a.parent_id) AND eb.project <> ?2) OR (?1 IN (b.id, b.parent_id) AND ea.project <> ?2)
  ORDER BY a.num, b.num LIMIT 1`).bind(id, project).first();

/** The first epic of the rollover chain through `id` in another project than `project`: { key, project } or null. */
export const foreignInChain = (db, id, project) => db.prepare(`WITH RECURSIVE chain (id) AS (
    SELECT ?1 UNION SELECT CASE WHEN e.id = c.id THEN e.succeeds_id ELSE e.id END
      FROM chain c JOIN issues e ON e.succeeds_id IS NOT NULL AND (e.id = c.id OR e.succeeds_id = c.id))
  SELECT i.key, i.project FROM issues i JOIN chain c ON c.id = i.id WHERE i.project <> ?2 ORDER BY i.num LIMIT 1`).bind(id, project).first();

export const insertOrg = (db, { id, name, actor, at }) =>
  db.prepare('INSERT INTO organizations (id, name, created_by, created_at) VALUES (?, ?, ?, ?)').bind(id, name, actor, at);

export const renameOrg = (db, id, name) => db.prepare('UPDATE organizations SET name = ? WHERE id = ?').bind(name, id);

export const insertProject = (db, { id, org, name, status, actor, at }) =>
  db.prepare('INSERT INTO projects (id, org, name, status, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(id, org, name, status, actor, at);

export const updateProject = (db, id, { name, status }) => db.prepare('UPDATE projects SET name = ?, status = ? WHERE id = ?').bind(name, status, id);

export const insertProjectEvent = (db, e) =>
  db.prepare('INSERT INTO project_events (at, actor, kind, org, project, from_value, to_value) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(e.at, e.actor, e.kind, e.org, e.project ?? null, e.from ?? null, e.to ?? null);
