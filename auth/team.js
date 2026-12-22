/**
 * The people of a tracker with accounts: invitations, a person added by
 * hand, and an owner's changes to one. The pages (team-routes.js) and the CLI
 * (bin/accounts.js) call this.
 *
 * An invitation is a link with a level, an end and a number of uses; one
 * with an address is for that address, once. It stands only while the owner
 * who made it is an enabled owner. An owner is invited by address alone: a
 * link passed around must not make owners.
 *
 * A change to a participant is the CLI's own plan (bin/participants.js), so
 * the rules are one set: the last enabled owner stays, and every change
 * writes its participant_events row.
 */
import { plan, readState } from '../bin/participants.js';
import { addressOf, authEvent, passwordStatements } from './accounts.js';
import { newLink } from './links.js';
import { sha256Hex } from './participants.js';
import { minutesFrom, newToken } from './sessions.js';

export const LEVELS = Object.freeze(['owner', 'member', 'viewer']);
export const INVITE = Object.freeze({ days: 7, daysMax: 90, uses: 1, usesMax: 100 });
const EMAIL = /^[^\s@<>"',;:\\()[\]]+@[^\s@<>"',;:\\()[\]]+$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const whole = (n, max) => Number.isInteger(n) && n >= 1 && n <= max;

export const isAddress = (email) => email.length <= 254 && EMAIL.test(email);

/** Why an invitation cannot be made as asked, or null. */
export function inviteProblem({ level, email = null, uses = INVITE.uses, days = INVITE.days }) {
  if (!LEVELS.includes(level)) return `The level is ${LEVELS.join(', ')}.`;
  if (email && !isAddress(email)) return 'That is not an address.';
  if (level === 'owner' && !email) return 'An owner is invited by address: a link anyone may use makes members and viewers.';
  if (!whole(days, INVITE.daysMax)) return `The link lives from 1 to ${INVITE.daysMax} days.`;
  if (!whole(uses, INVITE.usesMax)) return `The link works from 1 to ${INVITE.usesMax} times.`;
  if (email && uses !== 1) return 'A link for one address works once.';
  return null;
}

const nameOf = (value) => String(value ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();

/** Why a name cannot be a participant's, or null. */
export const nameProblem = (name) => (nameOf(name).length >= 1 && nameOf(name).length <= 80 ? null : 'The name has 1 to 80 characters.');

/** Makes an invitation: { token }, shown once, or { problem }. */
export async function createInvite(db, { by, level, email = null, uses = INVITE.uses, days = INVITE.days, now }) {
  const address = email ? addressOf(email) : null;
  const problem = inviteProblem({ level, email: address, uses, days });
  if (problem) return { problem };
  if (address && await db.prepare('SELECT id FROM participants WHERE lower(email) = ?').bind(address).first()) return { problem: 'Someone here has that address already.' };
  const token = newToken();
  await db.batch([
    db.prepare('INSERT INTO invites (hash, level, email, max_uses, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(await sha256Hex(token), level, address, uses, by, now, minutesFrom(now, days * 24 * 60)),
    authEvent(db, { at: now, kind: 'invite_created', actor: by, detail: level }),
  ]);
  return { token };
}

const STANDS = `i.revoked_at IS NULL AND i.expires_at > ? AND i.uses < i.max_uses
  AND EXISTS (SELECT 1 FROM participants o WHERE o.id = i.created_by AND o.level = 'owner' AND o.disabled_at IS NULL)`;

/** The standing invitation of a secret: { id, level, email, by }, or null. */
export async function readInvite(db, token, now) {
  if (typeof token !== 'string' || !TOKEN.test(token)) return null;
  const row = await db.prepare(`SELECT i.id, i.level, i.email, p.name AS by FROM invites i JOIN participants p ON p.id = i.created_by WHERE i.hash = ? AND ${STANDS}`)
    .bind(await sha256Hex(token), now).first();
  return row ?? null;
}

/** The invitations that stand, newest first. */
export const listInvites = async (db, now) =>
  (await db.prepare(`SELECT i.id, i.level, i.email, i.uses, i.max_uses, i.created_by, i.expires_at FROM invites i WHERE ${STANDS} ORDER BY i.id DESC`).bind(now).all()).results;

/** Ends an invitation: whether one stood. */
export async function revokeInvite(db, { id, by, now }) {
  const row = await db.prepare('UPDATE invites SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL RETURNING id').bind(now, id).first();
  if (row) await authEvent(db, { at: now, kind: 'invite_revoked', actor: by, detail: String(id) }).run();
  return Boolean(row);
}

/**
 * An id for a new person, from their name, else their address: lower-case
 * letters, so a mention finds it. `taken(id)` says whether someone has it, in
 * the tables or in an identity of the instance's own.
 */
export async function freeId({ name, email }, taken) {
  const letters = (text) => String(text).normalize('NFKD').toLowerCase().replace(/[^a-z]+/g, '').slice(0, 30);
  const base = letters(name.split(/\s+/)[0]) || letters(email.split('@')[0]) || 'person';
  for (let n = 0; n < 26 * 27; n += 1) {
    const tail = n === 0 ? '' : (n > 26 ? String.fromCharCode(96 + Math.floor((n - 1) / 26)) : '') + String.fromCharCode(97 + ((n - 1) % 26));
    if (!(await taken(base + tail))) return base + tail;
  }
  throw new Error('no free id for a new person');
}

const taker = (db, identity) => async (id) =>
  Boolean(await db.prepare('SELECT id FROM participants WHERE id = ?').bind(id).first()) || Boolean(await identity?.actor?.(id));

const hasAddress = (db, address) => db.prepare('SELECT id FROM participants WHERE lower(email) = ?').bind(address).first();

const added = (db, { id, by, level, now }) =>
  db.prepare("INSERT INTO participant_events (at, actor, kind, participant, to_value) VALUES (?, ?, 'add', ?, ?)").bind(now, by, id, level);

/**
 * Takes an invitation: the person it makes, { id }, or { problem }, or
 * { gone: true } when it no longer stands. The use, the person and the
 * password are one batch, and the first statement fails, taking the rest
 * with it, unless the invitation stands: the level it reads is then null. It
 * must not merely write nothing, or the password after it could be set on
 * someone who took the same id meanwhile.
 */
export async function acceptInvite(db, invite, { name, email, password, identity, now }) {
  const address = invite.email ?? addressOf(email);
  const problem = nameProblem(name) ?? (isAddress(address) ? null : 'That is not an address.');
  if (problem) return { problem };
  if (await hasAddress(db, address)) return { problem: 'Someone here has that address already. If it is you, sign in.' };
  const id = await freeId({ name: nameOf(name), email: address }, taker(db, identity));
  const by = (await db.prepare('SELECT created_by FROM invites WHERE id = ?').bind(invite.id).first()).created_by;
  try {
    await db.batch([
      db.prepare(`INSERT INTO participants (id, type, level, name, email, created_by, created_at, email_verified_at)
        VALUES (?, 'human', (SELECT i.level FROM invites i WHERE i.id = ? AND ${STANDS}), ?, ?, ?, ?, ?)`).bind(id, invite.id, now, nameOf(name), address, by, now, invite.email ? now : null),
      added(db, { id, by, level: invite.level, now }),
      db.prepare('UPDATE invites SET uses = uses + 1 WHERE id = ?').bind(invite.id),
      ...(await passwordStatements(db, { participant: id, password, now })),
      authEvent(db, { at: now, kind: 'invite_taken', participant: id, actor: id, detail: String(invite.id) }),
    ]);
  } catch (err) {
    // Lost to another request: the invitation's last use, or the id or the address.
    if (/constraint/i.test(String(err?.message))) return { gone: true };
    throw err;
  }
  return { id };
}

/** That a participant is an enabled owner, for a statement that acts as one. */
const OWNER = "EXISTS (SELECT 1 FROM participants o WHERE o.id = ? AND o.level = 'owner' AND o.disabled_at IS NULL)";

/** Adds a person by hand: { id, name, email, token }, the token of the link that sets their password, or { problem }. */
export async function addPerson(db, { by, name, email, level, identity, now }) {
  const address = addressOf(email);
  const problem = nameProblem(name) ?? (isAddress(address) ? null : 'That is not an address.') ?? (LEVELS.includes(level) ? null : `The level is ${LEVELS.join(', ')}.`);
  if (problem) return { problem };
  if (await hasAddress(db, address)) return { problem: 'Someone here has that address already.' };
  const id = await freeId({ name: nameOf(name), email: address }, taker(db, identity));
  const { token, statement } = await newLink(db, { participant: id, purpose: 'set_password', email: address, now });
  await db.batch([
    // Fails, as acceptInvite's does, unless the one adding is an owner still.
    db.prepare(`INSERT INTO participants (id, type, level, name, email, created_by, created_at) VALUES (?, 'human', (SELECT ? WHERE ${OWNER}), ?, ?, ?, ?)`).bind(id, level, by, nameOf(name), address, by, now),
    added(db, { id, by, level, now }),
    statement,
  ]);
  return { id, name: nameOf(name), email: address, token };
}

/** A new link that sets a person's password, the earlier ones spent: { name, email, purpose, token }, or null for nobody enabled. */
export async function passwordLink(db, { participant, by, now }) {
  const person = await db.prepare(`SELECT p.name, p.email, w.set_at FROM participants p LEFT JOIN passwords w ON w.participant = p.id
    WHERE p.id = ? AND p.type = 'human' AND p.disabled_at IS NULL AND ${OWNER}`).bind(participant, by).first();
  if (!person) return null;
  const purpose = person.set_at ? 'reset_password' : 'set_password';
  const { token, statement } = await newLink(db, { participant, purpose, email: person.email, now });
  await db.batch([
    db.prepare("UPDATE auth_tokens SET used_at = ? WHERE participant = ? AND used_at IS NULL AND purpose IN ('set_password', 'reset_password')").bind(now, participant),
    statement,
    authEvent(db, { at: now, kind: 'link_made', participant, actor: by }),
  ]);
  return { name: person.name, email: person.email, purpose, token };
}

/**
 * An owner's change to a person: verb 'level' (with value), 'disable' or
 * 'enable', by the CLI's plan, whose CliError says why not. Someone disabled
 * is signed out for good: the plan ends their sessions and links, which do not
 * come back with them.
 */
export async function changePerson(db, { verb, id, value, by, now }) {
  const [participants, tokens] = await Promise.all(readState().map(async (sql) => (await db.prepare(sql).all()).results));
  const { sql } = plan({ verb, id, value }, { participants, tokens }, { now, by });
  await db.batch(sql.map((text) => db.prepare(text)));
}

/** Everyone, for the team page: people first, then agents; the disabled last. */
export const listPeople = async (db) => (await db.prepare(`SELECT p.id, p.type, p.level, p.name, p.email, p.disabled_at, p.email_verified_at,
    w.set_at IS NOT NULL AS has_password, m.confirmed_at IS NOT NULL AS has_factor,
    (SELECT max(s.seen_at) FROM sessions s WHERE s.participant = p.id AND s.pending = 0) AS seen_at
  FROM participants p LEFT JOIN passwords w ON w.participant = p.id LEFT JOIN mfa_totp m ON m.participant = p.id
  ORDER BY p.disabled_at IS NOT NULL, p.type = 'agent', p.name, p.id`).all()).results;
