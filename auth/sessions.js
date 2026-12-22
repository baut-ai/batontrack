/**
 * Sessions: what a signed-in browser carries. The token is 256 random bits
 * in a cookie; the database keeps its SHA-256, so a copy of the database
 * opens nothing. A session is read with its participant on every request: a
 * disable, a new level or a revoke holds from the next one.
 *
 * It lives SESSION_DAYS from its last use. The use is written at most once in
 * TOUCH_MINUTES, so reading a board does not write a row per page. A
 * `pending` session has passed the password and still owes the second factor:
 * it lives PENDING_MINUTES, never slides, and `readSession` answers it with
 * `pending: true` and no more than its participant.
 *
 * `now` is an ISO instant throughout.
 */
import { isoOf } from '../domain/vocab.js';
import { sha256Hex } from './participants.js';
import { base64url } from './passwords.js';

export const SESSION_DAYS = 30;
export const PENDING_MINUTES = 10;
export const TOUCH_MINUTES = 60;
/** `__Host-`: the browser takes it only over HTTPS, for this host alone, with no Domain. */
export const SESSION_COOKIE = '__Host-batontrack';

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** `now` moved by so many minutes. */
export const minutesFrom = (now, minutes) => isoOf(Date.parse(now) + minutes * 60_000);

/** A random secret for a cookie or a link: 256 bits, base64url. */
export const newToken = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

/** The Set-Cookie that hands a session to the browser. */
export const sessionCookie = (token, { pending = false } = {}) =>
  `${SESSION_COOKIE}=${token}; Path=/; Max-Age=${(pending ? PENDING_MINUTES : SESSION_DAYS * 24 * 60) * 60}; Secure; HttpOnly; SameSite=Lax`;

/** The Set-Cookie that takes it back. */
export const clearedCookie = () => `${SESSION_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`;

/** The session token a request carries, or null. */
export function sessionToken(request) {
  for (const part of (request.headers.get('Cookie') || '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === SESSION_COOKIE) {
      const token = part.slice(at + 1).trim();
      return TOKEN.test(token) ? token : null;
    }
  }
  return null;
}

/**
 * The insert of a new session, and its token: { token, hash, statement }, for
 * the batch that opens it. `holds` { sql, params } is what must still be true
 * when it is written: a password changed or a session ended since it was
 * read must open nothing, and the statement then changes no row.
 */
export async function newSession(db, { participant, pending = false, userAgent = null, holds, now }) {
  const token = newToken();
  const expires = minutesFrom(now, pending ? PENDING_MINUTES : SESSION_DAYS * 24 * 60);
  const hash = await sha256Hex(token);
  const statement = db.prepare(`INSERT INTO sessions (hash, participant, pending, created_at, seen_at, expires_at, user_agent) SELECT ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (${holds.sql})`)
    .bind(hash, participant, pending ? 1 : 0, now, now, expires, userAgent ? String(userAgent).slice(0, 200) : null, ...holds.params);
  return { token, hash, statement };
}

/**
 * The live session of a token, or null: { hash, pending, participant: { id,
 * type, level, name, caption }, factor, renewed }. `factor` says the person's
 * second factor is on; `renewed` that the use was written, and the cookie is
 * due again.
 */
export async function readSession(db, token, now) {
  if (typeof token !== 'string' || !TOKEN.test(token)) return null;
  const hash = await sha256Hex(token);
  const row = await db.prepare(`SELECT s.pending, s.seen_at, p.id, p.type, p.level, p.name, p.caption, m.confirmed_at
    FROM sessions s JOIN participants p ON p.id = s.participant LEFT JOIN mfa_totp m ON m.participant = p.id
    WHERE s.hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND p.disabled_at IS NULL AND p.type = 'human'`).bind(hash, now).first();
  if (!row) return null;
  const pending = row.pending === 1;
  const renewed = !pending && row.seen_at <= minutesFrom(now, -TOUCH_MINUTES);
  if (renewed) {
    await db.prepare('UPDATE sessions SET seen_at = ?, expires_at = ? WHERE hash = ? AND revoked_at IS NULL')
      .bind(now, minutesFrom(now, SESSION_DAYS * 24 * 60), hash).run();
  }
  return { hash, pending, renewed, factor: Boolean(row.confirmed_at), participant: { id: row.id, type: row.type, level: row.level, name: row.name, caption: row.caption ?? null } };
}

/** Ends one session, by its token. */
export async function endSession(db, token, now) {
  if (typeof token !== 'string' || !TOKEN.test(token)) return;
  await db.prepare('UPDATE sessions SET revoked_at = ? WHERE hash = ? AND revoked_at IS NULL').bind(now, await sha256Hex(token)).run();
}

/** The statement that ends a person's sessions, all of them or all but `keep` (a hash). */
export const endSessions = (db, participant, now, keep = '') =>
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE participant = ? AND revoked_at IS NULL AND hash <> ?').bind(now, participant, keep ?? '');
