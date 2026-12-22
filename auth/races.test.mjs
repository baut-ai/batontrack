// What a request decided before must still hold when it writes: a sign-in, an
// invitation or an owner's form that raced its own revocation does nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { NEW, ORIGIN, PASSWORD, team, tokenIn, where } from './accounts-fixture.mjs';
import { setPassword, signIn } from './accounts.js';
import { finishSignIn } from './factor.js';
import { acceptInvite, addPerson, createInvite, passwordLink, readInvite } from './team.js';

const now = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');

/** `db`, running `meanwhile` once just before the first batch whose SQL matches. */
function interleaved(db, pattern, meanwhile) {
  let due = true;
  return {
    prepare: (sql) => db.prepare(sql),
    batch: async (statements) => {
      if (due && statements.some((s) => pattern.test(s.sql))) {
        due = false;
        await meanwhile();
      }
      return db.batch(statements);
    },
  };
}

/** A form whose body waits for `release()`. */
function held(path, form, cookie) {
  let release;
  const gate = new Promise((go) => { release = go; });
  const body = new ReadableStream({
    async pull(c) {
      await gate;
      c.enqueue(new TextEncoder().encode(new URLSearchParams(form).toString()));
      c.close();
    },
  });
  const request = new Request(`${ORIGIN}${path}`, { method: 'POST', body, duplex: 'half', headers: { Origin: ORIGIN, Cookie: cookie, 'content-type': 'application/x-www-form-urlencoded' } });
  return { request, release };
}

test('a form held open does not outlive the owner who sent it', async () => {
  const t = await team({ mail: false });
  const ada = await t.enter();
  const token = await tokenIn(await t.get('/t/team', ada));
  for (const [path, form] of [['/t/team/add', { name: 'Eve', email: 'eve@example.test', level: 'owner' }], ['/t/team/person', { id: 'cy', do: 'link' }]]) {
    const { request, release } = held(path, { token, ...form }, ada);
    const answer = t.send(request);
    await new Promise((go) => { setTimeout(go, 20); });
    await t.db.prepare("UPDATE participants SET disabled_at = 'x' WHERE id = 'ada'").run();
    release();
    assert.equal(where(await answer), '/t/login', path);
    await t.db.prepare("UPDATE participants SET disabled_at = NULL WHERE id = 'ada'").run();
  }
  assert.equal(t.db.rows('SELECT * FROM participants').length, 2);
  assert.equal(t.db.rows('SELECT * FROM auth_tokens').length, 0);
});

test('an approval held open does not outlive the session: no grant after a password change', async () => {
  const granted = [];
  const OAUTH_PROVIDER = {
    parseAuthRequest: async () => ({ clientId: 'c', redirectUri: 'https://client.example.test/', scope: [] }),
    lookupClient: async () => ({ clientName: 'c' }),
    completeAuthorization: async (g) => { granted.push(g); return { redirectTo: 'https://client.example.test/' }; },
  };
  const t = await team({ env: { OAUTH_PROVIDER } });
  const ada = await t.enter();
  const token = await tokenIn(await t.get('/t/oauth/authorize?client_id=c', ada));
  const { request, release } = held('/t/oauth/authorize', { query: 'client_id=c', token, decision: 'approve' }, ada);
  const answer = t.send(request);
  await new Promise((go) => { setTimeout(go, 20); });
  await setPassword(t.db, { participant: 'ada', password: NEW, now: now() });
  release();
  assert.equal(where(await answer), '/t/login');
  assert.equal(granted.length, 0);
});

test('a sign-in with a password changed while it was checked opens nothing', async () => {
  const { db } = await team();
  const racing = interleaved(db, /INSERT INTO sessions/, () => setPassword(db, { participant: 'ada', password: NEW, now: now() }));
  assert.deepEqual(await signIn(racing, { email: 'ada@example.test', password: PASSWORD, now: now() }), { refused: 'credentials' });
  assert.equal(db.rows('SELECT * FROM sessions').length, 0);
  assert.equal(db.rows("SELECT * FROM auth_events WHERE kind = 'sign_in'").length, 0);
});

test('a second factor passed after its sign-in was ended opens nothing', async () => {
  const { db } = await team();
  await db.prepare("INSERT INTO mfa_totp (participant, secret, created_at, confirmed_at) VALUES ('ada', 'x', 'x', 'x')").run();
  await signIn(db, { email: 'ada@example.test', password: PASSWORD, now: now() });
  const [{ hash }] = db.rows('SELECT hash FROM sessions');
  await setPassword(db, { participant: 'ada', password: NEW, now: now() });
  assert.equal(await finishSignIn(db, { participant: 'ada', pendingHash: hash, now: now() }), null);
  assert.equal(db.rows('SELECT * FROM sessions WHERE revoked_at IS NULL').length, 0);
});

test('an invitation ended while it was taken sets no password, least of all on whoever got the id first', async () => {
  const { db } = await team();
  const { token } = await createInvite(db, { by: 'ada', level: 'viewer', now: now() });
  const invite = await readInvite(db, token, now());
  const racing = interleaved(db, /INSERT INTO participants/, async () => {
    await db.prepare('UPDATE invites SET revoked_at = ?').bind(now()).run();
    assert.equal((await addPerson(db, { by: 'ada', name: 'Dee', email: 'real@example.test', level: 'owner', now: now() })).id, 'dee');
  });
  assert.deepEqual(await acceptInvite(racing, invite, { name: 'Dee', email: 'eve@example.test', password: NEW, now: now() }), { gone: true });
  assert.equal(db.rows("SELECT * FROM passwords WHERE participant = 'dee'").length, 0);
});

test('who is no owner any more adds nobody and makes no link', async () => {
  const { db } = await team();
  await assert.rejects(addPerson(db, { by: 'cy', name: 'Dee', email: 'dee@example.test', level: 'owner', now: now() }), /constraint/i);
  assert.equal(await passwordLink(db, { participant: 'ada', by: 'cy', now: now() }), null);
  assert.equal(db.rows('SELECT * FROM auth_tokens').length, 0);
});
