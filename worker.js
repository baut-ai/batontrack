/**
 * The package's `/worker` entry: an instance's Worker
 * in three calls. `createWorker` builds the front door (MCP, REST, the OAuth
 * provider and its authorize page, /health) over the instance's policy and
 * identity; `entrypoint` makes a WorkerEntrypoint class whose methods are a
 * methods object's; `ownerMethods` is the method set of an owner's binding.
 * The Workers runtime's own modules stay in the instance, which passes them
 * in: the WorkerEntrypoint class, and the OAuth provider class
 * (@cloudflare/workers-oauth-provider, which imports the runtime itself).
 *
 *   createWorker({ policy, identity, basePath, OAuthProvider, tracker, health, clientIdMetadataDocument, scopes, protocolVersions, pages, accounts })
 *     policy     what definePolicy returned, or a function returning it,
 *                called once on the first request: a policy it refuses
 *                (another POLICY_API major, a later minor) leaves the Worker
 *                answering /health 503 { ok: false, refused } and every
 *                other path 503, instead of failing to start
 *     identity   (env) => { bearer(token), access(email), actor(id), actors() }
 *                (X5), each answering { id, type, level, name, caption } or
 *                null; without one, the participants of env.DB
 *                (auth/participants.js), read on every request
 *     basePath   '' or '/<segment>…': where the paths sit
 *     OAuthProvider  the provider class the instance imports
 *     tracker    (env, { policy, identity, now }) => the tracker the surfaces
 *                call; createTracker over env.DB by default
 *     health     (env) => fields /health adds after ok and time
 *     clientIdMetadataDocument  true to accept Client ID Metadata Documents;
 *                the Worker then needs the compatibility flag
 *                global_fetch_strictly_public
 *     scopes     true to advertise the one scope, `tracker`, in the protected
 *                resource's metadata (scopes_supported) and in the scope of
 *                every 401's WWW-Authenticate
 *     protocolVersions  the MCP revisions initialize negotiates, newest
 *                first (PROTOCOL_VERSIONS of the `/mcp` entry, or some of
 *                them): the client's when listed, else the first. Left
 *                out: all of them with the default identity, none with an
 *                identity of the instance's own; null: none, initialize
 *                answering the revision asked for
 *     pages      { handleUi, ui }: the tracker's pages under basePath, for a
 *                person Access signs in (a participant by address, else 403):
 *                the `/ui` entry's handleUi and the host's ui (X6), or a
 *                function of env answering it; writes act as that person,
 *                and a viewer gets the pages without their forms
 *     accounts   true or { mail, leaked, requireFactor, tokens }: the tracker's own sign-in, with an
 *                address and a password, for the participants of env.DB, and
 *                its pages under basePath (/login, /account, ...); needs
 *                pages. Access, while ACCESS_TEAM_DOMAIN is set, signs in
 *                beside it. mail: (env) => a function that sends a message, or
 *                null (emailSender, auth/mail.js); without it nobody resets a
 *                password by mail. leaked: (password) => how often a public
 *                leak holds it; Have I Been Pwned's list by default.
 *                requireFactor: true, or a list of levels, to ask for a
 *                second factor, which needs the secret ACCOUNTS_KEY.
 *                tokens: true, or a list of levels, to let a person make
 *                tokens on their account page for agents that act as them
 *                (true: everyone but owners); needs the default identity
 *   -> { fetch(request, env, ctx), depsOf(env), handlers: { api, default } }
 *
 * The deployment sets PUBLIC_ORIGIN, the origin the tracker is reached at:
 * the OAuth issuer and the protected resource's origin. One provider is
 * built per origin, on first use.
 */
import { createTracker } from './tracker.js';
import { isRefusal } from './domain/refusal.js';
import { serverOf } from './policy.js';
import { authorizeHandler, grantHandler, handleFetch, json, pathsOf, wallClock } from './app.js';
import { LoginError } from './auth/access.js';
import { PROTOCOL_VERSIONS } from './routes/mcp.js';
import { participantsIdentity } from './auth/participants.js';
import { accountRoutes } from './auth/account-routes.js';

export { emailSender } from './auth/mail.js';

const isFn = (v) => typeof v === 'function';

/** The answer of an RPC method: its value, or a refusal as { error } (an exception crosses a binding as its message alone). */
export const rpcAnswer = async (fn) => {
  try {
    return await fn();
  } catch (err) {
    if (isRefusal(err)) return err.toJSON();
    throw err;
  }
};

/** The policy, built once; a refusal kept as its message. */
function lazyPolicy(policy) {
  let state = null;
  return () => {
    if (!state) {
      try {
        state = { policy: isFn(policy) ? policy() : policy };
      } catch (err) {
        state = { refused: String(err?.message ?? err) };
      }
    }
    return state;
  };
}

