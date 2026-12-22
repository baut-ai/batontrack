// The `/worker` entry: createWorker's front door over a
// stand-in OAuth provider (the library imports the Workers runtime, which
// node does not have), /health on a policy the engine refuses, the provider's
// options, a bearer through the identity (X5), the surfaces a policy opens
// (X7 server.opens), the grant handler, entrypoint and ownerMethods.
// Neutral participants: ada a human owner, bo an agent member, cy a human
// member.
import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyDb } from './queries/board.fixture.mjs';
import { definePolicy } from './index.js';
import { createWorker, entrypoint, ownerMethods, pathsOf, rpcAnswer } from './worker.js';
import { toolsFor } from './routes/mcp.js';
import { definitionsOf } from './routes/tools.js';

const ORIGIN = 'https://board.test';
const PEOPLE = {
  ada: { id: 'ada', type: 'human', level: 'owner', name: 'Ada', caption: null },
  bo: { id: 'bo', type: 'agent', level: 'member', name: 'Bo', caption: null },
  cy: { id: 'cy', type: 'human', level: 'member', name: 'Cy', caption: null },
};
const TOKENS = { 'token-of-bo': 'bo', 'token-of-cy': 'cy' };
const identity = () => ({
  bearer: (token) => PEOPLE[TOKENS[token]] ?? null,
  actor: (id) => PEOPLE[id] ?? null,
  actors: () => Object.values(PEOPLE),
});
const actors = (id) => PEOPLE[id] ?? null;
const setFor = (actor) => (PEOPLE[actor] ? ['task_get', 'tasks_query'] : null);

function standIn() {
  const provider = { calls: 0, built: [] };
  class Provider {
    constructor(options) { provider.built.push(options); }
    async fetch() {
      provider.calls += 1;
      return new Response('from the provider', { status: 401 });
    }
  }
  return { Provider, provider };
}

function worker({ policy = () => definePolicy({ api: '1.0', actors, tools: { setFor } }), ...rest } = {}) {
  const { Provider, provider } = standIn();
  const db = emptyDb();
  const w = createWorker({ policy, identity, basePath: '/board', OAuthProvider: Provider, ...rest });
  const env = { PUBLIC_ORIGIN: ORIGIN, DB: db };
  const fetch = (path, init = {}) => w.fetch(new Request(`${ORIGIN}${path}`, init), env, {});
  return { w, provider, env, fetch };
}

