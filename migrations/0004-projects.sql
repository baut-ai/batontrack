-- Organizations and their projects: several bodies of work on one board. An
-- epic belongs to one project, a task to its epic's. A tracker that has none
-- leaves these tables empty and its epics without a project.
--
-- Ids are chosen, short and never change; a name may. Nobody deletes a row: a
-- project is closed. Each change writes its project_events row in the same
-- batch: the board's own events hang on an issue, and these have none.

CREATE TABLE organizations (
  id TEXT PRIMARY KEY CHECK (id GLOB '[a-z]*' AND length(id) <= 40),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  created_by TEXT NOT NULL, created_at TEXT NOT NULL
);

-- `draft` and `paused` are for whoever hands work out; the engine holds
-- `closed` alone: a closed project has no open epic.
CREATE TABLE projects (
  id TEXT PRIMARY KEY CHECK (id GLOB '[a-z]*' AND length(id) <= 40),
  org TEXT NOT NULL REFERENCES organizations (id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  status TEXT NOT NULL CHECK (status IN ('draft', 'active', 'paused', 'closed')),
  created_by TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX idx_projects_org ON projects (org);

-- An epic's project. A task has none of its own: it is read from its epic.
ALTER TABLE issues ADD COLUMN project TEXT REFERENCES projects (id) CHECK (project IS NULL OR kind = 'epic');
CREATE INDEX idx_issues_project ON issues (project);

-- `kind` has no list here: a CHECK cannot grow without rebuilding the table.
CREATE TABLE project_events (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (length(kind) BETWEEN 1 AND 40),
  org TEXT NOT NULL REFERENCES organizations (id), project TEXT REFERENCES projects (id),
  from_value TEXT, to_value TEXT
);
