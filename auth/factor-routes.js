/**
 * The second factor over HTTP:
 *
 *   GET, POST <base>/login/code              the step after the password
 *   GET       <base>/account/factor          its state, or the set-up that waits
 *   POST      <base>/account/factor/start    a new secret, for the current password
 *   POST      <base>/account/factor/confirm  the first code turns it on
 *   POST      <base>/account/factor/codes    new recovery codes, for a code
 *   POST      <base>/account/factor/off      for the password and a code
 *
 * Without ACCOUNTS_KEY nobody can set one up, and a person who has one signs
 * in with a recovery code.
 */
import { renderCode, renderFactor, renderRecoveryCodes } from '../ui/factor.js';
import { checkPassword } from './accounts.js';
import { formToken } from './csrf.js';
import { FACTOR_LIMITS, base32, confirmFactor, dropFactor, factorKey, factorOf, finishSignIn, otpauth, pendingSecret, renewCodes, startFactor, takeCode } from './factor.js';
import { bad, field, formOf, goTo, good, page } from './http.js';
import { readSession, sessionCookie, sessionToken } from './sessions.js';

const TOO_MANY = bad(`Too many attempts. Wait ${FACTOR_LIMITS.minutes} minutes and try again.`);
const WRONG = bad('That code is not right, or was used already. Wait for the next one.');

export function factorRoutes({ base, requires, nextOf, noticeMail }) {
  const at = { login: `${base}/login`, code: `${base}/login/code`, factor: `${base}/account/factor` };

  async function code({ request, env, url, server, now }) {
    const session = await readSession(env.DB, sessionToken(request), now);
    if (!session?.pending) return goTo(at.login);
    const show = (status, next, notice = null) => page(renderCode({ server, action: at.code, next, login: at.login, notice }), status);
    if (request.method === 'GET') return show(200, nextOf(url.searchParams.get('next'), url));
    const form = await formOf(request);
    const next = nextOf(field(form, 'next'), url);
    const participant = session.participant.id;
    const got = await takeCode(env.DB, { participant, code: field(form, 'code'), key: factorKey(env), now });
    if (got !== 'ok') return show(got === 'limited' ? 429 : 401, next, got === 'limited' ? TOO_MANY : WRONG);
    const token = await finishSignIn(env.DB, { participant, pendingHash: session.hash, userAgent: request.headers.get('User-Agent'), now });
    return token ? goTo(next, sessionCookie(token)) : goTo(at.login);
  }

  async function show({ env, server, me, now }, { status = 200, notice = null } = {}) {
    const key = factorKey(env);
    const [factor, person] = await Promise.all([
      factorOf(env.DB, me.id, now),
      env.DB.prepare('SELECT p.email, p.level, w.set_at FROM participants p LEFT JOIN passwords w ON w.participant = p.id WHERE p.id = ?').bind(me.id).first(),
    ]);
    const secret = factor.pending && key ? await pendingSecret(env.DB, { participant: me.id, key, now }) : null;
    return page(renderFactor({
      server, base, token: await formToken(me.credential), factor, required: requires(person.level), hasPassword: Boolean(person.set_at),
      setup: secret ? { secret: base32(secret), uri: otpauth({ secret, server, email: person.email }) } : null,
      notice: notice ?? (key ? null : bad('This tracker has no ACCOUNTS_KEY, so a second factor cannot be set up yet. Tell an owner.')),
    }), status);
  }

  /** The current password, or the page that says why not. */
  async function withPassword(call) {
    const got = await checkPassword(call.env.DB, { participant: call.me.id, password: field(call.form, 'current'), now: call.now });
    if (got === 'ok') return null;
    return got === 'limited' ? show(call, { status: 429, notice: TOO_MANY }) : show(call, { status: 422, notice: bad('The current password is not that one.') });
  }

  /** A code, spent, or the page that says why not. */
  async function withCode(call) {
    const got = await takeCode(call.env.DB, { participant: call.me.id, code: field(call.form, 'code'), key: factorKey(call.env), now: call.now });
    if (got === 'ok') return null;
    return got === 'limited' ? show(call, { status: 429, notice: TOO_MANY }) : show(call, { status: 422, notice: WRONG });
  }

  async function start(call) {
    const { env, me, now } = call;
    const key = factorKey(env);
    if (!key) return show(call, { status: 503 });
    const refused = await withPassword(call);
    if (refused) return refused;
    await startFactor(env.DB, { participant: me.id, key, now });
    return goTo(at.factor);
  }

  async function confirm(call) {
    const { env, server, me, form, now } = call;
    const key = factorKey(env);
    const on = key && await confirmFactor(env.DB, { participant: me.id, code: field(form, 'code'), key, keep: me.session, now });
    if (!on) return show(call, { status: 422, notice: bad('That code is not right. Check that the phone\'s clock is, and try the next one.') });
    await noticeMail(call, me.id, 'factor_on');
    return page(renderRecoveryCodes({ server, base, codes: on.codes }));
  }

  async function codes(call) {
    const { env, server, me, now } = call;
    return (await withCode(call)) ?? page(renderRecoveryCodes({ server, base, codes: await renewCodes(env.DB, { participant: me.id, now }) }));
  }

  async function off(call) {
    const { env, me, identity, now } = call;
    if (requires((await identity.actor(me.id))?.level)) return show(call, { status: 403, notice: bad('This tracker asks for a second factor: it stays on.') });
    const refused = (await withPassword(call)) ?? (await withCode(call));
    if (refused) return refused;
    await dropFactor(env.DB, { participant: me.id, keep: me.session, now });
    await noticeMail(call, me.id, 'factor_off');
    return goTo(`${at.factor}?notice=off`);
  }

  // `owing`: open to a person who still owes the tracker a second factor.
  return (path) => {
    if (path === at.code) return { GET: code, POST: code };
    if (path === at.factor) return { GET: (c) => show(c, { notice: c.url.searchParams.get('notice') === 'off' ? good('Two-factor sign-in is off.') : null }), person: true, owing: true };
    const post = { [`${at.factor}/start`]: start, [`${at.factor}/confirm`]: confirm, [`${at.factor}/codes`]: codes, [`${at.factor}/off`]: off }[path];
    return post ? { POST: post, person: true, owing: true } : null;
  };
}
