/**
 * The tokens a person makes for their own agents, on the account page of a
 * tracker with `accounts: { tokens }`. The bearer acts as that person, on MCP
 * and wherever else the policy lets them (`opens`), and never reaches the
 * account pages, which take a session: it makes no other token and changes
 * no password. It is stored as its SHA-256, shown once, and ends by its date.
 *
 * They sit in agent_tokens beside the agents' own. A new password, a disable
 * and a second factor an owner resets end them all.
 */
import { sha256Hex } from './participants.js';
import { minutesFrom, newToken } from './sessions.js';

export const TOKEN_DAYS = Object.freeze([30, 90, 365]);
export const TOKENS_MAX = 10;
/** Says what a leaked one is, to people and to scanners. */
const PREFIX = 'btp_';
const SHOWN = 12;

const STANDS = 'participant = ? AND revoked_at IS NULL AND expires_at > ?';

/** Makes one: { token, until }, shown once, or { problem }. */
export async function issueToken(db, { participant, label, days, now }) {
  const name = String(label ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();
  if (!name || name.length > 80) return { problem: 'Name the token, in 80 characters at most: where it will be used.' };
  if (!TOKEN_DAYS.includes(days)) return { problem: `A token lives ${TOKEN_DAYS.join(', ')} days.` };
  const token = `${PREFIX}${newToken()}`;
  const hash = await sha256Hex(token);
  const until = minutesFrom(now, days * 24 * 60);
  // The count and the insert are one statement: two forms at once do not pass the limit.
  const [made] = await db.batch([
    db.prepare(`INSERT INTO agent_tokens (hash, participant, label, created_by, created_at, expires_at)
      SELECT ?1, id, ?3, id, ?4, ?5 FROM participants WHERE id = ?2 AND type = 'human' AND disabled_at IS NULL
      AND (SELECT count(*) FROM agent_tokens WHERE participant = ?2 AND revoked_at IS NULL AND expires_at > ?4) < ?6`)
      .bind(hash, participant, name, now, until, TOKENS_MAX),
    db.prepare(`INSERT INTO participant_events (at, actor, kind, participant, to_value)
      SELECT ?1, ?2, 'token_issue', ?2, ?3 WHERE EXISTS (SELECT 1 FROM agent_tokens WHERE hash = ?4)`).bind(now, participant, name, hash),
  ]);
  if (!made.meta.changes) return { problem: `You have ${TOKENS_MAX} tokens already: revoke one first.` };
  return { token, until };
}

/** A person's live tokens, newest first: [{ id, label, created_at, expires_at }]. `id` is the start of the hash. */
export const listTokens = async (db, participant, now) =>
  (await db.prepare(`SELECT substr(hash, 1, ${SHOWN}) AS id, label, created_at, expires_at FROM agent_tokens WHERE ${STANDS} ORDER BY created_at DESC, hash`)
    .bind(participant, now).all()).results;

/** Revokes one of their own, by the id listTokens gives: whether one stood. */
export async function revokeToken(db, { participant, id, now }) {
  if (!new RegExp(`^[0-9a-f]{${SHOWN}}$`).test(id ?? '')) return false;
  const mine = `${STANDS} AND substr(hash, 1, ${SHOWN}) = ?`;
  const [, ended] = await db.batch([
    db.prepare(`INSERT INTO participant_events (at, actor, kind, participant, to_value) SELECT ?, participant, 'token_revoke', participant, label FROM agent_tokens WHERE ${mine}`)
      .bind(now, participant, now, id),
    db.prepare(`UPDATE agent_tokens SET revoked_at = ? WHERE ${mine}`).bind(now, participant, now, id),
  ]);
  return ended.meta.changes > 0;
}

/** The statement that ends every token of a person. */
export const endTokens = (db, participant, now) =>
  db.prepare("UPDATE agent_tokens SET revoked_at = ? WHERE participant = ? AND revoked_at IS NULL AND EXISTS (SELECT 1 FROM participants p WHERE p.id = participant AND p.type = 'human')").bind(now, participant);
