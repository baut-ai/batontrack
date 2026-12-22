/**
 * The second factor: a time-based code (RFC 6238: SHA-1, six digits, thirty
 * seconds) from an authenticator app, or one of ten recovery codes, each good
 * once.
 *
 * The app's secret has to be read back to check a code, so it is kept
 * encrypted (AES-GCM, bound to its person) under the Worker's secret
 * ACCOUNTS_KEY: a copy of the database makes no codes. A recovery code is
 * kept as its SHA-256.
 *
 * A code is taken within one step of the clock and never twice: the step of
 * the last one taken is written, and only a later one passes.
 */
import { authEvent } from './accounts.js';
import { sha256Hex } from './participants.js';
import { base64url, sameBytes, unbase64url } from './passwords.js';
import { endSessions, minutesFrom, newSession } from './sessions.js';
import { endTokens } from './tokens.js';

export const STEP_SECONDS = 30;
export const RECOVERY_CODES = 10;
/** Wrong codes a person takes in so many minutes. */
export const FACTOR_LIMITS = Object.freeze({ failures: 5, minutes: 15 });
/** How long a secret shown and not confirmed may still be. */
export const SETUP_MINUTES = 15;
export const KEY_LENGTH_MIN = 32;

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
// No 0, 1, I, L, O or U: a code is read off paper.
const RECOVERY = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const enc = new TextEncoder();

/** The Worker's key for the secrets, or null when it has none; one too short throws. */
export function factorKey(env) {
  const key = env.ACCOUNTS_KEY;
  if (!key) return null;
  if (String(key).length < KEY_LENGTH_MIN) throw new Error(`ACCOUNTS_KEY has fewer than ${KEY_LENGTH_MIN} characters`);
  return String(key);
}

export function base32(bytes) {
  let out = '';
  let bits = 0;
  let value = 0;
  for (const b of bytes) {
    value = (value << 8) | b;
    for (bits += 8; bits >= 5; bits -= 5) out += BASE32[(value >>> (bits - 5)) & 31];
    value &= 255;
  }
  return bits ? out + BASE32[(value << (5 - bits)) & 31] : out;
}

const aes = async (key) => {
  const material = await crypto.subtle.importKey('raw', enc.encode(key), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: enc.encode('batontrack-totp') }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
};

/** A secret as it is stored for `participant`: `v1.<iv>.<ciphertext>`. */
export async function sealSecret(bytes, { key, participant }) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(participant) }, await aes(key), bytes);
  return `v1.${base64url(iv)}.${base64url(new Uint8Array(sealed))}`;
}

export async function openSecret(text, { key, participant }) {
  const [version, iv, sealed] = String(text).split('.');
  if (version !== 'v1') throw new Error('a stored second factor is not one this version reads');
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unbase64url(iv), additionalData: enc.encode(participant) }, await aes(key), unbase64url(sealed)));
}

const stepOf = (now) => Math.floor(Date.parse(now) / 1000 / STEP_SECONDS);

