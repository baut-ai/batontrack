-- The engine's schema at its first release, as one file: the ledger of the
-- package's migrations, the issue tables and their indexes, the two key
-- sequences and the one label the engine ships.
--
-- An empty database gets this file first, then every later file of this
-- directory in order. Whoever applies a file records its name in
-- batontrack_migrations in the same batch; no file records itself. The
-- package knows its schema is there by that ledger alone, never by looking
-- at the tables.
--
-- A database whose issue tables were built before this package adopts the
-- file instead of running it: its own migration creates the ledger, records
-- this file there and inserts the label below, and touches no table.
--
-- Frozen. The definitions are those SQLite stores on the database the engine
-- was taken from, column order included (an ADD COLUMN decides it). A later
-- change is a file of its own with plain CREATE TABLE, so a name a policy
-- already holds fails the batch instead of being skipped.

-- The ledger, in the layout of wrangler's d1_migrations.
CREATE TABLE batontrack_migrations (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT UNIQUE,
  applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
);

-- The next number of each kind of key, epic and task.
CREATE TABLE sequences (
  name TEXT PRIMARY KEY CHECK (name IN ('e', 't')),
  next INTEGER NOT NULL CHECK (next >= 1)
);

-- One row per epic or task. The legacy columns hold what an import copied
-- from another tracker; the engine writes them only through such an import.
CREATE TABLE issues (
  id             INTEGER PRIMARY KEY,
  kind           TEXT NOT NULL CHECK (kind IN ('epic', 'task')),
  num            INTEGER NOT NULL CHECK (num >= 1),
  key            TEXT NOT NULL UNIQUE,
  legacy_key     TEXT UNIQUE,
  legacy_updated TEXT,
  summary        TEXT NOT NULL CHECK (length(summary) BETWEEN 1 AND 255),
  description    TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 32000),
  desc_rev       INTEGER NOT NULL DEFAULT 1,
  status         TEXT NOT NULL CHECK (status IN ('Selected', 'In Progress', 'In Review', 'QA', 'Done')),
  resolution     TEXT CHECK (resolution IN ('done', 'cancelled')),
  resolved_at    TEXT,
  priority       TEXT NOT NULL CHECK (priority IN ('Highest', 'High', 'Medium', 'Low', 'Lowest')),
  parent_id      INTEGER REFERENCES issues (id),
  assignee       TEXT,
  created_by     TEXT NOT NULL,
  start_at       TEXT,
  flagged_at     TEXT,
  flagged_by     TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  reviewer       TEXT,
  succeeds_id    INTEGER REFERENCES issues (id),
  UNIQUE (kind, num),
  CHECK ((status = 'Done') = (resolution IS NOT NULL)),
  CHECK ((flagged_at IS NULL) = (flagged_by IS NULL)),
  CHECK (kind = 'task' OR (parent_id IS NULL AND assignee IS NULL))
);

CREATE INDEX idx_issues_status ON issues (status);
CREATE INDEX idx_issues_assignee_status ON issues (assignee, status);
CREATE INDEX idx_issues_parent ON issues (parent_id);
CREATE INDEX idx_issues_updated ON issues (updated_at);
CREATE INDEX idx_issues_reviewer ON issues (reviewer, status);
CREATE INDEX idx_issues_succeeds ON issues (succeeds_id);

-- The labels that may exist: who sets and removes each is the policy's.
CREATE TABLE labels (
  name     TEXT PRIMARY KEY,
  kinds    TEXT NOT NULL CHECK (kinds IN ('task', 'epic', 'both')),
  setters  TEXT NOT NULL,
  removers TEXT NOT NULL,
  rule     TEXT
);

CREATE TABLE issue_labels (
  issue_id INTEGER NOT NULL REFERENCES issues (id),
  label    TEXT NOT NULL REFERENCES labels (name),
  set_by   TEXT NOT NULL,
  set_at   TEXT NOT NULL,
  PRIMARY KEY (issue_id, label)
);

CREATE INDEX idx_issue_labels_label ON issue_labels (label);

CREATE TABLE links (
  blocker_id INTEGER NOT NULL REFERENCES issues (id),
  blocked_id INTEGER NOT NULL REFERENCES issues (id),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);

CREATE INDEX idx_links_blocked ON links (blocked_id);

