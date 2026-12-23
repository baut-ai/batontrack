/**
 * The account pages over HTTP, for a tracker that keeps its own sign-in
 * (createWorker's `accounts`):
 *
 *   GET, POST <base>/login             sign in; ?next= is a path of the tracker
 *   POST      <base>/logout
 *   GET, POST <base>/forgot            ask for a reset link (only with mail)
 *   GET, POST <base>/reset/<secret>    set a password from a mailed link
 *   GET       <base>/account           the person, their password, their sessions
 *   POST      <base>/account/password, <base>/account/sessions, <base>/account/clients
 *   POST      <base>/account/tokens, <base>/account/tokens/revoke  (only with `tokens`)
 *
 * the second factor (factor-routes.js), and the team page and invitations (team-routes.js).
 *
 * Every post must come from this origin; one of a person signed in carries
 * the form token too (csrf.js). No page may be cached, framed or run a
 * script.
 *
 * accountRoutes(paths, { mail, leaked, requireFactor, tokens, mcp }) answers handle(request, env, ctx,
 * { server, identity, who, now }), a Response or null for a path that is not one of
 * these. who() answers the person signed in ({ id, credential, session, factor }) or
 * null; mail(env), when given, a function that sends a message of mail.js.
 * requireFactor is true for everyone, or a list of levels: a person of one
 * who signed in here without a second factor gets the page to set it up and
 * nothing else. Access is left to its own rules. tokens lists the levels
 * whose people may make tokens for their agents; mcp is the path those open.
 * A mailed link is under the deployment's PUBLIC_ORIGIN, never the address
 * the request names.
 */
import { renderAccount, renderDeadLink, renderForgot, renderLogin, renderSetPassword } from '../ui/account.js';
import { formatTime } from '../ui/host.js';
import { LIMITS, checkPassword, setPassword, signIn } from './accounts.js';
import { endClients, listClients } from './clients.js';
import { formToken, formTokenValid, sameOrigin } from './csrf.js';
import { factorRoutes } from './factor-routes.js';
import { bad, field, formOf, goTo, page, text } from './http.js';
import { LINK_MINUTES, askReset, readLink, spendLink } from './links.js';
import { PASSWORD_MIN, leakCount, passwordProblem } from './passwords.js';
import { clearedCookie, endSession, endSessions, sessionCookie, sessionToken } from './sessions.js';
import { teamRoutes } from './team-routes.js';
import { TOKENS_MAX, TOKEN_DAYS, issueToken, listTokens, revokeToken } from './tokens.js';

const PROBLEMS = {
  short: `Use at least ${PASSWORD_MIN} characters.`,
  long: 'That is longer than a password may be: 200 characters.',
  kinds: 'Use at least one capital letter, one small letter and one digit.',
  personal: 'Your own name or address is the first thing a stranger would try. Pick something else.',
  breached: 'That password is in a public list of leaked ones. Pick something else.',
  again: 'The two passwords are not the same.',
};
const NOTICES = {
  saved: { ok: true, text: 'Your password is saved. Sign in with it.' },
  changed: { ok: true, text: 'Your password is changed, and every other session, connected client and agent token has ended.' },
  ended: { ok: true, text: 'Every other session has ended.' },
  clients: { ok: true, text: 'Every client is disconnected. One that was at work may take a minute to stop.' },
  revoked: { ok: true, text: 'The token is revoked: it lets nobody in from now on.' },
  out: { ok: true, text: 'You are signed out.' },
  joined: { ok: true, text: 'You are in. Sign in with your address and the password you just set.' },
};
const TOO_MANY = bad(`Too many attempts. Wait ${LIMITS.minutes} minutes and try again.`);

/** Where to go after a sign-in: a path of this tracker, or its first page. */
export function nextPath(value, origin, base) {
  const home = base || '/';
  if (typeof value !== 'string' || !value.startsWith('/') || /[\\\u0000-\u001f]/.test(value)) return home;
  let url;
  try {
    url = new URL(value, origin);
  } catch {
    return home;
  }
  // `/.//host` is read as the path `//host`, which a browser takes for another site.
  const inside = url.origin === origin && !url.pathname.startsWith('//') && (url.pathname === base || url.pathname.startsWith(`${base}/`));
  return inside ? url.pathname + url.search : home;
}