/** The code of a secret at a step. */
export async function codeAt(secret, step) {
  const counter = new DataView(new ArrayBuffer(8));
  counter.setBigUint64(0, BigInt(step));
  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const mac = new DataView(await crypto.subtle.sign('HMAC', key, counter.buffer));
  return String((mac.getUint32(mac.getUint8(19) & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** The step a code is right for, the latest first, within one of now's; or null. */
async function stepFor(secret, code, now) {
  let found = null;
  for (const step of [stepOf(now) - 1, stepOf(now), stepOf(now) + 1]) if (sameBytes(enc.encode(await codeAt(secret, step)), enc.encode(code))) found = step;
  return found;
}

/** What an authenticator app scans. */
export const otpauth = ({ secret, server, email }) =>
  `otpauth://totp/${encodeURIComponent(server)}:${encodeURIComponent(email)}?secret=${base32(secret)}&issuer=${encodeURIComponent(server)}`;

const plain = (code) => String(code ?? '').toUpperCase().replace(/[\s-]+/g, '');

/** Fresh recovery codes, XXXX-XXXX-XXXX each, with the statements that replace the old ones. */
async function recoveryCodes(db, participant, now) {
  const codes = Array.from({ length: RECOVERY_CODES }, () => {
    let code = '';
    while (code.length < 12) for (const b of crypto.getRandomValues(new Uint8Array(24))) if (b < 240 && code.length < 12) code += RECOVERY[b % 30];
    return code;
  });
  const insert = db.prepare('INSERT INTO mfa_recovery_codes (participant, hash, created_at) VALUES (?, ?, ?)');
  return {
    codes: codes.map((c) => c.match(/.{4}/g).join('-')),
    statements: [
      db.prepare('DELETE FROM mfa_recovery_codes WHERE participant = ?').bind(participant),
      ...(await Promise.all(codes.map(async (c) => insert.bind(participant, await sha256Hex(c), now)))),
    ],
  };
}

/** A person's second factor: { on, pending, left }: pending while a secret shown waits for its first code, left the recovery codes unused. */
export async function factorOf(db, participant, now) {
  const row = await db.prepare(`SELECT confirmed_at, created_at, (SELECT count(*) FROM mfa_recovery_codes c WHERE c.participant = m.participant AND c.used_at IS NULL) AS left
    FROM mfa_totp m WHERE participant = ?`).bind(participant).first();
  return { on: Boolean(row?.confirmed_at), pending: Boolean(row && !row.confirmed_at && row.created_at > minutesFrom(now, -SETUP_MINUTES)), left: row?.left ?? 0 };
}

/** Starts a set-up with a new secret; one confirmed already is left alone. Whether it started. */
export async function startFactor(db, { participant, key, now }) {
  const sealed = await sealSecret(crypto.getRandomValues(new Uint8Array(20)), { key, participant });
  const row = await db.prepare(`INSERT INTO mfa_totp (participant, secret, created_at) VALUES (?1, ?2, ?3)
    ON CONFLICT (participant) DO UPDATE SET secret = ?2, created_at = ?3, last_step = NULL WHERE confirmed_at IS NULL RETURNING participant`).bind(participant, sealed, now).first();
  return Boolean(row);
}

/** The secret of a set-up that waits, to show; null when none does. */
export async function pendingSecret(db, { participant, key, now }) {
  const row = await db.prepare('SELECT secret FROM mfa_totp WHERE participant = ? AND confirmed_at IS NULL AND created_at > ?').bind(participant, minutesFrom(now, -SETUP_MINUTES)).first();
  return row ? openSecret(row.secret, { key, participant }) : null;
}

/** Ends a set-up with its first code: { codes }, the recovery codes shown once, or null for a wrong one. `keep` is the session that asked. */
export async function confirmFactor(db, { participant, code, key, keep = null, now }) {
  const secret = await pendingSecret(db, { participant, key, now });
  const step = secret && await stepFor(secret, plain(code), now);
  if (!step) return null;
  const taken = await db.prepare('UPDATE mfa_totp SET confirmed_at = ?, last_step = ? WHERE participant = ? AND confirmed_at IS NULL RETURNING participant').bind(now, step, participant).first();
  if (!taken) return null;
  const { codes, statements } = await recoveryCodes(db, participant, now);
  await db.batch([...statements, endSessions(db, participant, now, keep), authEvent(db, { at: now, kind: 'factor_on', participant, actor: participant })]);
  return { codes };
}

/**
 * Checks a code of a person whose second factor is on, and spends it: 'ok',
 * 'wrong' or 'limited'. A failure is written before the check, so codes sent
 * at once are all counted.
 */
export async function takeCode(db, { participant, code, key, now }) {
  const { id } = await db.prepare("INSERT INTO auth_events (at, kind, participant, actor) VALUES (?1, 'factor_failed', ?2, ?2) RETURNING id").bind(now, participant).first();
  const turn = (kind) => db.prepare('UPDATE auth_events SET kind = ? WHERE id = ?').bind(kind, id).run();
  const { n } = await db.prepare("SELECT count(*) AS n FROM auth_events WHERE participant = ? AND kind = 'factor_failed' AND at > ? AND id <= ?")
    .bind(participant, minutesFrom(now, -FACTOR_LIMITS.minutes), id).first();
  if (n > FACTOR_LIMITS.failures) {
    await turn('factor_limited');
    return 'limited';
  }
  const given = plain(code);
  if (/^\d{6}$/.test(given)) {
    const row = key ? await db.prepare('SELECT secret FROM mfa_totp WHERE participant = ? AND confirmed_at IS NOT NULL').bind(participant).first() : null;
    const step = row && await stepFor(await openSecret(row.secret, { key, participant }), given, now);
    if (step && await db.prepare('UPDATE mfa_totp SET last_step = ?1 WHERE participant = ?2 AND (last_step IS NULL OR last_step < ?1) RETURNING participant').bind(step, participant).first()) {
      await turn('factor_passed');
      return 'ok';
    }
    return 'wrong';
  }
  if (given.length === 12 && await db.prepare(`UPDATE mfa_recovery_codes SET used_at = ? WHERE participant = ? AND hash = ? AND used_at IS NULL
      AND EXISTS (SELECT 1 FROM mfa_totp m WHERE m.participant = mfa_recovery_codes.participant AND m.confirmed_at IS NOT NULL) RETURNING hash`).bind(now, participant, await sha256Hex(given)).first()) {
    await turn('recovery_used');
    return 'ok';
  }
  return 'wrong';
}

/** The session a passed second factor opens in place of the pending one: its token, a new secret, so the one that waited opens nothing; null when that one was ended meanwhile. */
export async function finishSignIn(db, { participant, pendingHash, userAgent, now }) {
  const { email } = await db.prepare('SELECT lower(email) AS email FROM participants WHERE id = ?').bind(participant).first();
  const { token, statement } = await newSession(db, {
    participant, userAgent, now, holds: { sql: 'SELECT 1 FROM sessions WHERE hash = ? AND revoked_at IS NULL', params: [pendingHash] },
  });
  const [opened] = await db.batch([statement, db.prepare('UPDATE sessions SET revoked_at = ? WHERE hash = ? AND revoked_at IS NULL').bind(now, pendingHash)]);
  if (!opened.meta.changes) return null;
  await db.batch([
    authEvent(db, { at: now, kind: 'sign_in', participant, subject: await sha256Hex(email) }),
  ]);
  return token;
}

/** Replaces the recovery codes: the new ones, shown once. */
export async function renewCodes(db, { participant, now }) {
  const { codes, statements } = await recoveryCodes(db, participant, now);
  await db.batch([...statements, authEvent(db, { at: now, kind: 'recovery_renewed', participant, actor: participant })]);
  return codes;
}

/** Turns the second factor off: by the person, or by an owner for one who lost it, which signs them out too. Whether there was one. */
export async function dropFactor(db, { participant, by = participant, keep = null, now }) {
  if (!(await factorOf(db, participant, now)).on) return false;
  await db.batch([
    db.prepare('DELETE FROM mfa_totp WHERE participant = ?').bind(participant),
    db.prepare('DELETE FROM mfa_recovery_codes WHERE participant = ?').bind(participant),
    endSessions(db, participant, now, keep),
    ...(by === participant ? [] : [endTokens(db, participant, now)]),
    authEvent(db, { at: now, kind: by === participant ? 'factor_off' : 'factor_reset', participant, actor: by }),
  ]);
  return true;
}
