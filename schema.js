/**
 * The engine's schema as names: its migration files, its ledger, and the
 * tables and indexes those files create. Data only, so a module that needs
 * a name (batch.js reads ENGINE_TABLES on every write) takes nothing else.
 * engine/migrations.test.mjs holds each list equal to the files.
 */

/** The table the engine's migrations are recorded in, one row per file, in the layout a D1 ledger has. */
export const LEDGER = 'batontrack_migrations';

/** The engine's migration files, in the order they run. */
export const MIGRATIONS = /* @__PURE__ */ Object.freeze(['0001-baseline.sql', '0002-participants.sql', '0003-accounts.sql', '0004-projects.sql', '0005-token-expiry.sql']);

/** The tables the engine's migrations create: a policy writes one only through the helpers, `labels` by insert too. */
export const ENGINE_TABLES = /* @__PURE__ */ Object.freeze([
  LEDGER, 'sequences', 'issues', 'labels', 'issue_labels', 'links', 'checklist_items', 'comments',
  'comment_mentions', 'comment_acks', 'description_revisions', 'events', 'archive_issues', 'archive_comments',
  'participants', 'agent_tokens', 'participant_events',
  'passwords', 'sessions', 'invites', 'auth_tokens', 'mfa_totp', 'mfa_recovery_codes', 'webauthn_credentials', 'auth_events',
  'organizations', 'projects', 'project_events',
]);

/** The indexes the engine's migrations create: a policy's file drops none. */
export const ENGINE_INDEXES = /* @__PURE__ */ Object.freeze([
  'idx_issues_status', 'idx_issues_assignee_status', 'idx_issues_parent', 'idx_issues_updated', 'idx_issues_reviewer', 'idx_issues_succeeds',
  'idx_issue_labels_label', 'idx_links_blocked', 'idx_checklist_item_key', 'idx_comments_issue', 'idx_comment_mentions_actor',
  'idx_events_issue', 'idx_events_at', 'idx_events_actor', 'idx_archive_comments_key',
  'idx_sessions_participant', 'idx_auth_tokens_participant', 'idx_auth_events_participant', 'idx_auth_events_subject', 'idx_auth_events_source',
  'idx_projects_org', 'idx_issues_project',
]);

/** The ledger's definition, as migrations/0001-baseline.sql writes it: an adoption creates it in these words alone. */
export const LEDGER_TABLE = `CREATE TABLE ${LEDGER} (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT UNIQUE,
  applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
)`;
