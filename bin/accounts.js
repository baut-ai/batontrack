/**
 * The accounts CLI's plans, for a tracker with its own sign-in: an
 * invitation, and the link that sets a person's password, which is how the
 * first owner gets one. Pure, as participants.js is: from the state and a
 * command, the SQL to send and what to print. The rules are the team page's
 * (auth/team.js).
 *
 *   invite create --level <level> [--email <address>] [--uses <n>] [--days <n>] --url <address of the tracker>
 *   invite list | invite revoke <id>
 *   password link <id> --url <address of the tracker>
 *
 * The caller makes the secret and its SHA-256; the link is printed once.
 */
import { addressOf } from '../auth/accounts.js';
import { LINK_MINUTES } from '../auth/links.js';
import { minutesFrom } from '../auth/sessions.js';
import { INVITE, inviteProblem } from '../auth/team.js';
import { isoOf } from '../domain/vocab.js';
import { CliError, actorOf, lit, table } from './participants.js';

const fail = (text) => { throw new CliError(text); };
const event = (at, kind, participant, actor, detail) =>
  `INSERT INTO auth_events (at, kind, participant, actor, detail) VALUES (${[at, kind, participant, actor, detail].map(lit).join(', ')})`;

/** The tracker's address a link is under: https, or http on this machine; no trailing slash. */
export function baseUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    fail('--url is the address of the tracker: https://<host><base>.');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) fail('--url is an https address: the link carries a secret.');
  return url.origin + url.pathname.replace(/\/+$/, '');
}

/** The read an invitation's plan needs beside readState's. */
export const readInvites = () => 'SELECT id, level, email, uses, max_uses, created_by, expires_at, revoked_at FROM invites ORDER BY id';

const number = (value, fallback) => (value === undefined ? fallback : Number(value));

function create(c, state, { now, by, secret, hash }) {
  const actor = actorOf(state, by, c);
  const base = baseUrl(c.url);
  const email = typeof c.email === 'string' ? addressOf(c.email) : null;
  const [uses, days] = [number(c.uses, INVITE.uses), number(c.days, INVITE.days)];
  const problem = inviteProblem({ level: c.level, email, uses, days });
  if (problem) fail(problem);
  if (email && state.participants.some((p) => p.email?.toLowerCase() === email)) fail(`${email} is another participant's address.`);
  const until = minutesFrom(now, days * 24 * 60);
  return {
    sql: [
      `INSERT INTO invites (hash, level, email, max_uses, created_by, created_at, expires_at) VALUES (${lit(hash)}, ${lit(c.level)}, ${lit(email)}, ${uses}, ${lit(actor)}, ${lit(now)}, ${lit(until)})`,
      event(now, 'invite_created', null, actor, c.level),
    ],
    print: [`invitation as ${c.level}${email ? ` for ${email}` : `, ${uses} use(s)`}, until ${until}, shown once:`, `${base}/invite/${secret}`],
  };
}

function revoke(c, state, { now, by }) {
  const actor = actorOf(state, by, c);
  const invite = state.invites.find((i) => String(i.id) === String(c.id));
  if (!invite) fail(`no invitation ${c.id ?? ''}: invite list shows them.`);
  if (invite.revoked_at) fail(`invitation ${invite.id} is already ended.`);
  return { sql: [`UPDATE invites SET revoked_at = ${lit(now)} WHERE id = ${Number(invite.id)} AND revoked_at IS NULL`, event(now, 'invite_revoked', null, actor, String(invite.id))], print: [`invitation ${invite.id} is ended`] };
}

function list(_c, state, { now }) {
  const stateOf = (i) => (i.revoked_at ? 'ended' : i.uses >= i.max_uses ? 'used' : i.expires_at <= now ? 'expired' : 'stands');
  const rows = state.invites.map((i) => [i.id, i.level, i.email ?? 'anyone', `${i.uses}/${i.max_uses}`, i.created_by, i.expires_at, stateOf(i)]);
  return { sql: [], print: rows.length ? table(['id', 'level', 'for', 'used', 'by', 'until', 'state'], rows) : ['no invitations'] };
}

function link(c, state, { now, by, secret, hash }) {
  const actor = actorOf(state, by, c);
  const base = baseUrl(c.url);
  const p = state.participants.find((x) => x.id === c.id) ?? fail(`${c.id ?? ''} is no participant.`);
  if (p.type !== 'human') fail(`${p.id} is an agent: it connects with a token.`);
  if (p.disabled_at) fail(`${p.id} is disabled: enable it first.`);
  const until = minutesFrom(now, LINK_MINUTES.set_password);
  return {
    sql: [
      `UPDATE auth_tokens SET used_at = ${lit(now)} WHERE participant = ${lit(p.id)} AND used_at IS NULL AND purpose IN ('set_password', 'reset_password')`,
      `INSERT INTO auth_tokens (hash, participant, purpose, email, created_at, expires_at) VALUES (${[hash, p.id, 'set_password', addressOf(p.email), now, until].map(lit).join(', ')})`,
      event(now, 'link_made', p.id, actor, null),
    ],
    print: [`a link for ${p.id} to set their password, once, until ${until}:`, `${base}/reset/${secret}`],
  };
}

const PLANS = { 'invite-create': create, 'invite-list': list, 'invite-revoke': revoke, 'password-link': link };

/** Whether a command is one of these. */
export const isAccountCommand = (verb) => Object.hasOwn(PLANS, verb);

/** The plan of one command. */
export const planAccounts = (command, state, context) => PLANS[command.verb](command, { ...state, invites: state.invites ?? [] }, { ...context, now: isoOf(Date.parse(context.now)) });
