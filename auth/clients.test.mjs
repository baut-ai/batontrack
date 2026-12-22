// MCP clients over the tracker's own sign-in: the authorize page behind the
// login page, the confirmation bound to the session, and what disconnects a
// client. The provider is a stand-in with the library's helpers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { NEW, ORIGIN, PASSWORD, team, tokenIn, where } from './accounts-fixture.mjs';

const CLIENT = 'https://client.example.test/callback';
const QUERY = `response_type=code&client_id=c1&redirect_uri=${encodeURIComponent(CLIENT)}&scope=tracker&state=s`;

/** The helpers of OAUTH_PROVIDER, listing one grant a page. */
function helpers() {
  const grants = [];
  return {
    grants,
    parseAuthRequest: async (request) => {
      const q = new URL(request.url).searchParams;
      return { clientId: q.get('client_id'), redirectUri: q.get('redirect_uri'), scope: ['tracker'] };
    },
    lookupClient: async (id) => ({ clientId: id, clientName: '<i>Claude</i>' }),
    completeAuthorization: async ({ userId, props, request }) => {
      grants.push({ id: `g${grants.length}`, clientId: request.clientId, userId, props, createdAt: 1_800_000_000 + grants.length });
      return { redirectTo: `${CLIENT}?code=x` };
    },
    listUserGrants: async (userId, { cursor = '0' } = {}) => {
      const own = grants.filter((g) => g.userId === userId);
      const at = Number(cursor);
      return { items: own.slice(at, at + 1), ...(at + 1 < own.length ? { cursor: String(at + 1) } : {}) };
    },
    revokeGrant: async (id, userId) => { const i = grants.findIndex((g) => g.id === id && g.userId === userId); if (i >= 0) grants.splice(i, 1); },
  };
}

async function connected(options = {}) {
  const provider = helpers();
  const t = await team({ ...options, env: { OAUTH_PROVIDER: provider, ...options.env } });
  const consent = async (cookie) => {
    const html = await (await t.get(`/t/oauth/authorize?${QUERY}`, cookie)).text();
    const [, query] = /name="query" value="([^"]*)"/.exec(html);
    return { query: query.replaceAll('&amp;', '&'), token: await tokenIn(new Response(html)), decision: 'approve' };
  };
  const connect = async (cookie) => t.post('/t/oauth/authorize', await consent(cookie), cookie);
  return { ...t, provider, consent, connect };
}

test('a client\'s authorize page asks for a sign-in, comes back to it, and grants as that person', async () => {
  const { get, post, enter, provider, connect } = await connected();
  const sent = await get(`/t/oauth/authorize?${QUERY}`);
  assert.equal(sent.status, 303);
  const login = new URL(where(sent), ORIGIN);
  assert.equal(login.pathname, '/t/login');
  assert.equal(login.searchParams.get('next'), `/t/oauth/authorize?${QUERY}`);
  const back = await post('/t/login', { email: 'ada@example.test', password: PASSWORD, next: login.searchParams.get('next') });
  assert.equal(where(back), `/t/oauth/authorize?${QUERY}`);
  assert.equal(where(await connect(await enter())), `${CLIENT}?code=x`);
  assert.deepEqual([provider.grants[0].userId, provider.grants[0].props], ['ada', { actor: 'ada' }]);
});

test('a confirmation is the session\'s own: another session\'s, or none, grants nothing', async () => {
  const { post, enter, consent, provider } = await connected();
  const [mine, other] = [await enter(), await enter()];
  assert.equal((await post('/t/oauth/authorize', await consent(mine), other)).status, 403);
  assert.equal(where(await post('/t/oauth/authorize', await consent(mine))), '/t/login');
  assert.equal(provider.grants.length, 0);
});

test('a person who owes a second factor lets no client in, nor does a password alone', async () => {
  const { get, enter } = await connected({ accounts: { requireFactor: true } });
  assert.equal(where(await get(`/t/oauth/authorize?${QUERY}`, await enter())), '/t/account/factor');
  const { db, get: open, enter: signIn } = await connected();
  await db.prepare("INSERT INTO mfa_totp (participant, secret, created_at, confirmed_at) VALUES ('ada', 'x', 'x', 'x')").run();
  assert.match(where(await open(`/t/oauth/authorize?${QUERY}`, await signIn())), /^\/t\/login\?next=/);
});

test('the account lists the clients and disconnects them', async () => {
  const { get, post, enter, connect, provider } = await connected();
  const ada = await enter();
  await connect(ada);
  await connect(ada);
  provider.grants.push({ id: 'other', clientId: 'c1', userId: 'cy', createdAt: 1 });
  const page = await get('/t/account', ada);
  assert.match(await page.clone().text(), /Connected clients <span class="count">2<[\s\S]*&lt;i&gt;Claude/);
  assert.equal(where(await post('/t/account/clients', { token: await tokenIn(page) }, ada)), '/t/account?notice=clients');
  assert.deepEqual(provider.grants.map((g) => g.id), ['other']);
});

test('a changed or reset password, a disable and a reset second factor each disconnect them', async () => {
  const { db, get, post, enter, provider, sent, settle } = await connected();
  const give = (userId) => provider.grants.push({ id: `x${provider.grants.length}`, clientId: 'c1', userId, createdAt: 1 });
  let ada = await enter();
  give('ada');
  await post('/t/account/password', { token: await tokenIn(await get('/t/account', ada)), current: PASSWORD, password: NEW, again: NEW }, ada);
  assert.equal(provider.grants.length, 0, 'changed');
  give('ada');
  await post('/t/forgot', { email: 'ada@example.test' });
  await settle();
  await post(sent.find((m) => m.kind === 'reset_password').url.slice(ORIGIN.length), { password: PASSWORD, again: PASSWORD });
  assert.equal(provider.grants.length, 0, 'reset');
  ada = await enter();
  const token = await tokenIn(await get('/t/team', ada));
  await db.prepare("INSERT INTO mfa_totp (participant, secret, created_at, confirmed_at) VALUES ('cy', 'x', 'x', 'x')").run();
  for (const verb of ['factor', 'disable']) {
    give('cy');
    assert.equal(where(await post('/t/team/person', { token, id: 'cy', do: verb }, ada)), '/t/team?notice=saved');
    assert.equal(provider.grants.length, 0, verb);
  }
});
