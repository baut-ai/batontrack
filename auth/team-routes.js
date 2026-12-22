/**
 * The team page and the invitations over HTTP, for an owner:
 *
 *   GET       <base>/team              everyone, and the invitations that stand
 *   POST      <base>/team/invite       a link, mailed when it names an address
 *   POST      <base>/team/revoke       ends an invitation
 *   POST      <base>/team/add          a person by hand, with a link to set their password
 *   POST      <base>/team/person       do = level | disable | enable | link | factor (resets it)
 *   GET, POST <base>/invite/<secret>   for whoever holds the link
 *
 * A link is shown once, on the answer to the form that made it, and only
 * when no mail carried it.
 *
 * teamRoutes(...) answers routeOf(path), an entry of account-routes.js's
 * table or null.
 */
import { CliError } from '../bin/participants.js';
import { renderInvite, renderTeam } from '../ui/team.js';
import { renderDeadLink } from '../ui/account.js';
import { formatTime } from '../ui/host.js';
import { bad, field, good, goTo, page } from './http.js';
import { endClients } from './clients.js';
import { formToken } from './csrf.js';
import { dropFactor } from './factor.js';
import { LINK_MINUTES } from './links.js';
import { PASSWORD_MIN } from './passwords.js';
import { INVITE, acceptInvite, addPerson, changePerson, createInvite, listInvites, listPeople, passwordLink, readInvite, revokeInvite } from './team.js';
import { minutesFrom } from './sessions.js';

const DONE = { invited: good('The invitation is on its way.'), revoked: good('The invitation is ended.'), saved: good('Saved.'), mailed: good('The link is on its way.') };

