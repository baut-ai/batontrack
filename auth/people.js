/**
 * The package's `/accounts` entry: what an instance builds a sign-up of its
 * own from. The engine adds people by an owner's hand alone (team.js); who
 * else may join, what they are asked and what proves their address is the
 * instance's to say. It serves those pages, and calls this for the account.
 *
 *   joinPerson(db, { id, name, email, password, level, now, also })
 *   erasePerson(db, { id, now, also })
 *
 * The rest of the entry are the parts the engine's own pages stand on: the
 * password's rules and check, the forms' tokens, the log the limits count.
 */
import { addressOf, authEvent, passwordStatements } from './accounts.js';
import { sha256Hex } from './participants.js';
import { base64url } from './passwords.js';
import { isAddress, nameProblem } from './team.js';

export { addressOf, authEvent, checkPassword } from './accounts.js';
export { networkOf } from './account-routes.js';
export { endClients } from './clients.js';
export { sameOrigin } from './csrf.js';
export { sha256Hex } from './participants.js';
export { PASSWORD_MIN, leakCount, passwordProblem } from './passwords.js';
export { clearedCookie, minutesFrom, newToken } from './sessions.js';
export { isAddress, nameProblem } from './team.js';

const ID = /^[a-z][a-z0-9_-]{0,39}$/;

/**
 * Adds a person who proved their address, with their password: { id }, or
 * { taken: true } when someone has the address or the id. `also` are the
 * instance's own statements for the same batch: one that fails keeps the
 * person out. An owner is made by an owner, never here.
 */
export async function joinPerson(db, { id, name, email, password, level = 'member', now, also = [] }) {
  const address = addressOf(email);
  if (!ID.test(id ?? '')) throw new TypeError(`not a participant's id: ${id}`);
  if (!['member', 'viewer'].includes(level)) throw new TypeError('a person joins as a member or a viewer.');
  if (nameProblem(name) || !isAddress(address)) throw new TypeError('a person has a name of 1 to 80 characters and an address.');
  try {
    await db.batch([
      db.prepare("INSERT INTO participants (id, type, level, name, email, created_by, created_at, email_verified_at) VALUES (?1, 'human', ?2, ?3, ?4, ?1, ?5, ?5)")
        .bind(id, level, String(name).trim(), address, now),
      db.prepare("INSERT INTO participant_events (at, actor, kind, participant, to_value) VALUES (?1, ?2, 'add', ?2, ?3)").bind(now, id, level),
      ...(await passwordStatements(db, { participant: id, password, now })),
      authEvent(db, { at: now, kind: 'joined', participant: id, actor: id }),
      ...also,
    ]);
  } catch (err) {
    if (/UNIQUE constraint/i.test(String(err?.message)) && await db.prepare('SELECT id FROM participants WHERE lower(email) = ? OR id = ?').bind(address, id).first()) return { taken: true };
    throw err;
  }
  return { id };
}

/**
 * Takes a person's data out of the tracker, at their own request: their name,
 * address, caption, password, sessions, tokens, links and second factor go, and the
 * log no longer leads to them. The row stays, disabled and nameless, since
 * tasks and comments carry its id: an id made from a name still says it, so
 * an instance that erases people gives them ids that say nothing. What a
 * comment says is left as written. Their clients' grants are in the OAuth
 * provider's store: endClients ends them.
 *
 * True, or false for nobody, an agent or an owner, who first stops being one.
 * `also` are the instance's own statements for the same batch.
 */
export async function erasePerson(db, { id, now, also = [] }) {
  const person = await db.prepare("SELECT email, disabled_at FROM participants WHERE id = ? AND type = 'human' AND level <> 'owner'").bind(id).first();
  if (!person) return false;
  const address = addressOf(person.email);
  const subject = await sha256Hex(address);
  // The table asks every person for an address: this one is nobody's (RFC 2606).
  const nowhere = `erased-${base64url(crypto.getRandomValues(new Uint8Array(12))).toLowerCase()}@invalid`;
  const drop = (table) => db.prepare(`DELETE FROM ${table} WHERE participant = ?`).bind(id);
  await db.batch([
    // Fails, taking the rest with it, if they became an owner meanwhile: the name is then null.
    db.prepare("UPDATE participants SET name = CASE WHEN level <> 'owner' THEN 'Erased' END, email = ?, caption = NULL, email_verified_at = NULL, disabled_at = coalesce(disabled_at, ?) WHERE id = ?").bind(nowhere, now, id),
    ...(person.disabled_at ? [] : [db.prepare("INSERT INTO participant_events (at, actor, kind, participant, to_value) VALUES (?1, ?2, 'disable', ?2, ?1)").bind(now, id)]),
    db.prepare("UPDATE participant_events SET from_value = NULL, to_value = NULL WHERE participant = ? AND kind IN ('caption', 'token_issue', 'token_revoke')").bind(id),
    ...['agent_tokens', 'passwords', 'sessions', 'auth_tokens', 'mfa_totp', 'mfa_recovery_codes', 'webauthn_credentials'].map(drop),
    db.prepare('UPDATE invites SET email = NULL, revoked_at = coalesce(revoked_at, ?) WHERE email = ?').bind(now, address),
    db.prepare('UPDATE auth_events SET subject = NULL, source = NULL, detail = NULL WHERE participant = ? OR subject = ?').bind(id, subject),
    ...also,
  ]);
  return true;
}