/** A browser's User-Agent in two words, "Chrome on Windows": enough to tell one's own sessions apart. */
export function browserOf(agent) {
  const find = (list) => list.find(([, pattern]) => pattern.test(agent ?? ''))?.[0];
  const browser = find([['Edge', /Edg/], ['Opera', /OPR\//], ['Firefox', /Firefox|FxiOS/], ['Chrome', /Chrome|CriOS/], ['Safari', /Safari/]]);
  const system = find([['iPhone', /iPhone/], ['iPad', /iPad/], ['Android', /Android/], ['Windows', /Windows/], ['macOS', /Mac OS X/], ['Linux', /Linux/]]);
  return [browser ?? 'A browser', system].filter(Boolean).join(' on ');
}

/**
 * The network a request came from, as the limits count it: an IPv4 address, or
 * the first 64 bits of an IPv6 one, since a single customer holds all the
 * addresses under them.
 */
export function networkOf(address) {
  if (!address?.includes(':')) return address || null;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return mapped[1];
  const [head, tail] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const all = tail === undefined ? left : [...left, ...new Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${all.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':')}::/64`;
}

const sourceOf = (request) => networkOf(request.headers.get('CF-Connecting-IP'));

export function accountRoutes({ base }, { mail, leaked = leakCount(), requireFactor = false, tokens = [], mcp } = {}) {
  const at = { login: `${base}/login`, logout: `${base}/logout`, forgot: `${base}/forgot`, reset: `${base}/reset/`, account: `${base}/account` };
  const mailer = (env) => (typeof mail === 'function' ? mail(env) : null);
  const requires = (level) => (Array.isArray(requireFactor) ? requireFactor.includes(level) : Boolean(requireFactor));
  const nextOf = (value, url) => nextPath(value, url.origin, base);
  const forgotOf = (env) => (mailer(env) ? at.forgot : null);

  /** Sends after the answer; a mail that fails is logged, not told. `make` answers the message, or null for none. */
  async function sendLater({ env, ctx, server }, make) {
    const send = mailer(env);
    if (!send) return;
    const work = (async () => {
      const message = await make();
      if (message) await send({ server, ...message });
    })().catch((err) => console.error(`a mail was not sent: ${err?.code ?? ''} ${err?.message ?? err}`));
    if (typeof ctx?.waitUntil === 'function') ctx.waitUntil(work);
    else await work;
  }
  const changedMail = (env, person) => async () => ({ kind: 'password_changed', to: person.email, name: person.name, url: `${env.PUBLIC_ORIGIN}${at.forgot}` });

  /** Tells a person of a change to their second factor. */
  const noticeMail = (call, participant, kind) => sendLater(call, async () => {
    const person = await call.env.DB.prepare('SELECT name, email FROM participants WHERE id = ?').bind(participant).first();
    return person && { kind, to: person.email, name: person.name, url: `${call.env.PUBLIC_ORIGIN}${at.account}` };
  });

  /** Why the form's new password is refused, as a notice, or null. */
  async function refused(form, person) {
    if (field(form, 'password') !== field(form, 'again')) return bad(PROBLEMS.again);
    const problem = await passwordProblem(field(form, 'password'), { email: person.email, name: person.name, leaked });
    return problem ? bad(PROBLEMS[problem]) : null;
  }

  async function login({ request, env, url, server, who, now }) {
    const show = (status, over) => page(renderLogin({ server, action: at.login, next: nextPath(url.searchParams.get('next'), url.origin, base), forgot: forgotOf(env), ...over }), status);
    if (request.method === 'GET') {
      if (await who()) return goTo(nextPath(url.searchParams.get('next'), url.origin, base));
      return show(200, { notice: NOTICES[url.searchParams.get('notice')] ?? null });
    }
    const form = await formOf(request);
    const next = nextPath(field(form, 'next'), url.origin, base);
    const email = field(form, 'email').slice(0, 254);
    const got = await signIn(env.DB, { email, password: field(form, 'password'), source: sourceOf(request), userAgent: request.headers.get('User-Agent'), now });
    if (got.refused === 'limited') return show(429, { next, email, notice: TOO_MANY });
    if (got.refused) return show(401, { next, email, notice: bad('That address and password do not match.') });
    await endSession(env.DB, sessionToken(request), now);
    return goTo(got.pending ? `${at.login}/code?next=${encodeURIComponent(next)}` : next, sessionCookie(got.token, { pending: got.pending }));
  }

  async function forgot(call) {
    const { request, env, server, now } = call;
    if (!mailer(env)) return text(404, 'not found');
    const props = { server, action: at.forgot, login: at.login, minutes: LINK_MINUTES.reset_password };
    if (request.method === 'GET') return page(renderForgot(props));
    const email = field(await formOf(request), 'email').slice(0, 254);
    // After the answer: how long it takes would say whether the address is known.
    await sendLater(call, async () => {
      const asked = await askReset(env.DB, { email, source: sourceOf(request), now });
      return asked && { kind: 'reset_password', to: asked.participant.email, name: asked.participant.name, url: `${env.PUBLIC_ORIGIN}${at.reset}${asked.token}`, minutes: LINK_MINUTES.reset_password };
    });
    return page(renderForgot({ ...props, sent: true }));
  }

  async function reset(call) {
    const { request, env, url, server, now } = call;
    const link = await readLink(env.DB, url.pathname.slice(at.reset.length), now);
    const dead = () => page(renderDeadLink({ server, forgot: forgotOf(env), login: at.login }), 410);
    if (!link) return dead();
    const show = (status, notice = null) => page(renderSetPassword({ server, action: url.pathname, email: link.participant.email, first: link.purpose === 'set_password', min: PASSWORD_MIN, notice }), status);
    if (request.method === 'GET') return show(200);
    const form = await formOf(request);
    const notice = await refused(form, link.participant);
    if (notice) return show(422, notice);
    if (!(await spendLink(env.DB, link, { password: field(form, 'password'), now }))) return dead();
    await endClients(env, link.participant.id);
    if (link.purpose === 'reset_password') await sendLater(call, changedMail(env, link.participant));
    return goTo(`${at.login}?notice=saved`, clearedCookie());
  }

  /** The clients by the names they gave themselves. */
  const clientNames = (env, clients) => Promise.all(clients.map(async (c) => ({
    name: (await env.OAUTH_PROVIDER.lookupClient(c.client).catch(() => null))?.clientName || c.client,
    since: formatTime(new Date(c.since * 1000).toISOString()),
  })));

  /** The account page of the person signed in. */
  async function account({ env, server, me, now }, { status = 200, notice = null, issued = null } = {}) {
    const [{ results: [person] }, { results: rows }] = await env.DB.batch([
      env.DB.prepare('SELECT p.name, p.email, p.level, w.set_at, m.confirmed_at FROM participants p LEFT JOIN passwords w ON w.participant = p.id LEFT JOIN mfa_totp m ON m.participant = p.id WHERE p.id = ?').bind(me.id),
      env.DB.prepare('SELECT hash, user_agent, created_at, seen_at FROM sessions WHERE participant = ? AND pending = 0 AND revoked_at IS NULL AND expires_at > ? ORDER BY seen_at DESC, created_at DESC').bind(me.id, now),
    ]);
    const mine = tokens.includes(person.level) ? (await listTokens(env.DB, me.id, now)).map((t) => ({ ...t, created: formatTime(t.created_at), until: formatTime(t.expires_at) })) : null;
    const clients = await clientNames(env, await listClients(env, me.id));
    const sessions = rows.map((s) => ({ agent: browserOf(s.user_agent), created: formatTime(s.created_at), seen: formatTime(s.seen_at), current: s.hash === me.session }));
    return page(renderAccount({ server, base, person, token: await formToken(me.credential), hasPassword: Boolean(person.set_at), factor: Boolean(person.confirmed_at), sessions, clients, tokens: mine && { list: mine, max: TOKENS_MAX, days: TOKEN_DAYS, url: `${env.PUBLIC_ORIGIN}${mcp}`, issued }, min: PASSWORD_MIN, notice }), status);
  }

  async function changePassword(call) {
    const { env, me, form, now } = call;
    const person = await env.DB.prepare('SELECT p.name, p.email, w.set_at FROM participants p LEFT JOIN passwords w ON w.participant = p.id WHERE p.id = ?').bind(me.id).first();
    if (person.set_at) {
      const checked = await checkPassword(env.DB, { participant: me.id, password: field(form, 'current'), now });
      if (checked === 'limited') return account(call, { status: 429, notice: TOO_MANY });
      if (checked === 'wrong') return account(call, { status: 422, notice: bad('The current password is not that one.') });
    }
    const notice = await refused(form, person);
    if (notice) return account(call, { status: 422, notice });
    await setPassword(env.DB, { participant: me.id, password: field(form, 'password'), kind: person.set_at ? 'password_changed' : 'password_set', keep: me.session, now });
    await endClients(env, me.id);
    await sendLater(call, changedMail(env, person));
    return goTo(`${at.account}?notice=changed`);
  }

  async function makeToken(call) {
    const { env, me, form, now } = call;
    const checked = await checkPassword(env.DB, { participant: me.id, password: field(form, 'current'), now });
    if (checked === 'limited') return account(call, { status: 429, notice: TOO_MANY });
    if (checked === 'wrong') return account(call, { status: 422, notice: bad('The current password is not that one.') });
    const made = await issueToken(env.DB, { participant: me.id, label: field(form, 'label'), days: Number(field(form, 'days')), now });
    if (made.problem) return account(call, { status: 422, notice: bad(made.problem) });
    await noticeMail(call, me.id, 'token_issued');
    return account(call, { issued: { token: made.token, until: formatTime(made.until) } });
  }

  async function dropToken({ env, me, form, now }) {
    await revokeToken(env.DB, { participant: me.id, id: field(form, 'id'), now });
    return goTo(`${at.account}?notice=revoked`);
  }

  /** A handler for the people `tokens` lets have one. */
  const holder = (handler) => async (call) => (tokens.includes((await call.identity.actor(call.me.id))?.level) ? handler(call) : text(403, 'Your level makes no tokens here.'));

  async function logout({ request, env, now }) {
    await endSession(env.DB, sessionToken(request), now);
    return goTo(`${at.login}?notice=out`, clearedCookie());
  }

  async function disconnect({ env, me }) {
    await endClients(env, me.id);
    return goTo(`${at.account}?notice=clients`);
  }

  async function endOthers({ env, me, now }) {
    await env.DB.batch([endSessions(env.DB, me.id, now, me.session)]);
    return goTo(`${at.account}?notice=ended`);
  }

  const teamOf = teamRoutes({ base, mailer, refused, noticeMail });
  const factorOf = factorRoutes({ base, requires, nextOf, noticeMail });

  // path -> { GET, POST, person: it needs someone signed in, owner: and an owner, owing: open to one who owes a second factor }
  const routeOf = (path) => {
    if (path === at.login) return { GET: login, POST: login };
    if (path === at.forgot) return { GET: forgot, POST: forgot };
    if (path.startsWith(at.reset)) return { GET: reset, POST: reset };
    if (path === at.logout) return { POST: logout, person: true, owing: true };
    if (path === at.account) return { GET: (c) => account(c, { notice: NOTICES[c.url.searchParams.get('notice')] ?? null }), person: true };
    if (path === `${at.account}/password`) return { POST: changePassword, person: true };
    if (path === `${at.account}/sessions`) return { POST: endOthers, person: true };
    if (path === `${at.account}/clients`) return { POST: disconnect, person: true };
    if (tokens.length && path === `${at.account}/tokens`) return { POST: holder(makeToken), person: true };
    if (tokens.length && path === `${at.account}/tokens/revoke`) return { POST: holder(dropToken), person: true };
    return factorOf(path) ?? teamOf(path);
  };

  return async function handle(request, env, ctx, { server, identity, who, now }) {
    const url = new URL(request.url);
    const route = routeOf(url.pathname);
    /** The person signed in here owes the second factor their level asks for. */
    const owes = async (me) => Boolean(requireFactor && me?.session && !me.factor && requires((await identity.actor(me.id))?.level));
    if (!route) return (await owes(await who())) ? goTo(`${at.account}/factor`) : null;
    const handler = route[request.method];
    if (!handler) return text(405, 'method not allowed');
    if (request.method === 'POST' && !sameOrigin(request)) return text(403, 'The form came from another site.');
    const call = { request, env, ctx, url, server, identity, who, now, formOf };
    if (!route.person) return handler(call);
    call.me = await who();
    if (!call.me) return goTo(at.login);
    // Someone Access signs in whom an instance's own identity knows may have no row, and an account hangs on one.
    if (!call.me.session && !(await env.DB.prepare('SELECT id FROM participants WHERE id = ?').bind(call.me.id).first())) {
      return text(403, 'You have no account here yet: there is no participant with your id. An owner adds one.');
    }
    if (!route.owing && (await owes(call.me))) return goTo(`${at.account}/factor`);
    if (route.owner && (await identity.actor(call.me.id))?.level !== 'owner') return text(403, 'Only an owner manages the team.');
    if (request.method === 'POST') {
      call.form = await formOf(request);
      if (!(await formTokenValid(call.me.credential, field(call.form, 'token')))) return text(403, 'The form does not match this sign-in. Open the page again.');
    }
    return handler(call);
  };
}
