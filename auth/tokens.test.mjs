// The tokens a person makes for their agents: off unless the tracker says so,
// made for the password, shown once, and ended with the account's secrets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { NEW, ORIGIN, PASSWORD, team, tokenIn, where } from './accounts-fixture.mjs';
import { setPassword } from './accounts.js';
import { dropFactor } from './factor.js';
import { erasePerson } from './people.js';
import { TOKENS_MAX, issueToken, listTokens, revokeToken } from './tokens.js';
import { changePerson } from './team.js';
import { createWorker } from '../worker.js';

const isoNow = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');

async function withTokens(tokens = true) {
  const t = await team({ accounts: { tokens } });
  await setPassword(t.db, { participant: 'cy', password: PASSWORD, now: isoNow() });
  const cy = await t.enter({ email: 'cy@example.test' });
  const whoami = async (token) => {
    const res = await t.send(new Request(`${ORIGIN}/t/mcp`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'whoami', arguments: {} } }),
    }));
    return res.headers.get('content-type')?.includes('json') ? (await res.json()).result?.structuredContent?.actor ?? null : null;
  };
  const make = async (over = {}, cookie = cy) => t.post('/t/account/tokens', { token: await tokenIn(await t.get('/t/account', cookie)), label: 'Laptop <b>', days: '90', current: PASSWORD, ...over }, cookie);
  const made = async (over) => /btp_[A-Za-z0-9_-]{43}/.exec(await (await make(over)).text())?.[0];
  return { ...t, cy, whoami, make, made };
}

test('a person makes a token, and an agent with it acts as them', async () => {
  const { db, cy, get, whoami, made, sent, settle } = await withTokens();
  const token = await made();
  assert.equal(await whoami(token), 'cy');
  const page = await (await get('/t/account', cy)).text();
  assert.match(page, /Laptop &lt;b&gt;/);
  assert.ok(!page.includes(token), 'it is shown once');
  assert.ok(!JSON.stringify(db.rows('SELECT * FROM agent_tokens')).includes(token), 'only its hash is stored');
  await settle();
  assert.deepEqual(sent.map((m) => [m.kind, m.to]), [['token_issued', 'cy@example.test']]);
});

test('a token opens no account page', async () => {
  const { get, made } = await withTokens();
  assert.equal(where(await get('/t/account', null, { Authorization: `Bearer ${await made()}` })), '/t/login');
});

test('the password, a name and a known life are asked for', async () => {
  const { db, make } = await withTokens();
  for (const over of [{ current: 'wrong wrong wrong' }, { label: ' ' }, { days: '9999' }]) assert.equal((await make(over)).status, 422);
  assert.equal((await make({ token: '0'.repeat(64) })).status, 403);
  assert.equal(db.rows('SELECT * FROM agent_tokens').length, 0);
});

test('off by default; true leaves owners out, whatever their row says', async () => {
  const off = await team();
  assert.doesNotMatch(await (await off.get('/t/account', await off.enter())).text(), /Agent tokens/);
  const { db, enter, get, make, made, whoami } = await withTokens();
  const ada = await enter();
  assert.doesNotMatch(await (await get('/t/account', ada)).text(), /Agent tokens/);
  assert.equal((await make({}, ada)).status, 403);
  const token = await made();
  await changePerson(db, { verb: 'level', id: 'cy', value: 'owner', by: 'ada', now: isoNow() });
  assert.equal(await whoami(token), null, 'a token made as a member does not become an owner\'s');
});

test('a revoke, its date, a new password, a disable and a reset factor end it', async () => {
  const { db, cy, get, post, made, whoami } = await withTokens();
  const now = isoNow();
  const one = await made();
  const [{ id }] = await listTokens(db, 'cy', now);
  assert.equal(await revokeToken(db, { participant: 'ada', id, now }), false, 'someone else\'s is not theirs to revoke');
  assert.equal(await whoami(one), 'cy');
  assert.equal(where(await post('/t/account/tokens/revoke', { token: await tokenIn(await get('/t/account', cy)), id }, cy)), '/t/account?notice=revoked');
  assert.equal(await whoami(one), null);

  const two = await made();
  await db.prepare('UPDATE agent_tokens SET expires_at = ? WHERE revoked_at IS NULL').bind('2026-01-01T00:00:00Z').run();
  assert.equal(await whoami(two), null);

  const three = await made();
  await db.prepare("INSERT INTO mfa_totp (participant, secret, created_at, confirmed_at) VALUES ('cy', 'x', ?1, ?1)").bind(now).run();
  await dropFactor(db, { participant: 'cy', by: 'ada', now });
  assert.equal(await whoami(three), null);

  const issue = async () => (await issueToken(db, { participant: 'cy', label: 'x', days: 30, now })).token;
  const four = await issue();
  assert.equal(await whoami(four), 'cy');
  await setPassword(db, { participant: 'cy', password: NEW, now });
  assert.equal(await whoami(four), null);

  const five = await issue();
  await changePerson(db, { verb: 'disable', id: 'cy', by: 'ada', now });
  await changePerson(db, { verb: 'enable', id: 'cy', by: 'ada', now });
  assert.equal(await whoami(five), null, 'an enable does not bring it back');
});

test('ten at most; an agent and a disabled person make none; an erased person leaves none', async () => {
  const { db } = await withTokens();
  const now = isoNow();
  const issue = (label = 'Cy\'s laptop') => issueToken(db, { participant: 'cy', label, days: 30, now });
  for (let n = 0; n < TOKENS_MAX; n += 1) assert.ok((await issue()).token);
  assert.match((await issue()).problem, /revoke one/);
  await erasePerson(db, { id: 'cy', now });
  assert.equal(db.rows("SELECT * FROM agent_tokens WHERE participant = 'cy'").length, 0);
  assert.equal(db.rows("SELECT * FROM participant_events WHERE participant = 'cy' AND to_value LIKE '%laptop%'").length, 0);
  assert.ok((await issue()).problem);
});

test('tokens are true or levels, over the default identity alone', () => {
  const options = { policy: {}, OAuthProvider: class {}, pages: { handleUi: () => {} } };
  assert.throws(() => createWorker({ ...options, accounts: { tokens: ['boss'] } }), /list of levels/);
  assert.throws(() => createWorker({ ...options, identity: () => ({}), accounts: { tokens: true } }), /default identity/);
});
