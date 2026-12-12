// A team's deploy: createWorker with no identity reads
// the participants of env.DB. An agent's bearer opens MCP until its token is
// revoked or the agent disabled, from the next request on; a person Access
// signs in gets the tracker's pages as that participant, a stranger 403, a
// viewer the pages without their forms. The provider is a stand-in that
// hands every path it does not own to the default handler, as the library
// does; the Access keys are served by a stubbed fetch. Neutral participants:
// ada a human owner, bo an agent member, vi a human viewer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { definePolicy } from './index.js';
import { TOOL_NAMES } from './mcp.js';
import { FakeD1 } from './testing.js';
import { handleUi } from './ui/index.js';
import { sha256Hex } from './auth/participants.js';
import { createWorker } from './worker.js';

const ORIGIN = 'https://team.test';
const NOW = '2026-02-01T09:00:00Z';
const TEAM = 'team.cloudflareaccess.test';
const AUD = 'pages-aud';
const TOKEN = 'k'.repeat(40);
const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) };
const b64url = (bytes) => Buffer.from(bytes).toString('base64url');
const enc = (value) => b64url(new TextEncoder().encode(JSON.stringify(value)));

async function teamDb() {
  const db = new FakeD1();
  const add = (id, type, level, name, email = null) =>
    db.prepare('INSERT INTO participants (id, type, level, name, email, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(id, type, level, name, email, 'ada', NOW).run();
  await add('ada', 'human', 'owner', 'Ada', 'ada@example.test');
  await add('bo', 'agent', 'member', 'Bo');
  await add('vi', 'human', 'viewer', 'Vi', 'vi@example.test');
  await db.prepare('INSERT INTO agent_tokens (hash, participant, created_by, created_at) VALUES (?, ?, ?, ?)').bind(await sha256Hex(TOKEN), 'bo', 'ada', NOW).run();
  return db;
}

// The provider library's routing, enough for this: its own endpoints 404 here, the rest to the default handler.
class Provider {
  constructor(options) { this.options = options; }
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    if (path === this.options.tokenEndpoint || path === this.options.clientRegistrationEndpoint) return new Response('provider', { status: 404 });
    if (path === this.options.apiRoute) return new Response('unauthorized', { status: 401 });
    return this.options.defaultHandler.fetch(request, env, ctx);
  }
}

async function team({ pages = true, ...options } = {}) {
  const db = await teamDb();
  const policy = definePolicy({ api: '1.0', tools: { setFor: () => [...TOOL_NAMES] } });
  const w = createWorker({ policy, basePath: '/t', OAuthProvider: Provider, ...options, ...(pages ? { pages: { handleUi, ui: {} } } : {}) });
  const env = { PUBLIC_ORIGIN: ORIGIN, DB: db, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD };
  const fetch = (path, init = {}) => w.fetch(new Request(`${ORIGIN}${path}`, init), env, {});
  return { db, fetch };
}

const rpc = (method, params = {}, token = TOKEN) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', Authorization: `Bearer ${token}` },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
});

test('an agent\'s bearer opens MCP through the participants; a revoke or a disable holds on the next request', async () => {
  const { db, fetch } = await team();
  const listed = await (await fetch('/t/mcp', rpc('tools/list'))).json();
  assert.equal(listed.result.tools.length, TOOL_NAMES.length);
  const who = await (await fetch('/t/mcp', rpc('tools/call', { name: 'whoami', arguments: {} }))).json();
  assert.deepEqual(JSON.parse(who.result.content[0].text), { actor: 'bo', type: 'agent', level: 'member' });

  await db.prepare('UPDATE agent_tokens SET revoked_at = ?').bind(NOW).run();
  assert.equal((await fetch('/t/mcp', rpc('tools/list'))).status, 401, 'a revoked token is no bearer: the provider answers');
  await db.prepare('UPDATE agent_tokens SET revoked_at = NULL').run();
  assert.equal((await fetch('/t/mcp', rpc('tools/list'))).status, 200);
  await db.prepare('UPDATE participants SET disabled_at = ? WHERE id = ?').bind(NOW, 'bo').run();
  assert.equal((await fetch('/t/mcp', rpc('tools/list'))).status, 401);
  assert.equal((await fetch('/t/api/tasks', { headers: { Authorization: `Bearer ${TOKEN}` } })).status, 401);
});