const rpc = (method, params = {}) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
const bearer = (token, init = {}) => ({ ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` } });

test('the paths sit under the basePath; a basePath with a trailing slash or no leading one is refused', () => {
  assert.deepEqual({ ...pathsOf('/board') }, {
    mcp: '/board/mcp', api: '/board/api', authorize: '/board/oauth/authorize', token: '/board/oauth/token', register: '/board/oauth/register',
    login: '/board/login',
  });
  assert.equal(pathsOf().mcp, '/mcp');
  for (const bad of ['/board/', 'board', '/a b', 7]) assert.throws(() => pathsOf(bad), TypeError, String(bad));
});

test('createWorker takes an identity function, or none for the participants, and the provider class', () => {
  assert.throws(() => createWorker({ identity: {}, OAuthProvider: class {} }), /identity is a function of env/);
  assert.doesNotThrow(() => createWorker({ OAuthProvider: class {} }));
  assert.throws(() => createWorker({ OAuthProvider: class {}, pages: { ui: {} } }), /pages.handleUi is the \/ui entry's handleUi/);
  assert.throws(() => createWorker({ identity }), /OAuthProvider is the provider class/);
});

test('/health answers ok, the time and the instance\'s own fields', async () => {
  const { fetch } = worker({ health: () => ({ roster: 3 }) });
  const res = await fetch('/health');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(Object.keys(body), ['ok', 'time', 'roster']);
  assert.equal(body.ok, true);
  assert.match(body.time, /^\d{4}-\d\d-\d\dT/);
});

test('a policy the engine refuses leaves the Worker answering /health 503 with the refusal, and every other path 503', async () => {
  for (const api of ['2.0', '1.9']) {
    let built = 0;
    const { fetch, w, env, provider } = worker({ policy: () => { built += 1; return definePolicy({ api, actors }); } });
    const res = await fetch('/health');
    assert.equal(res.status, 503, api);
    const body = await res.json();
    assert.deepEqual(Object.keys(body), ['ok', 'time', 'refused']);
    assert.equal(body.ok, false);
    assert.match(body.refused, /POLICY_API|api/i, api);
    const other = await fetch('/board/mcp', rpc('tools/list'));
    assert.equal(other.status, 503);
    assert.deepEqual(await other.json(), { error: 'the policy is refused; see /health' });
    assert.equal(built, 1, 'the policy is built once, on the first request');
    assert.throws(() => w.depsOf(env), /the policy is refused/);
    assert.equal(provider.built.length, 0, 'no provider is built over a refused policy');
  }
});

test('the policy is built on the first request, not at createWorker', async () => {
  let built = 0;
  const { fetch } = worker({ policy: () => { built += 1; return definePolicy({ api: '1.0', actors }); } });
  assert.equal(built, 0);
  await fetch('/health');
  await fetch('/health');
  assert.equal(built, 1);
});

test('without PUBLIC_ORIGIN the Worker answers 500', async () => {
  const { w } = worker();
  const res = await w.fetch(new Request(`${ORIGIN}/health`), {}, {});
  assert.equal(res.status, 500);
});

test('one provider per origin, built with the paths, the server name as resource_name, and CIMD only when asked', async () => {
  const plain = worker({ policy: () => definePolicy({ api: '1.0', actors, tools: { server: { name: 'garden' } } }) });
  await plain.fetch('/.well-known/oauth-authorization-server');
  await plain.fetch('/board/oauth/token', { method: 'POST' });
  assert.equal(plain.provider.built.length, 1);
  assert.equal(plain.provider.calls, 2);
  const [options] = plain.provider.built;
  assert.deepEqual(Object.keys(options), [
    'apiRoute', 'apiHandler', 'defaultHandler', 'authorizeEndpoint', 'tokenEndpoint', 'clientRegistrationEndpoint', 'scopesSupported', 'resourceMetadata',
  ]);
  assert.equal(options.apiRoute, '/board/mcp');
  assert.equal(options.authorizeEndpoint, '/board/oauth/authorize');
  assert.deepEqual(options.resourceMetadata, { resource: `${ORIGIN}/board/mcp`, authorization_servers: [ORIGIN], resource_name: 'garden' });
  assert.equal(options.apiHandler, plain.w.handlers.api);
  assert.equal(options.defaultHandler, plain.w.handlers.default);

  const cimd = worker({ clientIdMetadataDocument: true });
  await cimd.fetch('/.well-known/oauth-authorization-server');
  assert.equal(cimd.provider.built[0].clientIdMetadataDocumentEnabled, true);
  assert.equal(cimd.provider.built[0].resourceMetadata.resource_name, 'batontrack', "the engine's own name when the policy names none");
});

test('a bearer the identity knows opens MCP and the REST surface; one it does not is 401 or the provider\'s', async () => {
  const { fetch, provider } = worker();
  const list = await fetch('/board/mcp', bearer('token-of-bo', rpc('tools/list')));
  assert.equal(list.status, 200);
  assert.deepEqual((await list.json()).result.tools.map((t) => t.name), ['task_get', 'tasks_query']);

  const unknown = await fetch('/board/mcp', bearer('nobody', rpc('tools/list')));
  assert.equal(unknown.status, 401);
  assert.equal(provider.calls, 1, 'an unknown bearer on MCP goes to the provider');

  const api = await fetch('/board/api/health', bearer('token-of-bo'));
  assert.equal(api.status, 200);
  const none = await fetch('/board/api/health');
  assert.equal(none.status, 401);
  assert.equal(none.headers.get('www-authenticate'), 'Bearer realm="batontrack"');
  assert.deepEqual(await none.json(), { error: 'unauthorized' });
});

test('the surfaces an actor opens are the policy\'s: a refusal is 403 with its text', async () => {
  const opens = (actor, surface) => (actor === 'cy' && surface === 'mcp' ? 'cy uses the REST surface' : actor === 'bo' && surface === 'api' ? 'bo uses MCP' : null);
  const { fetch } = worker({ policy: () => definePolicy({ api: '1.0', actors, tools: { server: { name: 'garden', opens } } }) });
  const mcp = await fetch('/board/mcp', bearer('token-of-cy', rpc('tools/list')));
  assert.equal(mcp.status, 403);
  assert.deepEqual(await mcp.json(), { error: 'cy uses the REST surface' });
  const api = await fetch('/board/api/health', bearer('token-of-bo'));
  assert.equal(api.status, 403);
  assert.deepEqual(await api.json(), { error: 'bo uses MCP' });
  const realm = await fetch('/board/api/health');
  assert.equal(realm.headers.get('www-authenticate'), 'Bearer realm="garden"');
});

test('the grant handler serves MCP to a person the identity knows, and 401 to an agent or an unknown id', async () => {
  const { w, env } = worker();
  const call = (props) => w.handlers.api.fetch(new Request(`${ORIGIN}/board/mcp`, rpc('tools/list')), env, { props });
  assert.equal((await call({ actor: 'cy' })).status, 200);
  for (const props of [{ actor: 'bo' }, { actor: 'nobody' }, {}, undefined]) assert.equal((await call(props)).status, 401, JSON.stringify(props));
});

test('the default handler answers the authorize page at its path and 404 elsewhere', async () => {
  const { w, env } = worker();
  const elsewhere = await w.handlers.default.fetch(new Request(`${ORIGIN}/board/other`), env);
  assert.equal(elsewhere.status, 404);
  const page = await w.handlers.default.fetch(new Request(`${ORIGIN}/board/oauth/authorize`), env);
  assert.equal(page.status, 500, 'no sign-in is configured in this env');
});

test('the tools of an actor carry the policy\'s texts and arguments', () => {
  const text = (tool, property, engineText) => (tool === 'task_get' && property === null ? 'Read one garden task.' : engineText);
  const args = { task_create: { bed: { type: 'string', description: 'The bed it grows in' } } };
  const policy = definePolicy({ api: '1.0', actors, tools: { setFor, text, args } });
  const defs = definitionsOf(policy);
  assert.equal(definitionsOf(policy), defs, 'built once per policy');
  assert.equal(defs.find((t) => t.name === 'task_get').description, 'Read one garden task.');
  const create = defs.find((t) => t.name === 'task_create').inputSchema.properties;
  assert.deepEqual(create.bed, { type: 'string', description: 'The bed it grows in' });
  const keys = Object.keys(create);
  if (keys.includes('dry_run')) assert.ok(keys.indexOf('bed') < keys.indexOf('dry_run'), 'before dry_run');
  assert.deepEqual(toolsFor(policy, 'bo'), defs.filter((t) => ['task_get', 'tasks_query'].includes(t.name)));
  assert.deepEqual(toolsFor(policy, 'nobody'), []);
});

test('entrypoint makes a class whose fetch comes first, then the methods, each over the env of the call', async () => {
  class Base { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }
  const seen = [];
  const methodsOf = (t, deps) => ({ ping: (x) => { seen.push([t, deps.tag]); return `pong ${x}`; }, pong: () => 'ping' });
  const depsOf = (env) => ({ tracker: `tracker of ${env.name}`, tag: env.name });
  const fetch = (request, env) => new Response(`fetched in ${env.name}`);
  const Entry = entrypoint(Base, methodsOf, depsOf, fetch);
  assert.deepEqual(Object.getOwnPropertyNames(Entry.prototype), ['constructor', 'fetch', 'ping', 'pong']);
  const e = new Entry({}, { name: 'one' });
  assert.equal(await e.ping('x'), 'pong x');
  assert.deepEqual(seen, [['tracker of one', 'one']]);
  assert.equal(await (await e.fetch(new Request(ORIGIN))).text(), 'fetched in one');
  assert.deepEqual(Object.getOwnPropertyNames(entrypoint(Base, methodsOf, depsOf).prototype), ['constructor', 'ping', 'pong']);
});

test("ownerMethods: every read and the owner's writes, as the owner; a refusal crosses as { error }", async () => {
  const { w, env } = worker();
  const { tracker } = w.depsOf(env);
  const m = ownerMethods('ada')(tracker);
  assert.deepEqual(Object.keys(m), [
    'get', 'query', 'archiveGet', 'roadmap', 'projects', 'board', 'epics', 'done', 'resolve', 'create', 'update', 'reviewerSet', 'transition', 'descriptionSet',
    'comment', 'ack', 'checklistSet', 'checklistAdd', 'checklistEdit', 'checklistRemove', 'linkSet', 'linkRemove', 'epicCreate', 'epicUpdate',
    'orgCreate', 'orgUpdate', 'projectCreate', 'projectUpdate',
  ]);
  const epic = await m.epicCreate({ summary: 'Garden', priority: 'High' });
  assert.equal(epic.key, 'e1');
  const missing = await m.get('t99');
  assert.deepEqual(Object.keys(missing.error), ['rule', 'name', 'text']);
  await assert.rejects(rpcAnswer(() => { throw new Error('not a refusal'); }), /not a refusal/);
});