/** The default identity (X5): the participants of the env's database. */
const participantsOfEnv = (env) => participantsIdentity(env.DB);

/** The levels whose people may make tokens for their agents, from `accounts.tokens`. */
function personalLevels(tokens = false) {
  const levels = tokens === true ? ['member', 'viewer'] : tokens || [];
  if (!Array.isArray(levels) || levels.some((l) => !['owner', 'member', 'viewer'].includes(l))) throw new TypeError('accounts.tokens is true or a list of levels.');
  return levels;
}

/**
 * The pages handler: the person Access signs in, as the participant the
 * identity answers, gets the tracker's pages; a LoginError is its status and
 * text. Writes act as that person; `owner` on the viewer means "writes".
 */
function pagesHandler({ handleUi, ui }, basePath, account) {
  if (!isFn(handleUi)) throw new TypeError("pages.handleUi is the /ui entry's handleUi.");
  return async (request, env, { deps, verify }) => {
    let person;
    try {
      person = await deps.identity.actor(await verify(request, env));
    } catch (err) {
      if (err instanceof LoginError) return new Response(err.message, { status: err.status, headers: { 'content-type': 'text/plain; charset=utf-8' } });
      throw err;
    }
    // A session names a row; an instance's own identity may know that id as an agent or a service.
    if (person?.type !== 'human') return new Response('not a participant', { status: 403 });
    const host = isFn(ui) ? ui(env) : (ui ?? {});
    const viewer = { actor: person.id, level: person.level, owner: person.level !== 'viewer', ...(account ? { email: person.name, account } : {}) };
    const nav = account && person.level === 'owner' ? [...(host.chrome?.nav ?? []), { id: 'team', path: '/team', title: 'Team' }] : host.chrome?.nav;
    const client = ownerMethods(person.id)(deps.tracker);
    return handleUi(request, { client, viewer, ui: { ...host, chrome: { ...(host.chrome ?? {}), nav, base: basePath } } });
  };
}

export function createWorker({
  policy, identity = participantsOfEnv, basePath = '', OAuthProvider, tracker, health, clientIdMetadataDocument = false, scopes = false, protocolVersions, pages, accounts = false,
} = {}) {
  if (!isFn(identity)) throw new TypeError('identity is a function of env answering bearer, access, actor and actors.');
  if (!isFn(OAuthProvider)) throw new TypeError('OAuthProvider is the provider class the instance imports.');
  // A team's worker (the default identity) negotiates unless told not to; an
  // instance that brings its own identity keeps the answers it recorded.
  if (protocolVersions === undefined) protocolVersions = identity === participantsOfEnv ? [...PROTOCOL_VERSIONS] : null;
  if (protocolVersions !== null && (!Array.isArray(protocolVersions) || !protocolVersions.length || protocolVersions.some((v) => !PROTOCOL_VERSIONS.includes(v)))) {
    throw new TypeError(`protocolVersions lists revisions this server speaks: ${PROTOCOL_VERSIONS.join(', ')}.`);
  }
  if (accounts && !pages) throw new TypeError('accounts signs people in to the pages: give pages too.');
  const personal = personalLevels(accounts?.tokens);
  if (personal.length && identity !== participantsOfEnv) throw new TypeError('accounts.tokens needs the default identity.');
  const identityOf = personal.length ? (env) => participantsIdentity(env.DB, { personal }) : identity;
  const paths = pathsOf(basePath);
  const policyOf = lazyPolicy(policy);
  const build = isFn(tracker) ? tracker : (env, deps) => createTracker({ db: env.DB, ...deps });

  /** What every surface needs from an env: the tracker, the clock, the identity. Throws when the policy was refused. */
  const depsOf = (env, { now = wallClock } = {}) => {
    const { policy: p, refused } = policyOf();
    if (refused) throw new Error(`the policy is refused: ${refused}`);
    const who = identityOf(env);
    return { tracker: build(env, { policy: p, identity: who, now }), now, identity: who, ...(protocolVersions ? { protocolVersions: [...protocolVersions] } : {}) };
  };

  const handlers = {
    api: grantHandler(depsOf),
    default: authorizeHandler(paths, depsOf, {
      ...(pages ? { pages: pagesHandler(pages, basePath, accounts ? `${basePath}/account` : null) } : {}),
      ...(accounts ? { accounts: accountRoutes({ base: basePath }, { ...(accounts === true ? {} : accounts), tokens: personal, mcp: paths.mcp }) } : {}),
    }),
  };
  const providers = new Map();
  const providerFor = (origin, p) => {
    if (!providers.has(origin)) {
      providers.set(origin, new OAuthProvider({
        apiRoute: paths.mcp,
        apiHandler: handlers.api,
        defaultHandler: handlers.default,
        authorizeEndpoint: paths.authorize,
        tokenEndpoint: paths.token,
        clientRegistrationEndpoint: paths.register,
        scopesSupported: ['tracker'],
        resourceMetadata: { resource: `${origin}${paths.mcp}`, authorization_servers: [origin], resource_name: serverOf(p).name },
        ...(clientIdMetadataDocument ? { clientIdMetadataDocumentEnabled: true } : {}),
        ...(scopes ? { requiredScopes: ['tracker'] } : {}),
      }));
    }
    return providers.get(origin);
  };

  async function fetch(request, env, ctx) {
    if (!env.PUBLIC_ORIGIN) return new Response('PUBLIC_ORIGIN is not set', { status: 500 });
    const { policy: p, refused } = policyOf();
    if (refused) {
      const health = new URL(request.url).pathname === '/health';
      return json(health ? { ok: false, time: wallClock(), refused } : { error: 'the policy is refused; see /health' }, 503);
    }
    const deps = depsOf(env);
    return handleFetch(request, env, ctx, {
      paths, policy: p, identity: deps.identity, deps, provider: providerFor(env.PUBLIC_ORIGIN, p), health: isFn(health) ? health(env) : {},
    });
  }

  return { fetch, depsOf, handlers, paths };
}