export function teamRoutes({ base, mailer, refused, noticeMail }) {
  const at = { team: `${base}/team`, invite: `${base}/invite/`, reset: `${base}/reset/`, login: `${base}/login` };
  const show = (minutes, now) => formatTime(minutesFrom(now, minutes));

  /** Sends a link now, so the owner is told; false when no mail carried it. */
  async function mailed({ env, server }, message) {
    const send = mailer(env);
    if (!send) return false;
    try {
      await send({ server, ...message });
      return true;
    } catch (err) {
      console.error(`a mail was not sent: ${err?.code ?? ''} ${err?.message ?? err}`);
      return false;
    }
  }

  async function team({ env, server, me, now }, { status = 200, notice = null, link = null, values = {} } = {}) {
    const [people, invites, token] = await Promise.all([listPeople(env.DB), listInvites(env.DB, now), formToken(me.credential)]);
    return page(renderTeam({
      server, base, me: me.id, token, notice, link, values, mails: Boolean(mailer(env)), defaults: INVITE,
      people: people.map((p) => ({ ...p, seen: formatTime(p.seen_at) })),
      invites: invites.map((i) => ({ ...i, until: formatTime(i.expires_at) })),
    }), status);
  }

  /** The secret of a new link on the page: mail did not carry it, so the owner does. */
  const handOver = (call, { url, until, whose, unsent = Boolean(mailer(call.env)) }) => team(call, { link: { url, until, whose, unsent } });

  async function invite(call) {
    const { env, form, me, now } = call;
    const number = (name, fallback) => (field(form, name).trim() ? Number(field(form, name)) : fallback);
    const values = { level: field(form, 'level'), email: field(form, 'email').trim(), uses: number('uses', INVITE.uses), days: number('days', INVITE.days) };
    const made = await createInvite(env.DB, { by: me.id, ...values, email: values.email || null, now });
    if (made.problem) return team(call, { status: 422, notice: bad(made.problem), values });
    const url = `${env.PUBLIC_ORIGIN}${at.invite}${made.token}`;
    const minutes = values.days * 24 * 60;
    if (values.email && await mailed(call, { kind: 'invited', to: values.email, name: '', url, minutes })) return goTo(`${at.team}?notice=invited`);
    return handOver(call, values.email ? { url, until: show(minutes, now), whose: values.email }
      : { url, until: show(minutes, now), whose: values.uses > 1 ? `up to ${values.uses} people` : 'one person', unsent: false });
  }

  async function add(call) {
    const { env, form, me, identity, now } = call;
    const values = { name: field(form, 'name'), person: field(form, 'email').trim(), as: field(form, 'level') };
    const made = await addPerson(env.DB, { by: me.id, name: values.name, email: values.person, level: values.as, identity, now });
    if (made.problem) return team(call, { status: 422, notice: bad(made.problem), values });
    return passLink(call, { ...made, purpose: 'set_password' });
  }

  async function passLink(call, { name, email, purpose, token }) {
    const url = `${call.env.PUBLIC_ORIGIN}${at.reset}${token}`;
    const minutes = LINK_MINUTES[purpose];
    if (await mailed(call, { kind: purpose, to: email, name, url, minutes })) return goTo(`${at.team}?notice=mailed`);
    return handOver(call, { url, until: show(minutes, call.now), whose: name });
  }

  async function person(call) {
    const { env, form, me, now } = call;
    const [id, verb] = [field(form, 'id'), field(form, 'do')];
    if (verb === 'link') {
      const made = await passwordLink(env.DB, { participant: id, by: me.id, now });
      return made ? passLink(call, made) : team(call, { status: 422, notice: bad('Nobody enabled has that id.') });
    }
    if (verb === 'factor') {
      // One's own goes off on the account page, for the password and a code.
      if (id === me.id) return team(call, { status: 422, notice: bad('Your own second factor is on your account page.') });
      if (!(await dropFactor(env.DB, { participant: id, by: me.id, now }))) return team(call, { status: 422, notice: bad('They have no second factor.') });
      await endClients(env, id);
      await noticeMail(call, id, 'factor_reset');
      return goTo(`${at.team}?notice=saved`);
    }
    if (!['level', 'disable', 'enable'].includes(verb)) return team(call, { status: 422, notice: bad('Pick what to change.') });
    try {
      await changePerson(env.DB, { verb, id, value: field(form, 'level'), by: me.id, now });
    } catch (err) {
      if (err instanceof CliError) return team(call, { status: 422, notice: bad(err.message) });
      throw err;
    }
    if (verb !== 'level') await endClients(env, id);
    return goTo(`${at.team}?notice=saved`);
  }

  async function revoke({ env, form, me, now }) {
    await revokeInvite(env.DB, { id: Number(field(form, 'id')) || 0, by: me.id, now });
    return goTo(`${at.team}?notice=revoked`);
  }

  async function take({ request, env, url, server, identity, formOf, now }) {
    const dead = () => page(renderDeadLink({ server, forgot: null, login: at.login }), 410);
    const standing = await readInvite(env.DB, url.pathname.slice(at.invite.length), now);
    if (!standing) return dead();
    const draw = (status, over = {}) => page(renderInvite({ server, action: url.pathname, invite: standing, login: at.login, min: PASSWORD_MIN, ...over }), status);
    if (request.method === 'GET') return draw(200);
    const form = await formOf(request);
    const values = { name: field(form, 'name').slice(0, 200), email: standing.email ?? field(form, 'email').trim().slice(0, 254) };
    const notice = await refused(form, values);
    if (notice) return draw(422, { notice, values });
    const got = await acceptInvite(env.DB, standing, { ...values, password: field(form, 'password'), identity, now });
    if (got.gone) return dead();
    if (got.problem) return draw(422, { notice: bad(got.problem), values });
    return goTo(`${at.login}?notice=joined`);
  }

  return (path) => {
    if (path.startsWith(at.invite)) return { GET: take, POST: take };
    const owner = { person: true, owner: true };
    if (path === at.team) return { GET: (c) => team(c, { notice: DONE[c.url.searchParams.get('notice')] ?? null }), ...owner };
    const post = { [`${at.team}/invite`]: invite, [`${at.team}/add`]: add, [`${at.team}/person`]: person, [`${at.team}/revoke`]: revoke }[path];
    return post ? { POST: post, ...owner } : null;
  };
}
