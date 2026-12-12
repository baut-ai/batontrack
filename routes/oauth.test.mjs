// The authorize page issues no grant on a GET: it shows the client and its
// redirect URI, and only the POST of that page, carrying the confirmation bound
// to the request and to the person's session, completes it. The person is a
// neutral participant, alice.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LoginError } from '../auth/access.js';
import { handleAuthorize } from './oauth.js';

const AUTHORIZE_PATH = '/oauth/authorize';

const ORIGIN = 'https://tracker.example.test';
const EVIL = 'https://evil.example/cb';
const GOOD = 'https://client.example.test/callback';
const CLIENTS = {
  'c-good': { clientName: 'Claude', redirectUris: [GOOD] },
  'c-evil': { clientName: '<b>Claude</b>', redirectUris: [EVIL] },
};
const queryOf = (id, redirect) => `client_id=${id}&redirect_uri=${encodeURIComponent(redirect)}&response_type=code&scope=tracker&state=s`;
const GOOD_QUERY = queryOf('c-good', GOOD);
const EVIL_QUERY = queryOf('c-evil', EVIL);
const session = (n) => ({ 'Cf-Access-Jwt-Assertion': `assertion-${n}` });
const alice = async () => 'alice';
const OPTS = { verify: alice, server: 'tracker' };

// A provider that reads the query the way the library does: unregistered redirect URIs and unknown clients fail.
function provider() {
  const p = { completed: [], parsed: [] };
  p.parseAuthRequest = async (request) => {
    const q = new URL(request.url).searchParams;
    p.parsed.push(q.toString());
    const client = CLIENTS[q.get('client_id')];
    if (!client || !client.redirectUris.includes(q.get('redirect_uri'))) throw new Error('unregistered redirect_uri');
    return { clientId: q.get('client_id'), redirectUri: q.get('redirect_uri'), scope: q.get('scope').split(' ') };
  };
  p.lookupClient = async (id) => CLIENTS[id] ?? null;
  p.completeAuthorization = async (o) => {
    p.completed.push(o);
    return { redirectTo: `${o.request.redirectUri}?code=x` };
  };
  return p;
}

const get = (query, headers = session(1)) => new Request(`${ORIGIN}${AUTHORIZE_PATH}?${query}`, { headers });
const unescapeHtml = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const fieldOf = (page, name) => unescapeHtml(new RegExp(`name="${name}" value="([^"]*)"`).exec(page)[1]);

/** The POST a browser sends from the page the GET served, with fields overridable. */
function submit(page, { decision = 'approve', headers = { ...session(1), Origin: ORIGIN }, fields = {} } = {}) {
  const body = new URLSearchParams({ query: fieldOf(page, 'query'), token: fieldOf(page, 'token'), decision, ...fields });
  return new Request(`${ORIGIN}${AUTHORIZE_PATH}`, { method: 'POST', headers, body });
}

async function served(query, p) {
  const res = await handleAuthorize(get(query), { OAUTH_PROVIDER: p }, OPTS);
  return { res, page: await res.text() };
}

test('a GET for a client with a foreign redirect URI shows it and issues no code, no redirect', async () => {
  const p = provider();
  const { res, page } = await served(EVIL_QUERY, p);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/html/);
  assert.equal(res.headers.get('location'), null);
  assert.equal(p.completed.length, 0);
  assert.ok(page.includes(EVIL), 'the redirect URI is named');
  assert.ok(page.includes('c-evil'), 'the client id is named');
  assert.ok(page.includes('&lt;b&gt;Claude&lt;/b&gt;') && !page.includes('<b>Claude'), 'the declared name is escaped');
  assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
});

test("the person's approval of the page completes the grant for their actor on the query the page carried", async () => {
  const p = provider();
  const { page } = await served(GOOD_QUERY, p);
  const res = await handleAuthorize(submit(page), { OAUTH_PROVIDER: p }, OPTS);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), `${GOOD}?code=x`);
  assert.equal(p.completed.length, 1);
  assert.deepEqual(p.completed[0].props, { actor: 'alice' });
  assert.equal(p.completed[0].userId, 'alice');
  assert.equal(p.completed[0].request.clientId, 'c-good');
});

test('a deny, a changed query, another session, a missing or malformed token and a foreign origin each complete nothing', async () => {
  const p = provider();
  const { page } = await served(GOOD_QUERY, p);
  const refused = async (req, status) => {
    const res = await handleAuthorize(req, { OAUTH_PROVIDER: p }, OPTS);
    assert.equal(res.status, status);
    assert.equal(res.headers.get('location'), null);
  };
  await refused(submit(page, { decision: 'deny' }), 200);
  await refused(submit(page, { fields: { query: queryOf('c-evil', EVIL) } }), 403);
  await refused(submit(page, { fields: { query: `${GOOD_QUERY}&state=other` } }), 403);
  await refused(submit(page, { headers: { ...session(2), Origin: ORIGIN } }), 403);
  await refused(submit(page, { fields: { token: '' } }), 403);
  await refused(submit(page, { fields: { token: 'zz' } }), 403);
  await refused(submit(page, { headers: { ...session(1), Origin: 'https://evil.example' } }), 403);
  await refused(submit(page, { headers: { ...session(1), Origin: 'null' } }), 403);
  assert.equal(p.completed.length, 0);
});

test('a confirmation minted for one client is not accepted for the attacker\'s redirect URI', async () => {
  const p = provider();
  const { page } = await served(GOOD_QUERY, p);
  const forged = submit(page, { fields: { query: EVIL_QUERY } });
  const res = await handleAuthorize(forged, { OAUTH_PROVIDER: p }, OPTS);
  assert.equal(res.status, 403);
  assert.equal(p.completed.length, 0);
});

test('a login refusal, a bad method, an unknown client and an unregistered redirect URI stop before any grant', async () => {
  const p = provider();
  const env = { OAUTH_PROVIDER: p };
  const { page } = await served(GOOD_QUERY, p);
  const denied = async () => { throw new LoginError(403, 'no participant signs in with this address'); };
  assert.equal((await handleAuthorize(get(GOOD_QUERY), env, { verify: denied, server: 'tracker' })).status, 403);
  assert.equal((await handleAuthorize(submit(page), env, { verify: denied, server: 'tracker' })).status, 403);
  assert.equal((await handleAuthorize(new Request(`${ORIGIN}${AUTHORIZE_PATH}`, { method: 'PUT' }), env, OPTS)).status, 405);
  assert.equal((await handleAuthorize(get(queryOf('c-none', GOOD)), env, OPTS)).status, 400);
  assert.equal((await handleAuthorize(get(queryOf('c-good', EVIL)), env, OPTS)).status, 400);
  assert.equal((await handleAuthorize(get(GOOD_QUERY, {}), env, OPTS)).status, 401);
  const notForm = new Request(`${ORIGIN}${AUTHORIZE_PATH}`, { method: 'POST', headers: { ...session(1), 'content-type': 'application/json' }, body: '{}' });
  assert.equal((await handleAuthorize(notForm, env, OPTS)).status, 400);
  assert.equal(p.completed.length, 0);
});

test('the page names the tracker and the participant the grant acts as, each escaped', async () => {
  const p = provider();
  const res = await handleAuthorize(get(GOOD_QUERY), { OAUTH_PROVIDER: p }, { verify: async () => 'a<b', server: 'Team & co' });
  const page = await res.text();
  assert.ok(page.includes('<title>Authorize a client - Team &amp; co</title>'));
  assert.ok(page.includes('<strong>a&lt;b access</strong> to the Team &amp; co board'));
});
