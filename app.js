/**
 * The Worker's front door, without the runtime's own modules (worker.js
 * takes the OAuth provider from the instance), so the routing runs under
 * node --test.
 *
 * Every path sits under the instance's basePath: <basePath>/mcp,
 * <basePath>/api/*, <basePath>/oauth/*, and the provider's
 * /.well-known/oauth-* at the root. A bearer on <basePath>/mcp or under
 * <basePath>/api is asked of the identity first (X5 `bearer`); on MCP a
 * bearer it does not know goes to the OAuth provider, which answers 401 to
 * anything it did not issue. Which surface an actor may open is the
 * policy's (X7 `tools.server.opens`).
 */
import { isoOf } from './domain/vocab.js';
import { serverOf } from './policy.js';
import { handleApi } from './routes/api.js';
import { handleMcp } from './routes/mcp.js';
import { LoginError, accessAssertion, actorFromAccess } from './auth/access.js';
import { readSession, sessionCookie, sessionToken } from './auth/sessions.js';
import { handleAuthorize } from './routes/oauth.js';

/** The paths under `basePath` ('' or '/<segment>…', no trailing slash). */
export function pathsOf(basePath = '') {
  if (typeof basePath !== 'string' || !/^(\/[A-Za-z0-9._~-]+)*$/.test(basePath)) throw new TypeError('basePath is empty or /<segment>…, with no trailing slash.');
  return Object.freeze({
    mcp: `${basePath}/mcp`,
    api: `${basePath}/api`,
    authorize: `${basePath}/oauth/authorize`,
    token: `${basePath}/oauth/token`,
    register: `${basePath}/oauth/register`,
    login: `${basePath}/login`,
  });
}

export const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } });

/** The token of an `Authorization: Bearer` header, or ''. */
export function bearerOf(request) {
  const header = request.headers.get('Authorization') || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

/** The participant a request's bearer names through the identity, or null. */
async function bearerActor(request, identity) {
  const token = bearerOf(request);
  if (!token || typeof identity?.bearer !== 'function') return null;
  return (await identity.bearer(token)) ?? null;
}

/** The clock of the surfaces: ISO instants of the wall clock. */
export const wallClock = () => isoOf(Date.now());

/**
 * The fetch handler. route: { paths, policy, identity, deps, provider, health }:
 * the paths, the policy the tracker runs, the identity of this env, the
 * tracker and the clock, the OAuth provider (an object with fetch) and the
 * instance's own /health fields.
 */
export async function handleFetch(request, env, ctx, { paths, policy, identity, deps, provider, health = {} }) {
  const path = new URL(request.url).pathname;
  if (path === '/health') return json({ ok: true, time: deps.now(), ...health });
  const server = serverOf(policy);
  if (path === paths.api || path.startsWith(`${paths.api}/`)) {
    const actor = await bearerActor(request, identity);
    if (!actor) return json({ error: 'unauthorized' }, 401, { 'www-authenticate': `Bearer realm="${server.name}"` });
    const refused = server.opens(actor.id, 'api');
    if (refused) return json({ error: refused }, 403);
    return handleApi(request, actor.id, deps, paths.api);
  }
  if (path === paths.mcp) {
    const actor = await bearerActor(request, identity);
    const refused = actor && server.opens(actor.id, 'mcp');
    if (refused) return json({ error: refused }, 403);
    if (actor) return handleMcp(request, actor.id, deps);
  }
  return provider.fetch(request, env, ctx);
}

/**
 * The OAuth provider's API handler: MCP for the participant a grant names
 * (props { actor }), a person the identity knows; anything else 401.
 * depsFor(env) answers { tracker, now, identity }.
 */
export const grantHandler = (depsFor) => ({
  fetch: async (request, env, ctx) => {
    const id = ctx?.props?.actor;
    const deps = depsFor(env);
    const person = typeof id === 'string' ? await deps.identity.actor(id) : null;
    if (person?.type !== 'human') return json({ error: 'unauthorized' }, 401);
    return handleMcp(request, person.id, deps);
  },
});

/**
 * Who a request to a tracker with accounts is from: { id, credential,
 * session, factor, renewed } of a session, else of Access while the deployment still
 * has it, or null. `credential` is the secret the browser carries, which its
 * forms are bound to; `session` the session's hash, null for Access. A
 * session that owes its second factor is nobody.
 */
export async function personOf(request, env, { access, now }) {
  const token = sessionToken(request);
  const session = token ? await readSession(env.DB, token, now) : null;
  if (session && !session.pending) return { id: session.participant.id, credential: token, session: session.hash, factor: session.factor, renewed: session.renewed };
  if (!env.ACCESS_TEAM_DOMAIN || !accessAssertion(request)) return null;
  try {
    return { id: await access(request, env), credential: accessAssertion(request), session: null, factor: false, renewed: false };
  } catch (err) {
    if (err instanceof LoginError) return null;
    throw err;
  }
}

/** The answer with the session's cookie set again, when its use was written. */
function withRenewal(response, person) {
  if (!person?.renewed || response.headers.has('set-cookie')) return response;
  const out = new Response(response.body, response);
  out.headers.append('set-cookie', sessionCookie(person.credential));
  return out;
}

/**
 * The request with its body read whole. A body may arrive as slowly as its
 * sender likes, so it is read before anyone asks who sent it: a request held
 * open must not act on a sign-in that has ended since.
 */
async function received(request) {
  if (request.method === 'GET' || request.method === 'HEAD' || !request.body) return request;
  return new Request(request.url, { method: request.method, headers: request.headers, body: await request.arrayBuffer() });
}

/**
 * The OAuth provider's default handler: the authorize page at its path; any
 * other path to `pages(request, env, { deps, verify })` when the instance
 * serves the tracker's pages, else 404. depsFor(env) answers { tracker,
 * identity, now }; `verify(request, env)` answers the participant's id or
 * throws a LoginError: the Access sign-in, or with `accounts` (accountRoutes)
 * the tracker's own, its pages answered first and a reader not signed in,
 * on the authorize page too, sent to its login page.
 */
export const authorizeHandler = (paths, depsFor, { fetcher, pages, accounts } = {}) => ({
  fetch: async (incoming, env, ctx) => {
    const url = new URL(incoming.url);
    const path = url.pathname;
    if (path !== paths.authorize && typeof pages !== 'function') return json({ error: 'not found' }, 404);
    const request = await received(incoming);
    const deps = depsFor(env);
    const server = serverOf(deps.tracker.policy);
    const access = (req, e) => actorFromAccess(req, e, { identity: deps.identity, signIn: server.signIn, ...(fetcher ? { fetcher } : {}) });
    if (!accounts && path === paths.authorize) return handleAuthorize(request, env, { verify: access, server: server.name });
    if (!accounts) return pages(request, env, { deps, verify: access });
    let person;
    const now = deps.now();
    const who = async () => (person ??= (await personOf(request, env, { access, now })) ?? false) || null;
    const answered = await accounts(request, env, ctx, { server: server.name, identity: deps.identity, who, now });
    if (answered) return withRenewal(answered, person);
    if (!(await who())) {
      const next = request.method === 'GET' ? `?next=${encodeURIComponent(path + url.search)}` : '';
      return new Response(null, { status: 303, headers: { location: `${paths.login}${next}`, 'cache-control': 'no-store' } });
    }
    const verify = async () => person.id;
    if (path === paths.authorize) return handleAuthorize(request, env, { verify, server: server.name, credential: person.credential });
    return withRenewal(await pages(request, env, { deps, verify }), person);
  },
});

export { LoginError };
