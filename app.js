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
import { LoginError, actorFromAccess } from './auth/access.js';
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
 * The OAuth provider's default handler: the authorize page at its path; any
 * other path to `pages(request, env, { deps, verify })` when the instance
 * serves the tracker's pages, else 404. depsFor(env) answers { tracker,
 * identity }; `verify(request, env)` is the Access sign-in, answering the
 * participant's id or throwing a LoginError.
 */
export const authorizeHandler = (paths, depsFor, { fetcher, pages } = {}) => ({
  fetch: (request, env) => {
    const path = new URL(request.url).pathname;
    if (path !== paths.authorize && typeof pages !== 'function') return json({ error: 'not found' }, 404);
    const deps = depsFor(env);
    const server = serverOf(deps.tracker.policy);
    const verify = (req, e) => actorFromAccess(req, e, { identity: deps.identity, signIn: server.signIn, ...(fetcher ? { fetcher } : {}) });
    if (path !== paths.authorize) return pages(request, env, { deps, verify });
    return handleAuthorize(request, env, { verify, server: server.name });
  },
});

export { LoginError };
