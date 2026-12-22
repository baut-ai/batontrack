/**
 * The participants CLI's plans (no participant UI, no self-service
 * tokens), pure: from the state a database
 * holds and a command, the SQL to send and what to print. No file, process
 * or network here; bin/batontrack.mjs reads the state and sends the SQL.
 *
 *   readState()                         the SELECTs whose rows make `state`
 *   plan(command, state, { now, by, token })
 *     -> { sql: [statements], print: [lines] } or throws CliError
 *
 * A command is { verb, id, ...options }:
 *   participant add <id> --type --level --name [--email] [--caption]
 *   participant level <id> <level> | caption <id> [<text>] | disable <id> | enable <id>
 *   participant list
 *   token issue <id> [--label]  |  token revoke <hash-prefix|label>  |  token list [<id>]
 *
 * Who acts (`by`): an enabled human owner, named with --as; the first
 * participant of an empty table is the one exception, an owner adding
 * itself. The constraints of the tables are held here too, with plain
 * errors: an owner is a person, a person has an address and an agent none,
 * an id is lower-case. The last enabled owner is never demoted or disabled.
 *
 * Every change writes its participant_events row; the row goes first and
 * the change after, each guarded by what was checked, so a statement that
 * finds the state moved changes nothing. A token is printed once, at issue,
 * and stored as its SHA-256; a stored hash is shown by its first 12 digits.
 */

export class CliError extends Error {}

export const TYPES = Object.freeze(['human', 'agent']);
export const LEVELS = Object.freeze(['owner', 'member', 'viewer']);
export const ID = /^[a-z][a-z0-9_-]{0,39}$/;
const EMAIL = /^[^\s@]+@[^\s@]+$/;
const HASH = /^[0-9a-f]{64}$/;
/** How many hex digits of a stored hash are ever shown, and the fewest a revoke takes. */
export const SHOWN = 12;
export const PREFIX_MIN = 8;
export const TOKEN_LENGTH = 40;
const TOKEN_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** A SQL string literal. */
export const lit = (v) => (v === null || v === undefined ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`);

/** The reads a plan needs, in this order: participants, then tokens. */
export const readState = () => [
  'SELECT id, type, level, name, caption, email, created_at, disabled_at FROM participants ORDER BY id',
  'SELECT hash, participant, label, created_at, expires_at, revoked_at FROM agent_tokens ORDER BY created_at, hash',
];

/** A token of TOKEN_LENGTH characters from `bytes` (at least as many random bytes), no bias: bytes past 247 are skipped. */
export function tokenOf(bytes) {
  let out = '';
  for (const b of bytes) {
    if (b >= 248) continue;
    out += TOKEN_ALPHABET[b % TOKEN_ALPHABET.length];
    if (out.length === TOKEN_LENGTH) return out;
  }
  throw new CliError('not enough random bytes for a token');
}

const fail = (text) => { throw new CliError(text); };
const shown = (hash) => `${hash.slice(0, SHOWN)}…`;

function text(value, field, max, { required = false } = {}) {
  if (value === undefined || value === null || value === true) return required ? fail(`--${field} is required.`) : null;
  const v = String(value).trim();
  if (required && !v) fail(`--${field} is required.`);
  if (v.length > max) fail(`--${field} is at most ${max} characters; it has ${v.length}.`);
  return v || null;
}

function checkId(id) {
  if (typeof id !== 'string' || !ID.test(id)) fail(`the id is lower-case: a letter, then letters, digits, - or _, 40 at most (${id ?? 'none'}).`);
  return id;
}

const find = (state, id) => state.participants.find((p) => p.id === id) ?? null;
const enabledOwners = (state) => state.participants.filter((p) => p.level === 'owner' && !p.disabled_at);

/** Who acts: an enabled human owner; on an empty table, the first participant itself, which must be one. */
export function actorOf(state, by, command) {
  if (!state.participants.length) {
    if (command.verb !== 'add') fail('there are no participants yet: add the first owner, a person, with participant add.');
    if (command.level !== 'owner' || command.type !== 'human') fail('the first participant is an owner and a person: --type human --level owner.');
    if (by && by !== command.id) fail(`the first participant adds itself: --as ${command.id}, or no --as.`);
    return command.id;
  }
  if (!by) fail('--as <owner id> is required: an owner manages the participants.');
  const who = find(state, by);
  if (!who || who.disabled_at || who.level !== 'owner' || who.type !== 'human') fail(`${by} is no enabled owner: only an owner manages the participants.`);
  return by;
}

const event = (at, actor, kind, participant, from = null, to = null) =>
  `INSERT INTO participant_events (at, actor, kind, participant, from_value, to_value) VALUES (${lit(at)}, ${lit(actor)}, ${lit(kind)}, ${lit(participant)}, ${lit(from)}, ${lit(to)})`;

/** An event row written only while the participant still holds `guard`, then the change under the same guard. */
const guarded = (at, actor, kind, id, from, to, guard, change) => [
  `INSERT INTO participant_events (at, actor, kind, participant, from_value, to_value) SELECT ${lit(at)}, ${lit(actor)}, ${lit(kind)}, id, ${lit(from)}, ${lit(to)} FROM participants WHERE id = ${lit(id)} AND ${guard}`,
  `UPDATE participants SET ${change} WHERE id = ${lit(id)} AND ${guard}`,
];

function add(c, state, { now, by }) {
  const id = checkId(c.id);
  if (!TYPES.includes(c.type)) fail(`--type is ${TYPES.join(' or ')}.`);
  if (!LEVELS.includes(c.level)) fail(`--level is ${LEVELS.join(', ')}.`);
  if (c.level === 'owner' && c.type !== 'human') fail('an owner is a person: --type human.');
  const name = text(c.name, 'name', 80, { required: true });
  const caption = text(c.caption, 'caption', 40);
  const email = text(c.email, 'email', 254);
  if (c.type === 'human' && !email) fail('a person has an address: --email.');
  if (c.type === 'agent' && email) fail('an agent has no address: leave out --email.');
  if (email && !EMAIL.test(email)) fail(`--email is an address (${email}).`);
  if (find(state, id)) fail(`${id} is already a participant; nobody is deleted, so an id is never reused.`);
  if (email && state.participants.some((p) => p.email && p.email.toLowerCase() === email.toLowerCase())) fail(`${email} is another participant's address.`);
  const actor = actorOf(state, by, c);
  return {
    sql: [
      `INSERT INTO participants (id, type, level, name, caption, email, created_by, created_at) VALUES (${[id, c.type, c.level, name, caption, email ? email.toLowerCase() : null, actor, now].map(lit).join(', ')})`,
      event(now, actor, 'add', id, null, c.level),
    ],
    print: [`added ${id}: ${c.type}, ${c.level}, ${name}${caption ? `, "${caption}"` : ''}`],
  };
}