-- item_key: a row's own key, unique per checklist; its format and meaning
-- are the policy's.
CREATE TABLE checklist_items (
  id              INTEGER PRIMARY KEY,
  issue_id        INTEGER NOT NULL REFERENCES issues (id),
  position        INTEGER NOT NULL CHECK (position >= 1),
  text            TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 2000),
  state           TEXT NOT NULL CHECK (state IN ('todo', 'done', 'waived')),
  legacy_local_id TEXT,
  created_by      TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  updated_by      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  item_key        TEXT,
  UNIQUE (issue_id, position),
  UNIQUE (issue_id, legacy_local_id)
);

-- SQLite ignores NULLs in a unique index: a row without a key is not held by it.
CREATE UNIQUE INDEX idx_checklist_item_key ON checklist_items (issue_id, item_key);

CREATE TABLE comments (
  id            INTEGER PRIMARY KEY,
  issue_id      INTEGER NOT NULL REFERENCES issues (id),
  author        TEXT NOT NULL,
  body          TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 16000),
  created_at    TEXT NOT NULL,
  legacy_id     TEXT UNIQUE,
  legacy_author TEXT
);

CREATE INDEX idx_comments_issue ON comments (issue_id, id);

CREATE TABLE comment_mentions (
  comment_id INTEGER NOT NULL REFERENCES comments (id),
  actor      TEXT NOT NULL,
  PRIMARY KEY (comment_id, actor)
);

CREATE INDEX idx_comment_mentions_actor ON comment_mentions (actor, comment_id);

CREATE TABLE comment_acks (
  comment_id INTEGER NOT NULL REFERENCES comments (id),
  actor      TEXT NOT NULL,
  at         TEXT NOT NULL,
  PRIMARY KEY (comment_id, actor)
);

CREATE TABLE description_revisions (
  issue_id INTEGER NOT NULL REFERENCES issues (id),
  rev      INTEGER NOT NULL,
  body     TEXT NOT NULL,
  actor    TEXT NOT NULL,
  at       TEXT NOT NULL,
  PRIMARY KEY (issue_id, rev)
);

-- Every write, one row, in the same batch as the write. The kind mirror is an
-- imported row's; legacy_id names what it was imported from, so a second
-- import adds no duplicate.
CREATE TABLE events (
  id         INTEGER PRIMARY KEY,
  at         TEXT NOT NULL,
  actor      TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('create', 'status', 'priority', 'summary', 'epic', 'assignee', 'reviewer', 'start_at', 'flag',
    'label_add', 'label_remove', 'description', 'link_add', 'link_remove', 'checklist_add', 'checklist_set',
    'checklist_edit', 'checklist_remove', 'comment', 'mirror')),
  issue_id   INTEGER NOT NULL REFERENCES issues (id),
  field      TEXT,
  item       TEXT,
  from_value TEXT,
  to_value   TEXT,
  legacy_id  TEXT UNIQUE
);

CREATE INDEX idx_events_issue ON events (issue_id, id);
CREATE INDEX idx_events_at ON events (at);
CREATE INDEX idx_events_actor ON events (actor, at);

-- The archive: issues closed in another tracker before the import, read-only.
CREATE TABLE archive_issues (
  key           TEXT PRIMARY KEY,
  kind          TEXT NOT NULL CHECK (kind IN ('epic', 'task')),
  summary       TEXT NOT NULL,
  description   TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL,
  resolution    TEXT NOT NULL CHECK (resolution IN ('done', 'cancelled')),
  priority      TEXT,
  parent_key    TEXT,
  assignee      TEXT,
  created_by    TEXT,
  labels        TEXT NOT NULL DEFAULT '[]',
  links         TEXT NOT NULL DEFAULT '[]',
  checklist     TEXT NOT NULL DEFAULT '[]',
  legacy_people TEXT,
  created_at    TEXT,
  resolved_at   TEXT,
  imported_at   TEXT NOT NULL
);

CREATE TABLE archive_comments (
  id            INTEGER PRIMARY KEY,
  key           TEXT NOT NULL REFERENCES archive_issues (key),
  legacy_id     TEXT UNIQUE,
  author        TEXT NOT NULL,
  legacy_author TEXT,
  body          TEXT NOT NULL,
  created_at    TEXT NOT NULL
);

CREATE INDEX idx_archive_comments_key ON archive_comments (key, id);

-- Both kinds of key start at 1.
INSERT INTO sequences (name, next) VALUES ('e', 1), ('t', 1);

-- A task labelled roadmap is an item of its epic's roadmap. Setters and
-- removers empty: the owner's alone until a policy names more.
INSERT INTO labels (name, kinds, setters, removers, rule) VALUES
  ('roadmap', 'task', '[]', '[]', NULL);
