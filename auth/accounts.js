/**
 * Signing in with an address and a password, and setting the password. The
 * pages call this; it holds the rules and writes the log (auth_events).
 *
 * A refusal says as little as it can: an address nobody has, a person with no
 * password and a wrong password are one answer, after the same work.
 *
 * The limits count the log. An attempt is written as failed before the
 * password is checked and turned into a sign-in after, so attempts sent at
 * once are all counted. An address takes LIMITS.address failures in
 * LIMITS.minutes since its last sign-in, a network address LIMITS.source of
 * any. An attempt over a limit is not itself a failure: a lock ends on time
 * however often it is tried.
 */
import { sha256Hex } from './participants.js';
import { hashPassword, needsRehash, verifyPassword } from './passwords.js';
import { endSessions, minutesFrom, newSession } from './sessions.js';
import { endTokens } from './tokens.js';

export const LIMITS = Object.freeze({ address: 5, source: 30, minutes: 15 });

/** An address as it is compared and stored. */
export const addressOf = (email) => String(email ?? '').trim().toLowerCase();

/** One row of the log. */
export const authEvent = (db, { at, kind, participant = null, actor = null, subject = null, source = null, detail = null }) =>
  db.prepare('INSERT INTO auth_events (at, kind, participant, actor, subject, source, detail) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(at, kind, participant, actor, subject, source, detail);

const turn = (db, id, kind, participant = null) =>
  db.prepare('UPDATE auth_events SET kind = ?, participant = ? WHERE id = ?').bind(kind, participant, id);

/** Whether attempt `id` is past a limit. Only failures up to it count, so of attempts racing, the first ones pass. */
async function overLimit(db, { id, subject, source, now }) {
  const since = minutesFrom(now, -LIMITS.minutes);
  const row = await db.prepare(`SELECT
      (SELECT count(*) FROM auth_events WHERE subject = ?1 AND kind = 'sign_in_failed' AND at > ?3 AND id <= ?4
        AND id > coalesce((SELECT max(id) FROM auth_events WHERE subject = ?1 AND kind = 'sign_in'), 0)) AS address,
      (SELECT count(*) FROM auth_events WHERE source = ?2 AND kind = 'sign_in_failed' AND at > ?3 AND id <= ?4) AS source`)
    .bind(subject, source, since, id).first();
  return row.address > LIMITS.address || row.source > LIMITS.source;
}

/**
 * A sign-in: { token, pending, participant } or { refused: 'credentials' |
 * 'limited' }. `source` is the network address it came from. `pending` says a
 * second factor is still owed.
 */
export async function signIn(db, { email, password, source = null, userAgent = null, now }) {
  const address = addressOf(email);
  const subject = await sha256Hex(address);
  const from = source ? await sha256Hex(source) : null;
  const { id } = await db.prepare("INSERT INTO auth_events (at, kind, subject, source) VALUES (?, 'sign_in_failed', ?, ?) RETURNING id").bind(now, subject, from).first();
  if (await overLimit(db, { id, subject, source: from, now })) {
    await turn(db, id, 'sign_in_limited').run();
    return { refused: 'limited' };
  }
  const row = await db.prepare(`SELECT p.id, w.hash, m.confirmed_at FROM participants p
    LEFT JOIN passwords w ON w.participant = p.id LEFT JOIN mfa_totp m ON m.participant = p.id
    WHERE lower(p.email) = ? AND p.type = 'human' AND p.disabled_at IS NULL`).bind(address).first();
  if (!(await verifyPassword(password, row?.hash ?? null))) return { refused: 'credentials' };
  const pending = Boolean(row.confirmed_at);
  const { token, hash, statement } = await newSession(db, {
    participant: row.id, pending, userAgent, now, holds: { sql: 'SELECT 1 FROM passwords WHERE participant = ? AND hash = ?', params: [row.id, row.hash] },
  });
  const batch = [
    statement,
    db.prepare('UPDATE auth_events SET kind = ?, participant = ? WHERE id = ? AND EXISTS (SELECT 1 FROM sessions WHERE hash = ?)').bind(pending ? 'password_passed' : 'sign_in', row.id, id, hash),
  ];
  // The hash read is named, so a password changed meanwhile is not put back.
  if (needsRehash(row.hash)) batch.push(db.prepare('UPDATE passwords SET hash = ? WHERE participant = ? AND hash = ?').bind(await hashPassword(password), row.id, row.hash));
  const [opened] = await db.batch(batch);
  if (!opened.meta.changes) return { refused: 'credentials' };
  return { token, pending, participant: row.id };
}

/**
 * Whether `password` is this person's, asked before a change by someone
 * already signed in: 'ok', 'wrong' or 'limited'. A browser left open must not
 * become a place to guess it, so failures are counted as a sign-in's are.
 */
export async function checkPassword(db, { participant, password, now }) {
  const { id } = await db.prepare("INSERT INTO auth_events (at, kind, participant, actor) VALUES (?1, 'password_check_failed', ?2, ?2) RETURNING id").bind(now, participant).first();
  const { n } = await db.prepare("SELECT count(*) AS n FROM auth_events WHERE participant = ? AND kind = 'password_check_failed' AND at > ? AND id <= ?")
    .bind(participant, minutesFrom(now, -LIMITS.minutes), id).first();
  if (n > LIMITS.address) {
    await turn(db, id, 'password_check_limited', participant).run();
    return 'limited';
  }
  const row = await db.prepare('SELECT hash FROM passwords WHERE participant = ?').bind(participant).first();
  if (!(await verifyPassword(password, row?.hash ?? null))) return 'wrong';
  await turn(db, id, 'password_checked', participant).run();
  return 'ok';
}

/**
 * The statements that set a person's password: every session ends but `keep`
 * (the hash of the one that asked), their agents' tokens end, and mailed
 * links still open are spent.
 * `actor` is who set it, `kind` how the log names it.
 */
export async function passwordStatements(db, { participant, password, actor = participant, kind = 'password_set', keep = null, now }) {
  return [
    db.prepare('INSERT INTO passwords (participant, hash, set_at) VALUES (?1, ?2, ?3) ON CONFLICT (participant) DO UPDATE SET hash = ?2, set_at = ?3')
      .bind(participant, await hashPassword(password), now),
    endSessions(db, participant, now, keep),
    endTokens(db, participant, now),
    db.prepare("UPDATE auth_tokens SET used_at = ? WHERE participant = ? AND used_at IS NULL AND purpose IN ('set_password', 'reset_password')").bind(now, participant),
    authEvent(db, { at: now, kind, participant, actor }),
  ];
}

export const setPassword = async (db, args) => { await db.batch(await passwordStatements(db, args)); };