function existing(state, id) {
  const p = find(state, checkId(id));
  return p ?? fail(`${id} is no participant.`);
}

/** Whether a change leaves no enabled owner. */
const lastOwner = (state, p) => p.level === 'owner' && !p.disabled_at && enabledOwners(state).length === 1;

/**
 * The guard a demotion or a disable of an enabled owner adds: another enabled
 * owner still stands when the statement runs, so two owners acting on each
 * other from the same read cannot leave none.
 */
const ownerStands = (p) => (p.level === 'owner' && !p.disabled_at
  ? ` AND (SELECT count(*) FROM participants WHERE level = 'owner' AND disabled_at IS NULL AND id <> ${lit(p.id)}) > 0`
  : '');

function level(c, state, { now, by }) {
  const p = existing(state, c.id);
  const to = c.value;
  if (!LEVELS.includes(to)) fail(`the level is ${LEVELS.join(', ')}.`);
  if (to === 'owner' && p.type !== 'human') fail('an owner is a person.');
  if (p.level === to) fail(`${p.id} is already ${to}.`);
  if (lastOwner(state, p)) fail(`${p.id} is the last enabled owner: make another owner first.`);
  const actor = actorOf(state, by, c);
  return { sql: guarded(now, actor, 'level', p.id, p.level, to, `level = ${lit(p.level)}${ownerStands(p)}`, `level = ${lit(to)}`), print: [`${p.id}: ${p.level} -> ${to}`] };
}

function caption(c, state, { now, by }) {
  const p = existing(state, c.id);
  const to = text(c.value, 'caption', 40);
  if ((p.caption ?? null) === to) fail(`${p.id}'s caption is already ${to === null ? 'empty' : `"${to}"`}.`);
  const actor = actorOf(state, by, c);
  const guard = p.caption === null || p.caption === undefined ? 'caption IS NULL' : `caption = ${lit(p.caption)}`;
  return { sql: guarded(now, actor, 'caption', p.id, p.caption ?? null, to, guard, `caption = ${lit(to)}`), print: [`${p.id}: caption ${to === null ? 'cleared' : `"${to}"`}`] };
}

function disable(c, state, { now, by }) {
  const p = existing(state, c.id);
  if (p.disabled_at) fail(`${p.id} is already disabled.`);
  if (lastOwner(state, p)) fail(`${p.id} is the last enabled owner: make another owner first.`);
  const actor = actorOf(state, by, c);
  const ended = `participant = ${lit(p.id)} AND EXISTS (SELECT 1 FROM participants WHERE id = ${lit(p.id)} AND disabled_at IS NOT NULL)`;
  return { sql: [
    ...guarded(now, actor, 'disable', p.id, null, now, `disabled_at IS NULL${ownerStands(p)}`, `disabled_at = ${lit(now)}`),
    // A person's sign-ins end for good: an enable brings none of them back.
    ...(p.type === 'human' ? [`UPDATE sessions SET revoked_at = ${lit(now)} WHERE revoked_at IS NULL AND ${ended}`, `UPDATE auth_tokens SET used_at = ${lit(now)} WHERE used_at IS NULL AND ${ended}`, `UPDATE agent_tokens SET revoked_at = ${lit(now)} WHERE revoked_at IS NULL AND ${ended}`] : []),
  ], print: [p.type === 'human' ? `${p.id}: disabled and signed out, their agents' tokens ended; MCP clients they let in stop now, and work again on enable unless disconnected there` : `${p.id}: disabled; its tokens let nobody in from the next request, and let it in again on enable unless revoked`] };
}

