/**
 * The default identity: who an actor is, read
 * from the participants tables (migrations/0002-participants.sql) on every
 * call, so a disable or a revoke holds from the next request on.
 *
 *   participantsIdentity(db, { personal }) -> {
 *     bearer(token)  whose token's SHA-256 is stored, not revoked nor past its
 *                    end: an agent, or a person of a level in `personal`
 *     access(email)  a person by address, case ignored
 *     actor(id)      anyone by id
 *     actors()       everyone, in id order
 *     known()        a Map of id to participant: one read, for a whole call
 *   }
 *
 * Each answers { id, type, level, name, caption } or null, and none answers
 * a disabled participant. Every method is async: it reads the database.
 */

import { isoOf } from '../domain/vocab.js';

/** The SHA-256 of a text, lower-case hex: how a token is stored. */
export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const COLUMNS = 'p.id, p.type, p.level, p.name, p.caption';

/** A row as X5 answers it. */
const shape = (row) => (row ? { id: row.id, type: row.type, level: row.level, name: row.name, caption: row.caption ?? null } : null);

/**
 * The identity over the participants of `db` (a D1 database, or one that
 * answers as it does). `personal` lists the levels of the people whose own
 * tokens (auth/tokens.js) let their agents in: nobody's by default.
 */
export function participantsIdentity(db, { personal = [] } = {}) {
  if (!db || typeof db.prepare !== 'function') throw new TypeError('participantsIdentity reads a D1 database.');
  const one = async (sql, ...params) => shape(await db.prepare(sql).bind(...params).first());
  const all = async () => (await db.prepare(`SELECT ${COLUMNS} FROM participants p WHERE p.disabled_at IS NULL ORDER BY p.id`).all()).results.map(shape);
  return Object.freeze({
    async bearer(token) {
      if (typeof token !== 'string' || !token) return null;
      const hash = await sha256Hex(token);
      return one(`SELECT ${COLUMNS} FROM agent_tokens t JOIN participants p ON p.id = t.participant
        WHERE t.hash = ? AND t.revoked_at IS NULL AND (t.expires_at IS NULL OR t.expires_at > ?) AND p.disabled_at IS NULL
        AND (p.type = 'agent' OR p.level IN (SELECT value FROM json_each(?)))`, hash, isoOf(Date.now()), JSON.stringify(personal));
    },
    async access(email) {
      if (typeof email !== 'string' || !email.trim()) return null;
      return one(`SELECT ${COLUMNS} FROM participants p WHERE lower(p.email) = ? AND p.type = 'human' AND p.disabled_at IS NULL`, email.trim().toLowerCase());
    },
    async actor(id) {
      if (typeof id !== 'string' || !id) return null;
      return one(`SELECT ${COLUMNS} FROM participants p WHERE p.id = ? AND p.disabled_at IS NULL`, id);
    },
    actors: all,
    async known() {
      return new Map((await all()).map((p) => [p.id, p]));
    },
  });
}

/** Whether `identity` is one participantsIdentity made: its answers are async, read once per call. */
export const readsParticipants = (identity) => typeof identity?.known === 'function';