test('the pages: Access says who, the participants say whether; a viewer reads, an owner writes as herself', async (t) => {
  const key = await crypto.subtle.generateKey(RSA, true, ['sign', 'verify']);
  const jwk = { ...(await crypto.subtle.exportKey('jwk', key.publicKey)), kid: 'k1' };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => (String(url) === `https://${TEAM}/cdn-cgi/access/certs` ? new Response(JSON.stringify({ keys: [jwk] })) : realFetch(url));
  t.after(() => { globalThis.fetch = realFetch; });
  const signed = async (email) => {
    const head = `${enc({ alg: 'RS256', kid: 'k1' })}.${enc({ iss: `https://${TEAM}`, aud: [AUD], email, exp: Math.floor(Date.now() / 1000) + 3600 })}`;
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key.privateKey, new TextEncoder().encode(head));
    return `${head}.${b64url(new Uint8Array(sig))}`;
  };
  const as = async (email, init = {}) => ({ ...init, headers: { ...(init.headers ?? {}), 'Cf-Access-Jwt-Assertion': await signed(email) } });
  const { fetch } = await team();

  assert.equal((await fetch('/t/board')).status, 401, 'no assertion');
  const stranger = await fetch('/t/board', await as('nobody@example.test'));
  assert.equal(stranger.status, 403);

  const viewer = await fetch('/t/new', await as('vi@example.test'));
  assert.equal(viewer.status, 403, "a viewer's create page is refused by the pages' own gate");
  const desk = await fetch('/t', await as('VI@example.test'));
  assert.equal(desk.status, 200);
  assert.doesNotMatch(await desk.text(), /href="\/t\/new"/);

  const made = await fetch('/t/new', await as('ada@example.test', {
    method: 'POST',
    body: new URLSearchParams({ kind: 'task', summary: 'Plant', priority: 'Medium', assignee: 'bo', reviewer: 'ada' }),
  }));
  assert.equal(made.status, 303);
  assert.equal(made.headers.get('location'), '/t/t1');
  const issue = await (await fetch('/t/t1', await as('ada@example.test'))).text();
  assert.match(issue, /Plant/);
  assert.match(issue, /ada/);

  const comment = async (headers, body) => fetch('/t/t1/comment', await as('ada@example.test', { method: 'POST', headers, body: new URLSearchParams({ body }) }));
  const comments = async () => (await (await fetch('/t/t1', await as('ada@example.test'))).text());
  assert.equal((await comment({ Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site' }, 'from evil')).status, 403, "another site's form");
  assert.equal((await comment({ Origin: 'https://evil.example' }, 'from evil too')).status, 403, 'another origin, no Sec-Fetch-Site');
  assert.equal((await comment({ 'Sec-Fetch-Site': 'cross-site' }, 'cross, no origin')).status, 403, 'cross-site, no Origin');
  assert.doesNotMatch(await comments(), /from evil|cross, no origin/);
  assert.equal((await comment({ Origin: ORIGIN, 'Sec-Fetch-Site': 'same-origin' }, 'same site')).status, 303);
  assert.equal((await comment({}, 'no origin at all')).status, 303, 'neither header: not a browser page');
  assert.match(await comments(), /same site/);
  assert.match(await comments(), /no origin at all/);
});

test('without pages a path the provider does not own is a 404, as before', async () => {
  const { fetch } = await team({ pages: false });
  assert.equal((await fetch('/t/board')).status, 404);
});

test("a team's worker (no identity) negotiates the protocol revision unless told not to", async () => {
  const { fetch } = await team();
  const init = async (f, version) => (await (await f('/t/mcp', rpc('initialize', { protocolVersion: version }))).json()).result.protocolVersion;
  assert.equal(await init(fetch, '2025-06-18'), '2025-06-18');
  assert.equal(await init(fetch, '2099-01-01'), '2025-11-25', 'one it does not speak: its newest');
  const off = await team({ protocolVersions: null });
  assert.equal(await init(off.fetch, '2099-01-01'), '2099-01-01', 'null: the revision asked for');
});