function enable(c, state, { now, by }) {
  const p = existing(state, c.id);
  if (!p.disabled_at) fail(`${p.id} is not disabled.`);
  const actor = actorOf(state, by, c);
  return { sql: guarded(now, actor, 'enable', p.id, p.disabled_at, null, 'disabled_at IS NOT NULL', 'disabled_at = NULL'), print: [`${p.id}: enabled`] };
}

function list(_c, state) {
  const tokens = (id) => state.tokens.filter((t) => t.participant === id && !t.revoked_at).length;
  const rows = state.participants.map((p) => [p.id, p.type, p.level, p.disabled_at ? 'disabled' : 'enabled', p.name, p.caption ?? '', p.email ?? `${tokens(p.id)} token(s)`]);
  return { sql: [], print: rows.length ? table(['id', 'type', 'level', 'state', 'name', 'caption', 'email or tokens'], rows) : ['no participants'] };
}

function tokenList(c, state) {
  const of = c.id ? state.tokens.filter((t) => t.participant === c.id) : state.tokens;
  const rows = of.map((t) => [shown(t.hash), t.participant, t.label ?? '', t.created_at, t.revoked_at ? `revoked ${t.revoked_at}` : t.expires_at ? `until ${t.expires_at}` : 'live']);
  return { sql: [], print: rows.length ? table(['hash', 'participant', 'label', 'issued', 'state'], rows) : ['no tokens'] };
}

function issue(c, state, { now, by, token, hash }) {
  const p = existing(state, c.id);
  if (p.type !== 'agent') fail(`${p.id} is a person: a person signs in through Access and OAuth, an agent takes a token.`);
  if (p.disabled_at) fail(`${p.id} is disabled: enable it first.`);
  const label = text(c.label, 'label', 80);
  if (label && state.tokens.some((t) => t.label === label && !t.revoked_at)) fail(`a live token is labelled "${label}" already.`);
  if (typeof token !== 'string' || token.length !== TOKEN_LENGTH || !HASH.test(hash ?? '')) fail('the token and its SHA-256 are made by the caller.');
  const actor = actorOf(state, by, c);
  return {
    sql: [
      `INSERT INTO agent_tokens (hash, participant, label, created_by, created_at) VALUES (${[hash, p.id, label, actor, now].map(lit).join(', ')})`,
      event(now, actor, 'token_issue', p.id, null, label ?? shown(hash)),
    ],
    print: [`token for ${p.id}${label ? ` (${label})` : ''}, shown once, stored as ${shown(hash)}:`, token],
  };
}

function revoke(c, state, { now, by }) {
  const ref = String(c.id ?? '').trim();
  if (!ref) fail('token revoke takes a hash prefix or a label.');
  const live = state.tokens.filter((t) => !t.revoked_at);
  const byPrefix = /^[0-9a-f]+$/.test(ref) && ref.length >= PREFIX_MIN ? live.filter((t) => t.hash.startsWith(ref)) : [];
  const hits = byPrefix.length ? byPrefix : live.filter((t) => t.label === ref);
  if (!hits.length) fail(`no live token matches ${ref} (a label, or ${PREFIX_MIN} or more hex digits of its hash).`);
  if (hits.length > 1) fail(`${hits.length} live tokens match ${ref}: give more of the hash.`);
  const t = hits[0];
  const actor = actorOf(state, by, c);
  return {
    sql: [
      `INSERT INTO participant_events (at, actor, kind, participant, from_value, to_value) SELECT ${lit(now)}, ${lit(actor)}, 'token_revoke', participant, NULL, ${lit(t.label ?? shown(t.hash))} FROM agent_tokens WHERE hash = ${lit(t.hash)} AND revoked_at IS NULL`,
      `UPDATE agent_tokens SET revoked_at = ${lit(now)} WHERE hash = ${lit(t.hash)} AND revoked_at IS NULL`,
    ],
    print: [`revoked ${shown(t.hash)} of ${t.participant}${t.label ? ` (${t.label})` : ''}: it lets nobody in from the next request`],
  };
}

const PLANS = { add, level, caption, disable, enable, list, 'token-issue': issue, 'token-revoke': revoke, 'token-list': tokenList };

/** The plan of one command over the state read. */
export function plan(command, state, context = {}) {
  const run = PLANS[command?.verb];
  if (!run) fail(`unknown command ${command?.verb ?? ''}`.trim());
  return run(command, { participants: state?.participants ?? [], tokens: state?.tokens ?? [] }, context);
}

/** A stored value as one printable cell: control characters shown escaped, so a value cannot move the terminal or forge a line. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
const cell = (v) => String(v).replace(CONTROL, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** Rows as aligned text columns. */
export function table(head, rawRows) {
  const rows = rawRows.map((r) => r.map(cell));
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)));
  const line = (r) => r.map((v, i) => String(v).padEnd(widths[i])).join('  ').trimEnd();
  return [line(head), ...rows.map(line)];
}
