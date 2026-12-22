/**
 * Mailed links: a random secret good once, for one person, one purpose and
 * the address it was sent to. The database keeps its SHA-256.
 *
 * A link stands while it is unused and in its time, its person is enabled,
 * and the person's address is still the one it went to.
 */
import { addressOf, authEvent, passwordStatements } from './accounts.js';
import { sha256Hex } from './participants.js';
import { minutesFrom, newToken } from './sessions.js';

/** How long each kind of link lives, in minutes. */
export const LINK_MINUTES = Object.freeze({ reset_password: 30, set_password: 72 * 60 });

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** The insert of a new link, and its secret: { token, statement }. */
export async function newLink(db, { participant, purpose, email, now }) {
  const token = newToken();
  const statement = db.prepare('INSERT INTO auth_tokens (hash, participant, purpose, email, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(await sha256Hex(token), participant, purpose, addressOf(email), now, minutesFrom(now, LINK_MINUTES[purpose]));
  return { token, statement };
}

/** The standing link of a secret that sets a password: { hash, purpose, participant: { id, name, email } }, or null. */
export async function readLink(db, token, now) {
  if (typeof token !== 'string' || !TOKEN.test(token)) return null;
  const row = await db.prepare(`SELECT t.hash, t.purpose, p.id, p.name, p.email FROM auth_tokens t JOIN participants p ON p.id = t.participant
    WHERE t.hash = ? AND t.purpose IN ('set_password', 'reset_password') AND t.used_at IS NULL AND t.expires_at > ?
      AND p.type = 'human' AND p.disabled_at IS NULL AND lower(p.email) = t.email`).bind(await sha256Hex(token), now).first();
  return row ? { hash: row.hash, purpose: row.purpose, participant: { id: row.id, name: row.name, email: row.email } } : null;
}

/**
 * Spends a standing link on a password: true, or false when another request
 * spent it first. The link reached its person, by mail or by an owner's hand,
 * so the address counts as theirs.
 */
export async function spendLink(db, link, { password, now }) {
  const taken = await db.prepare('UPDATE auth_tokens SET used_at = ? WHERE hash = ? AND used_at IS NULL RETURNING hash').bind(now, link.hash).first();
  if (!taken) return false;
  await db.batch([
    ...(await passwordStatements(db, { participant: link.participant.id, password, kind: link.purpose === 'reset_password' ? 'password_reset' : 'password_set', now })),
    db.prepare('UPDATE participants SET email_verified_at = coalesce(email_verified_at, ?) WHERE id = ?').bind(now, link.participant.id),
  ]);
  return true;
}

/** How many reset links an address and a network address may ask for in an hour. */
export const RESET_LIMITS = Object.freeze({ address: 3, source: 20, minutes: 60 });

/**
 * A request to reset the password of an address: { token, participant } to
 * mail, or null, when nobody has the address or too many were asked for. The
 * page says the same either way.
 */
export async function askReset(db, { email, source = null, now }) {
  const address = addressOf(email);
  const subject = await sha256Hex(address);
  const from = source ? await sha256Hex(source) : null;
  const { id } = await db.prepare("INSERT INTO auth_events (at, kind, subject, source) VALUES (?, 'reset_asked', ?, ?) RETURNING id").bind(now, subject, from).first();
  const since = minutesFrom(now, -RESET_LIMITS.minutes);
  const count = await db.prepare(`SELECT
      (SELECT count(*) FROM auth_events WHERE subject = ?1 AND kind = 'reset_asked' AND at > ?3 AND id <= ?4) AS address,
      (SELECT count(*) FROM auth_events WHERE source = ?2 AND kind = 'reset_asked' AND at > ?3 AND id <= ?4) AS source`)
    .bind(subject, from, since, id).first();
  if (count.address > RESET_LIMITS.address || count.source > RESET_LIMITS.source) return null;
  const person = await db.prepare("SELECT id, name, email FROM participants WHERE lower(email) = ? AND type = 'human' AND disabled_at IS NULL").bind(address).first();
  if (!person) return null;
  const { token, statement } = await newLink(db, { participant: person.id, purpose: 'reset_password', email: person.email, now });
  await db.batch([statement, authEvent(db, { at: now, kind: 'reset_sent', participant: person.id })]);
  return { token, participant: person };
}
