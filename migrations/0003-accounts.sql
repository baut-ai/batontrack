-- The accounts: what a person signs in with when the tracker keeps its own
-- sign-in. A password, the sessions it opens, the invitations and mailed
-- links that lead to one, the second factor, and the log of all of it. An
-- instance that signs people in elsewhere leaves these tables empty.
--
-- No secret is stored as text. A password is a salted, slow hash that names
-- its own parameters. A session, an invitation, a mailed link and a recovery
-- code are each the SHA-256 of a random value. A TOTP secret has to be read
-- back, so it is encrypted under a key the Worker holds.
--
-- Rows are ended, not deleted: revoked, used or expired. The state of a row
-- is its times, all ISO instants in UTC.

-- When the person proved the address is theirs; null for one never asked.
ALTER TABLE participants ADD COLUMN email_verified_at TEXT;

CREATE TABLE passwords (
  participant TEXT PRIMARY KEY REFERENCES participants (id),
  hash TEXT NOT NULL, set_at TEXT NOT NULL
);

-- `pending` is a sign-in that still owes its second factor: it opens nothing.
CREATE TABLE sessions (
  hash TEXT PRIMARY KEY, participant TEXT NOT NULL REFERENCES participants (id),
  pending INTEGER NOT NULL DEFAULT 0 CHECK (pending IN (0, 1)),
  created_at TEXT NOT NULL, seen_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT,
  user_agent TEXT CHECK (user_agent IS NULL OR length(user_agent) <= 200)
);
CREATE INDEX idx_sessions_participant ON sessions (participant, expires_at);

-- A link that adds a person. `email` set: for that address alone, lower-case
-- as every address is compared. The bound
-- on `uses` is the table's, so two people cannot both take the last one.
CREATE TABLE invites (
  id INTEGER PRIMARY KEY, hash TEXT NOT NULL UNIQUE,
  level TEXT NOT NULL CHECK (level IN ('owner', 'member', 'viewer')),
  email TEXT, max_uses INTEGER NOT NULL DEFAULT 1 CHECK (max_uses >= 1),
  uses INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL REFERENCES participants (id),
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT,
  CHECK (uses BETWEEN 0 AND max_uses),
  CHECK (email IS NULL OR (max_uses = 1 AND email = lower(email)))
);

-- A mailed link, good once. `email` is where it went: a link sent to an
-- address the person has since changed proves nothing about the new one.
CREATE TABLE auth_tokens (
  hash TEXT PRIMARY KEY, participant TEXT NOT NULL REFERENCES participants (id),
  purpose TEXT NOT NULL CHECK (purpose IN ('set_password', 'reset_password', 'verify_email')),
  email TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT
);
CREATE INDEX idx_auth_tokens_participant ON auth_tokens (participant, purpose);

-- `last_step` is the time step of the last code taken: a code works once.
-- The second factor is on from `confirmed_at`.
CREATE TABLE mfa_totp (
  participant TEXT PRIMARY KEY REFERENCES participants (id),
  secret TEXT NOT NULL, created_at TEXT NOT NULL, confirmed_at TEXT, last_step INTEGER
);

CREATE TABLE mfa_recovery_codes (
  participant TEXT NOT NULL REFERENCES participants (id), hash TEXT NOT NULL,
  created_at TEXT NOT NULL, used_at TEXT,
  PRIMARY KEY (participant, hash)
);

-- Passkeys: the shape only, nothing reads it yet.
CREATE TABLE webauthn_credentials (
  id TEXT PRIMARY KEY, participant TEXT NOT NULL REFERENCES participants (id),
  public_key TEXT NOT NULL, sign_count INTEGER NOT NULL DEFAULT 0, transports TEXT, label TEXT,
  created_at TEXT NOT NULL, last_used_at TEXT, revoked_at TEXT
);

-- The log, and what the limits on attempts count. `subject` is the SHA-256 of
-- the address tried, known or not, and `source` that of the network address,
-- so the log itself names neither. `kind` has no list here: a CHECK cannot
-- grow without rebuilding the table.
CREATE TABLE auth_events (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL, kind TEXT NOT NULL CHECK (length(kind) BETWEEN 1 AND 40),
  participant TEXT REFERENCES participants (id), actor TEXT,
  subject TEXT, source TEXT, detail TEXT
);
CREATE INDEX idx_auth_events_participant ON auth_events (participant, at);
CREATE INDEX idx_auth_events_subject ON auth_events (subject, kind, at);
CREATE INDEX idx_auth_events_source ON auth_events (source, kind, at);
