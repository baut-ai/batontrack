// The account pages through a team's Worker: who gets in, what a form must
// carry, what a mailed link does once, and what the pages never say.
// Neutral participants: ada an owner with a password, cy a member without.
import test from 'node:test';
import assert from 'node:assert/strict';
import { definePolicy } from '../index.js';
import { TOOL_NAMES } from '../mcp.js';
import { FakeD1 } from '../testing.js';
import { handleUi } from '../ui/index.js';
import { createWorker } from '../worker.js';
import { browserOf, nextPath } from './account-routes.js';
import { LIMITS, setPassword } from './accounts.js';
import { RESET_LIMITS } from './links.js';
import { SESSION_COOKIE } from './sessions.js';

const ORIGIN = 'https://team.test';
const PASSWORD = 'correct horse battery';
const NEW = 'staple gravel window';

class Provider {
  constructor(options) { this.options = options; }
  fetch(request, env, ctx) { return this.options.defaultHandler.fetch(request, env, ctx); }
}

async function team({ mail = true, accounts = {}, env: extra = {} } = {}) {
  const db = new FakeD1();
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const add = (id, level, email) => db.prepare("INSERT INTO participants (id, type, level, name, email, created_by, created_at) VALUES (?, 'human', ?, ?, ?, 'ada', ?)")
    .bind(id, level, id === 'ada' ? 'Ada <b>' : 'Cy', email, now).run();
  await add('ada', 'owner', 'ada@example.test');
  await add('cy', 'member', 'cy@example.test');
  await setPassword(db, { participant: 'ada', password: PASSWORD, now });
  const sent = [];
  const waiting = [];
  const w = createWorker({
    policy: definePolicy({ api: '1.0', tools: { setFor: () => [...TOOL_NAMES] } }),
    basePath: '/t',
    OAuthProvider: Provider,
    pages: { handleUi, ui: {} },
    accounts: { leaked: async (p) => (p === 'leaked leaked leaked' ? 9 : 0), ...(mail ? { mail: () => async (m) => { sent.push(m); } } : {}), ...accounts },
  });
  const env = { PUBLIC_ORIGIN: ORIGIN, DB: db, ...extra };
  const ctx = { waitUntil: (p) => waiting.push(p) };
  const get = (path, cookie, headers = {}) => w.fetch(new Request(`${ORIGIN}${path}`, { headers: { ...(cookie ? { Cookie: cookie } : {}), ...headers } }), env, ctx);
  const post = (path, form, cookie, headers = {}) => w.fetch(new Request(`${ORIGIN}${path}`, {
    method: 'POST', body: new URLSearchParams(form), headers: { Origin: ORIGIN, 'CF-Connecting-IP': '192.0.2.1', ...(cookie ? { Cookie: cookie } : {}), ...headers },
  }), env, ctx);
  const enter = async (over = {}) => cookieOf(await post('/t/login', { email: 'ada@example.test', password: PASSWORD, next: '/t', ...over }));
  const settle = () => Promise.all(waiting.splice(0));
  return { db, get, post, enter, sent, settle };
}

const cookieOf = (res) => res.headers.get('set-cookie')?.split(';')[0] ?? null;
const where = (res) => res.headers.get('location');
const tokenIn = async (res) => /name="token" value="([0-9a-f]{64})"/.exec(await res.text())[1];

test('a reader not signed in is sent to the login page and, signed in, back to where they were going', async () => {
  const { get, post } = await team();
  const sent = await get('/t/board?view=list');
  assert.equal(sent.status, 303);
  assert.equal(where(sent), '/t/login?next=%2Ft%2Fboard%3Fview%3Dlist');
  const page = await get(where(sent));
  assert.equal(page.status, 200);
  assert.match(await page.text(), /name="next" value="\/t\/board\?view=list"/);
  const res = await post('/t/login', { email: 'ada@example.test', password: PASSWORD, next: '/t/board?view=list' });
  assert.equal(res.status, 303);
  assert.equal(where(res), '/t/board?view=list');
  const board = await get('/t/board', cookieOf(res));
  assert.equal(board.status, 200);
  const html = await board.text();
  assert.match(html, /<a href="\/t\/account">Ada &lt;b&gt; &middot; owner<\/a>/);
  assert.equal(where(await get('/t/login', cookieOf(res))), '/t', 'signed in already');
});