/**
 * A WorkerEntrypoint class whose methods are those `methodsOf(tracker, deps)`
 * answers, each built over the env of the call (`depsOf(env)`), and, given
 * `fetch(request, env, ctx)`, a fetch of its own first.
 */
export function entrypoint(WorkerEntrypoint, methodsOf, depsOf, fetch) {
  const Entry = class extends WorkerEntrypoint {};
  if (isFn(fetch)) {
    Entry.prototype.fetch = function (request) {
      return fetch(request, this.env, this.ctx);
    };
  }
  for (const name of Object.keys(methodsOf({}, {}))) {
    Entry.prototype[name] = function (...args) {
      const deps = depsOf(this.env);
      return methodsOf(deps.tracker, deps)[name](...args);
    };
  }
  return Entry;
}

/**
 * The owner's binding: every read, and every write of the owner's tool set,
 * as `owner`. Its caller calls a write only for someone it lets act as the
 * owner.
 */
export const ownerMethods = (owner) => (t) => ({
  get: (key) => rpcAnswer(() => t.get(owner, { key })),
  query: (args) => rpcAnswer(() => t.query(owner, args || {})),
  archiveGet: (key) => rpcAnswer(() => t.archiveGet(owner, { key })),
  roadmap: (args) => rpcAnswer(() => t.roadmap(owner, args || {})),
  projects: () => rpcAnswer(() => t.projects(owner)),
  board: () => t.board(),
  epics: () => t.epics(),
  done: (window) => rpcAnswer(() => t.doneWindow(window || {})),
  resolve: (keys) => t.resolve(keys || []),
  create: (args) => rpcAnswer(() => t.create(owner, args || {})),
  update: (args) => rpcAnswer(() => t.update(owner, args || {})),
  reviewerSet: (args) => rpcAnswer(() => t.reviewerSet(owner, args || {})),
  transition: (args) => rpcAnswer(() => t.transition(owner, args || {})),
  descriptionSet: (args) => rpcAnswer(() => t.descriptionSet(owner, args || {})),
  comment: (args) => rpcAnswer(() => t.commentAdd(owner, args || {})),
  ack: (ids) => rpcAnswer(() => t.commentAck(owner, { ids })),
  checklistSet: (args) => rpcAnswer(() => t.checklistSet(owner, args || {})),
  checklistAdd: (args) => rpcAnswer(() => t.checklistAdd(owner, args || {})),
  checklistEdit: (args) => rpcAnswer(() => t.checklistEdit(owner, args || {})),
  checklistRemove: (args) => rpcAnswer(() => t.checklistRemove(owner, args || {})),
  linkSet: (args) => rpcAnswer(() => t.linkSet(owner, args || {})),
  linkRemove: (args) => rpcAnswer(() => t.linkRemove(owner, args || {})),
  epicCreate: (args) => rpcAnswer(() => t.epicCreate(owner, args || {})),
  epicUpdate: (args) => rpcAnswer(() => t.epicUpdate(owner, args || {})),
  orgCreate: (args) => rpcAnswer(() => t.orgCreate(owner, args || {})),
  orgUpdate: (args) => rpcAnswer(() => t.orgUpdate(owner, args || {})),
  projectCreate: (args) => rpcAnswer(() => t.projectCreate(owner, args || {})),
  projectUpdate: (args) => rpcAnswer(() => t.projectUpdate(owner, args || {})),
});

export { pathsOf } from './app.js';
export { LoginError, actorFromAccess } from './auth/access.js';
