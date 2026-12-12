-- The participants: the people and agents a team's
-- tracker knows, the tokens its agents connect with, and every change to
-- either, as its own row. An instance that keeps its own identity leaves
-- these tables empty and reads nothing from them.
--
-- `id` is the actor string every other row carries. Nobody is deleted: a
-- participant is disabled, a token revoked. An owner is a person, and a
-- person has an address, an agent none. A token is stored as the SHA-256 of
-- its text, never the text. Each change to a participant or a token writes
-- its participant_events row in the same batch.

CREATE TABLE participants (
  id TEXT PRIMARY KEY CHECK (id GLOB '[a-z]*' AND length(id) <= 40),
  type TEXT NOT NULL CHECK (type IN ('human', 'agent')),
  level TEXT NOT NULL CHECK (level IN ('owner', 'member', 'viewer')),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  caption TEXT CHECK (caption IS NULL OR length(caption) <= 40),
  email TEXT UNIQUE,
  created_by TEXT NOT NULL, created_at TEXT NOT NULL, disabled_at TEXT,
  CHECK ((type = 'human') = (email IS NOT NULL)),
  CHECK (level <> 'owner' OR type = 'human')
);

CREATE TABLE agent_tokens (
  hash TEXT PRIMARY KEY, participant TEXT NOT NULL REFERENCES participants (id),
  label TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL, revoked_at TEXT
);

CREATE TABLE participant_events (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('add', 'level', 'caption', 'disable', 'enable', 'token_issue', 'token_revoke')),
  participant TEXT NOT NULL REFERENCES participants (id), from_value TEXT, to_value TEXT
);