test('where a sign-in leads is a path of this tracker, whatever the form says', () => {
  const ok = (v) => nextPath(v, ORIGIN, '/t');
  assert.equal(ok('/t/board?x=1'), '/t/board?x=1');
  for (const v of ['https://evil.example/', '//evil.example/t/', '/\\evil.example', '/other', '/tx', '/t/../other', 'javascript:alert(1)', '/t\n/x', null, '']) assert.equal(ok(v), '/t', String(v));
  assert.equal(nextPath('//evil.example', ORIGIN, ''), '/');
  assert.equal(nextPath('/board', ORIGIN, ''), '/board');
});

test('a session is shown by its browser and system', () => {
  assert.equal(browserOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'), 'Edge on Windows');
  assert.equal(browserOf('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'), 'Safari on iPhone');
  assert.equal(browserOf(null), 'A browser');
});

test('a wrong password and an unknown address are the same page; the sixth failure is told to wait', async () => {
  const { post } = await team();
  const wrong = (email) => post('/t/login', { email, password: 'not the password', next: '/t' });
  const [known, unknown] = [await wrong('ada@example.test'), await wrong('who@example.test')];
  assert.deepEqual([known.status, unknown.status], [401, 401]);
  assert.equal((await known.text()).replaceAll('ada@', 'who@'), await unknown.text());
  assert.equal(known.headers.get('set-cookie'), null);
  for (let i = 1; i < LIMITS.address; i += 1) await wrong('ada@example.test');
  assert.equal((await wrong('ada@example.test')).status, 429);
});

test('a form from another origin, or from none, is refused before anything is read', async () => {
  const { post, db } = await team();
  for (const Origin of ['https://evil.example', 'null', '']) {
    assert.equal((await post('/t/login', { email: 'ada@example.test', password: PASSWORD }, null, { Origin })).status, 403, Origin);
  }
  assert.equal(db.rows("SELECT * FROM auth_events WHERE kind <> 'password_set'").length, 0);
});

test('the pages are not cached, framed or scripted, and the address of one is told to no other site', async () => {
  const { get } = await team();
  const { headers } = await get('/t/login');
  assert.equal(headers.get('cache-control'), 'no-store');
  assert.match(headers.get('content-security-policy'), /default-src 'none'.*form-action 'self'; frame-ancestors 'none'/);
  assert.equal(headers.get('referrer-policy'), 'same-origin');
  assert.equal((await get('/t/logout')).status, 405);
});

test('the account changes the password with the current one and ends the other sessions', async () => {
  const { get, post, enter } = await team();
  const [mine, other] = [await enter(), await enter()];
  const token = await tokenIn(await get('/t/account', mine));
  const change = (over, cookie = mine) => post('/t/account/password', { token, current: PASSWORD, password: NEW, again: NEW, ...over }, cookie);
  assert.equal((await change({ token: 'f'.repeat(64) })).status, 403);
  assert.equal((await change({}, other)).status, 403, "another session's token");
  assert.equal(where(await change({}, null)), '/t/login');
  const say = async (over, status, text) => {
    const res = await change(over);
    assert.equal(res.status, status);
    assert.match(await res.text(), text);
  };
  await say({ current: 'wrong' }, 422, /current password is not/);
  await say({ again: 'something else' }, 422, /not the same/);
  await say({ password: 'short', again: 'short' }, 422, /at least 10/);
  await say({ password: 'leaked leaked leaked', again: 'leaked leaked leaked' }, 422, /leaked ones/);
  assert.equal(where(await change({})), '/t/account?notice=changed');
  assert.equal((await get('/t/account', mine)).status, 200);
  assert.equal((await get('/t/account', other)).status, 303);
  assert.equal(await enter(), null, 'the old password is gone');
  assert.ok(await enter({ password: NEW }));
});

test('sign out ends the session; sign out everywhere else ends the others', async () => {
  const { get, post, enter } = await team();
  const [mine, other] = [await enter(), await enter()];
  const page = await get('/t/account', mine);
  const html = await page.clone().text();
  assert.match(html, /Signed in <span class="count">2/);
  assert.match(html, /Ada &lt;b&gt;/);
  const token = await tokenIn(page);
  assert.equal(where(await post('/t/account/sessions', { token }, mine)), '/t/account?notice=ended');
  assert.equal((await get('/t/account', other)).status, 303);
  const out = await post('/t/logout', { token }, mine);
  assert.equal(where(out), '/t/login?notice=out');
  assert.equal(cookieOf(out), `${SESSION_COOKIE}=`);
  assert.equal((await get('/t/account', mine)).status, 303, 'the cookie kept elsewhere opens nothing');
});

test('a reset: the same answer for any address, a link good once, every session ended, the address proven', async () => {
  const { db, get, post, enter, sent, settle } = await team();
  const before = await enter();
  const [known, unknown] = [await post('/t/forgot', { email: 'ADA@example.test' }), await post('/t/forgot', { email: 'who@example.test' })];
  assert.equal(await known.text(), await unknown.text());
  await settle();
  assert.equal(sent.length, 1);
  const { url, ...mail } = sent[0];
  assert.deepEqual(mail, { kind: 'reset_password', to: 'ada@example.test', name: 'Ada <b>', server: 'batontrack', minutes: 30 });
  const path = url.slice(ORIGIN.length);
  assert.match(path, /^\/t\/reset\/[A-Za-z0-9_-]{43}$/);
  assert.ok(!JSON.stringify(db.rows('SELECT * FROM auth_tokens')).includes(path.split('/').pop()));
  assert.equal((await get(path)).status, 200);
  assert.equal((await get(path)).status, 200, 'a mail scanner that opens it spends nothing');
  assert.equal((await post(path, { password: 'short', again: 'short' })).status, 422);
  assert.equal(where(await post(path, { password: NEW, again: NEW })), '/t/login?notice=saved');
  assert.equal((await post(path, { password: PASSWORD, again: PASSWORD })).status, 410);
  assert.equal((await get(path)).status, 410);
  assert.equal((await get('/t/account', before)).status, 303);
  assert.ok(await enter({ password: NEW }));
  await settle();
  assert.deepEqual(sent.slice(1), [{ kind: 'password_changed', to: 'ada@example.test', name: 'Ada <b>', server: 'batontrack', url: `${ORIGIN}/t/forgot` }]);
  assert.ok(db.rows("SELECT email_verified_at FROM participants WHERE id = 'ada'")[0].email_verified_at);
});

test('a reset link dies with its time, a changed address or a disabled person; a person with no password may use one', async () => {
  const { db, get, post, enter, sent, settle } = await team();
  const link = async () => {
    await post('/t/forgot', { email: 'cy@example.test' });
    await settle();
    return sent.at(-1).url.slice(ORIGIN.length);
  };
  const path = await link();
  const dead = async (off, on) => {
    await db.prepare(off).run();
    assert.equal((await get(path)).status, 410, off);
    await db.prepare(on).run();
    assert.equal((await get(path)).status, 200, on);
  };
  await dead("UPDATE auth_tokens SET expires_at = '2020-01-01T00:00:00Z'", "UPDATE auth_tokens SET expires_at = '2999-01-01T00:00:00Z'");
  await dead("UPDATE participants SET email = 'cyd@example.test' WHERE id = 'cy'", "UPDATE participants SET email = 'cy@example.test' WHERE id = 'cy'");
  await dead("UPDATE participants SET disabled_at = 'x' WHERE id = 'cy'", "UPDATE participants SET disabled_at = NULL WHERE id = 'cy'");
  assert.equal((await post(path, { password: NEW, again: NEW })).status, 303);
  assert.ok(await enter({ email: 'cy@example.test', password: NEW }));
});

test('an address is sent only so many links an hour, and is not told', async () => {
  const { post, sent, settle } = await team();
  for (let i = 0; i < RESET_LIMITS.address + 2; i += 1) assert.equal((await post('/t/forgot', { email: 'ada@example.test' })).status, 200);
  await settle();
  assert.equal(sent.length, RESET_LIMITS.address);
});

test('a mail that fails is not told either; with no mail there is no reset page', async () => {
  const failing = await team({ accounts: { mail: () => async () => { throw new Error('refused'); } } });
  assert.equal((await failing.post('/t/forgot', { email: 'ada@example.test' })).status, 200);
  await failing.settle();
  const none = await team({ mail: false });
  assert.equal((await none.get('/t/forgot')).status, 404);
  assert.match(await (await none.get('/t/login')).text(), /Ask an owner/);
});

test('accounts need pages, and an Access header means nothing to a deployment without Access', async () => {
  assert.throws(() => createWorker({ OAuthProvider: Provider, accounts: true }), /give pages too/);
  const { get } = await team();
  assert.equal((await get('/t/board', null, { 'Cf-Access-Jwt-Assertion': 'a.b.c' })).status, 303);
});

test('a session used after an hour is written, and its cookie set again', async () => {
  const { db, get, enter } = await team();
  const mine = await enter();
  assert.equal((await get('/t/board', mine)).headers.get('set-cookie'), null);
  await db.prepare("UPDATE sessions SET seen_at = '2020-01-01T00:00:00Z'").run();
  const res = await get('/t/board', mine);
  assert.equal(cookieOf(res), mine);
  assert.match(await res.text(), /Ada/);
});

test('Access signs in beside the sessions while the deployment has it, and its person may set their first password', async (t) => {
  const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) };
  const { privateKey, publicKey } = await crypto.subtle.generateKey(RSA, true, ['sign', 'verify']);
  const jwk = { ...(await crypto.subtle.exportKey('jwk', publicKey)), kid: 'k1' };
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => (String(url) === 'https://accounts.access.test/cdn-cgi/access/certs' ? Response.json({ keys: [jwk] }) : real(url));
  t.after(() => { globalThis.fetch = real; });
  const part = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const assertion = async (email) => {
    const head = `${part({ alg: 'RS256', kid: 'k1' })}.${part({ iss: 'https://accounts.access.test', aud: ['aud'], email, exp: Math.floor(Date.now() / 1000) + 600 })}`;
    return `${head}.${Buffer.from(await crypto.subtle.sign(RSA.name, privateKey, new TextEncoder().encode(head))).toString('base64url')}`;
  };
  const { get, post, enter } = await team({ env: { ACCESS_TEAM_DOMAIN: 'accounts.access.test', ACCESS_AUD: 'aud' } });
  assert.equal((await get('/t/board', `CF_Authorization=${await assertion('who@example.test')}`)).status, 303, 'a stranger to the participants');
  const cy = `CF_Authorization=${await assertion('cy@example.test')}`;
  assert.equal((await get('/t/board', cy)).status, 200);
  const page = await get('/t/account', cy);
  assert.match(await page.clone().text(), /You have no password here yet/);
  assert.equal((await post('/t/account/password', { token: await tokenIn(page), password: NEW, again: NEW }, cy)).status, 303);
  const mine = await enter({ email: 'cy@example.test', password: NEW });
  assert.ok(mine);
  assert.match(await (await get('/t/account', cy)).text(), /Current password/);
  assert.match(await (await get('/t/board', mine)).text(), /Cy &middot; member/);
});
