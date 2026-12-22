// The second factor: codes as RFC 6238 makes them, each taken once, the
// secret unreadable without the Worker's key, and through the pages the
// set-up, a sign-in, a lost phone and a tracker that asks for one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { NEW, ORIGIN, PASSWORD, cookieOf, team, tokenIn, where } from './accounts-fixture.mjs';
import { FACTOR_LIMITS, RECOVERY_CODES, base32, codeAt, confirmFactor, factorKey, openSecret, otpauth, pendingSecret, sealSecret, startFactor, takeCode } from './factor.js';
import { SESSION_COOKIE } from './sessions.js';

const KEY = 'k'.repeat(32);
const env = { ACCOUNTS_KEY: KEY };
const nowStep = () => Math.floor(Date.now() / 30_000);
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');

test('the codes of RFC 6238, appendix B, and the base32 of RFC 4648', async () => {
  const secret = new TextEncoder().encode('12345678901234567890');
  for (const [seconds, code] of [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']]) {
    assert.equal(await codeAt(secret, Math.floor(seconds / 30)), code);
  }
  const b32 = (text) => base32(new TextEncoder().encode(text));
  assert.deepEqual(['f', 'fo', 'foo', 'foob', 'fooba', 'foobar'].map(b32), ['MY', 'MZXQ', 'MZXW6', 'MZXW6YQ', 'MZXW6YTB', 'MZXW6YTBOI']);
  assert.equal(otpauth({ secret: new TextEncoder().encode('foobar'), server: 'a & b', email: 'ada@example.test' }), 'otpauth://totp/a%20%26%20b:ada%40example.test?secret=MZXW6YTBOI&issuer=a%20%26%20b');
});

test('a sealed secret opens for its person and its key alone', async () => {
  const secret = crypto.getRandomValues(new Uint8Array(20));
  const sealed = await sealSecret(secret, { key: KEY, participant: 'ada' });
  assert.deepEqual(await openSecret(sealed, { key: KEY, participant: 'ada' }), secret);
  await assert.rejects(openSecret(sealed, { key: KEY, participant: 'cy' }));
  await assert.rejects(openSecret(sealed, { key: 'x'.repeat(32), participant: 'ada' }));
  assert.notEqual(sealed, await sealSecret(secret, { key: KEY, participant: 'ada' }));
  assert.equal(factorKey({}), null);
  assert.throws(() => factorKey({ ACCOUNTS_KEY: 'short' }), /fewer than 32/);
});

async function withFactor() {
  const { db } = await team();
  const start = 1_800_000_000_000;
  const at = (steps) => iso(start + steps * 30_000);
  await startFactor(db, { participant: 'ada', key: KEY, now: at(0) });
  const secret = await pendingSecret(db, { participant: 'ada', key: KEY, now: at(0) });
  const code = (steps) => codeAt(secret, start / 30_000 + steps);
  const { codes } = await confirmFactor(db, { participant: 'ada', code: await code(0), key: KEY, now: at(0) });
  const take = (given, steps) => takeCode(db, { participant: 'ada', code: given, key: KEY, now: at(steps) });
  return { db, at, code, codes, take };
}

test('a code passes within a step of the clock, once, and never one before the last', async () => {
  const { code, take, db, at } = await withFactor();
  assert.equal(await take(await code(0), 0), 'wrong', 'the set-up spent it');
  assert.equal(await take(await code(3), 5), 'wrong', 'two steps late');
  assert.equal(await take(await code(4), 5), 'ok');
  assert.equal(await take(await code(4), 5), 'wrong');
  assert.equal(await take(await code(6), 5), 'ok', 'a phone a step ahead');
  assert.equal(await take(await code(5), 5), 'wrong', 'one before the last');
  assert.equal(await startFactor(db, { participant: 'ada', key: KEY, now: at(6) }), false, 'one confirmed is not replaced');
});

test('one code sent twice at once passes once; wrong codes are counted at once too', async () => {
  const { code, take } = await withFactor();
  const right = await code(10);
  assert.deepEqual((await Promise.all([take(right, 10), take(right, 10)])).sort(), ['ok', 'wrong']);
  const tries = await Promise.all(Array.from({ length: FACTOR_LIMITS.failures + 1 }, () => take('000000', 11)));
  assert.ok(tries.includes('limited'));
  assert.equal(await take(await code(12), 12), 'limited', 'the right one too');
  assert.equal(await take(await code(50), 50), 'ok', 'after the wait');
});

test('a recovery code passes once however it is typed, and is kept as a hash', async () => {
  const { codes, take, db } = await withFactor();
  assert.equal(new Set(codes).size, RECOVERY_CODES);
  assert.match(codes[0], /^[2-9A-HJKMNP-TV-Z]{4}(-[2-9A-HJKMNP-TV-Z]{4}){2}$/);
  assert.ok(!JSON.stringify(db.rows('SELECT * FROM mfa_recovery_codes')).includes(codes[0].replaceAll('-', '')));
  assert.equal(await take(codes[0].toLowerCase().replaceAll('-', ' '), 1), 'ok');
  assert.equal(await take(codes[0], 1), 'wrong');
  assert.equal(await take(codes[1], 1), 'ok');
});

/** ada with her second factor on, set up through the pages. */
async function setUp(options = {}) {
  const t = await team({ env, ...options });
  const ada = await t.enter();
  const page = () => t.get('/t/account/factor', ada);
  const token = await tokenIn(await page());
  const act = (path, form) => t.post(`/t/account/factor/${path}`, { token, ...form }, ada);
  assert.equal((await act('start', { current: 'wrong' })).status, 422);
  assert.equal(where(await act('start', { current: PASSWORD })), '/t/account/factor');
  const shown = await (await page()).text();
  assert.match(shown, /<svg class="qr"/);
  const secret = await pendingSecret(t.db, { participant: 'ada', key: KEY, now: iso(Date.now()) });
  assert.ok(shown.includes(base32(secret).match(/.{1,4}/g).join(' ')));
  assert.equal((await act('confirm', { code: '000000' })).status, 422);
  const done = await act('confirm', { code: await codeAt(secret, nowStep() - 1) });
  assert.equal(done.status, 200);
  const codes = [...(await done.text()).matchAll(/<li class="key">([^<]+)</g)].map((m) => m[1]);
  assert.equal(codes.length, RECOVERY_CODES);
  return { ...t, ada, act, page, secret, codes };
}

test('with it on, a password alone opens nothing; the code opens a new session and the cookie that waited is dead', async () => {
  const { get, post, secret, sent, settle } = await setUp();
  await settle();
  assert.equal(sent.at(-1).kind, 'factor_on');
  const res = await post('/t/login', { email: 'ada@example.test', password: PASSWORD, next: '/t/board' });
  assert.equal(where(res), '/t/login/code?next=%2Ft%2Fboard');
  assert.match(res.headers.get('set-cookie'), /Max-Age=600;/);
  const waiting = cookieOf(res);
  for (const path of ['/t/board', '/t/account', '/t/team', '/t/account/factor']) assert.match(where(await get(path, waiting)), /^\/t\/login/, path);
  assert.equal(where(await get('/t/login/code')), '/t/login');
  assert.equal((await post('/t/login/code', { code: '000000', next: '/t/board' }, waiting)).status, 401);
  const passed = await post('/t/login/code', { code: await codeAt(secret, nowStep()), next: '/t/board' }, waiting);
  assert.equal(where(passed), '/t/board');
  const mine = cookieOf(passed);
  assert.notEqual(mine, waiting);
  assert.equal((await get('/t/board', mine)).status, 200);
  assert.equal(where(await get('/t/login/code', waiting)), '/t/login');
  assert.ok(mine.startsWith(`${SESSION_COOKIE}=`));
});

test('a reset password does not pass the second factor', async () => {
  const { post, settle, sent } = await setUp();
  await post('/t/forgot', { email: 'ada@example.test' });
  await settle();
  const path = sent.find((m) => m.kind === 'reset_password').url.slice(ORIGIN.length);
  await post(path, { password: NEW, again: NEW });
  assert.match(where(await post('/t/login', { email: 'ada@example.test', password: NEW, next: '/t' })), /^\/t\/login\/code/);
});

test('new recovery codes end the old; turning it off asks for the password and a code', async () => {
  const { act, codes, enter, get } = await setUp();
  const renewed = await (await act('codes', { code: codes[0] })).text();
  const fresh = [...renewed.matchAll(/<li class="key">([^<]+)</g)].map((m) => m[1]);
  assert.equal((await act('off', { current: PASSWORD, code: codes[1] })).status, 422, 'an old code');
  assert.equal((await act('off', { current: 'wrong', code: fresh[0] })).status, 422);
  assert.equal(where(await act('off', { current: PASSWORD, code: fresh[0] })), '/t/account/factor?notice=off');
  assert.equal((await get('/t/board', await enter())).status, 200);
});

test('an owner resets a lost second factor, which signs the person out', async () => {
  const { db, get, post, enter, ada, sent, settle } = await setUp();
  await db.prepare("UPDATE participants SET level = 'owner' WHERE id = 'cy'").run();
  await db.prepare("INSERT INTO passwords (participant, hash, set_at) SELECT 'cy', hash, set_at FROM passwords WHERE participant = 'ada'").run();
  const cy = await enter({ email: 'cy@example.test' });
  const token = await tokenIn(await get('/t/team', cy));
  const reset = (id) => post('/t/team/person', { token, id, do: 'factor' }, cy);
  assert.equal((await reset('nobody')).status, 422);
  await db.prepare("INSERT INTO mfa_totp (participant, secret, created_at, confirmed_at) VALUES ('cy', 'x', 'x', 'x')").run();
  assert.equal((await reset('cy')).status, 422, 'not her own, without a password and a code');
  assert.equal(where(await reset('ada')), '/t/team?notice=saved');
  assert.equal((await get('/t/board', ada)).status, 303);
  assert.equal((await get('/t/board', await enter())).status, 200);
  await settle();
  assert.deepEqual([sent.at(-1).kind, sent.at(-1).to], ['factor_reset', 'ada@example.test']);
});

test('a tracker that asks for one gives whoever lacks it the set-up and nothing else', async () => {
  const t = await team({ env, accounts: { requireFactor: ['owner'] } });
  const ada = await t.enter();
  for (const path of ['/t/board', '/t/account', '/t/team', '/t']) assert.equal(where(await t.get(path, ada)), '/t/account/factor', path);
  assert.match(await (await t.get('/t/account/factor', ada)).text(), /asks you for a second factor/);
  await t.db.prepare("INSERT INTO passwords (participant, hash, set_at) SELECT 'cy', hash, set_at FROM passwords WHERE participant = 'ada'").run();
  assert.equal((await t.get('/t/board', await t.enter({ email: 'cy@example.test' }))).status, 200, 'a member is not asked');
  const on = await setUp({ accounts: { requireFactor: true } });
  assert.equal((await on.get('/t/board', on.ada)).status, 200);
  assert.equal((await on.act('off', { current: PASSWORD, code: on.codes[0] })).status, 403);
});

test('without the key nobody sets one up, and a recovery code still signs in', async () => {
  const t = await team();
  const ada = await t.enter();
  const page = await t.get('/t/account/factor', ada);
  assert.match(await page.clone().text(), /no ACCOUNTS_KEY/);
  assert.equal((await t.post('/t/account/factor/start', { token: await tokenIn(page), current: PASSWORD }, ada)).status, 503);
  const { db, codes } = await setUp();
  assert.equal(await takeCode(db, { participant: 'ada', code: '123456', key: null, now: iso(Date.now()) }), 'wrong');
  assert.equal(await takeCode(db, { participant: 'ada', code: codes[0], key: null, now: iso(Date.now()) }), 'ok');
});
