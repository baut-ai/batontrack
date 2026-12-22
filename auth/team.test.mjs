// The team page and the invitations: who may use them, what a link makes and
// how often, and what a disable takes away.
import test from 'node:test';
import assert from 'node:assert/strict';
import { NEW, ORIGIN, team, tokenIn, where } from './accounts-fixture.mjs';
import { acceptInvite, createInvite, freeId, inviteProblem, readInvite } from './team.js';

/** ada at her team page: act(path, form) posts there with her token. */
async function atWork(options) {
  const t = await team(options);
  const ada = await t.enter();
  const token = await tokenIn(await t.get('/t/team', ada));
  return { ...t, ada, act: (path, form) => t.post(`/t/team/${path}`, { token, ...form }, ada) };
}
const linkOn = async (res) => /readonly value="(https:[^"]+)"/.exec(await res.text())[1].slice(ORIGIN.length);
const person = (over = {}) => ({ name: 'Dee Dunn', email: 'dee@example.test', password: NEW, again: NEW, ...over });

test('the team page is an owner\'s, and in the nav for an owner alone', async () => {
  const { db, get, post, enter, ada } = await atWork();
  assert.match(await (await get('/t/board', ada)).text(), /<a href="\/t\/team">Team<\/a>/);
  await db.prepare("INSERT INTO passwords (participant, hash, set_at) SELECT 'cy', hash, set_at FROM passwords WHERE participant = 'ada'").run();
  const cy = await enter({ email: 'cy@example.test' });
  assert.doesNotMatch(await (await get('/t/board', cy)).text(), /\/t\/team/);
  assert.equal((await get('/t/team', cy)).status, 403);
  const token = await tokenIn(await get('/t/account', cy));
  assert.equal((await post('/t/team/person', { token, id: 'cy', do: 'level', level: 'owner' }, cy)).status, 403);
  assert.equal(where(await get('/t/team')), '/t/login');
  assert.equal((await post('/t/team/invite', { level: 'member' }, ada)).status, 403, 'no form token');
});

test('a link makes as many people as it says, at its level, who then sign in', async () => {
  const { db, act, get, post, enter } = await atWork();
  const made = await act('invite', { level: 'viewer', uses: '2', days: '3' });
  assert.equal(made.status, 200);
  const path = await linkOn(made);
  assert.ok(!JSON.stringify(db.rows('SELECT * FROM invites')).includes(path.split('/').pop()));
  assert.match(await (await get(path)).text(), /Ada &lt;b&gt; invites you as a <b>viewer<\/b>/);
  assert.equal((await post(path, person({ again: 'x' }))).status, 422);
  assert.equal((await post(path, person({ email: 'cy@example.test' }))).status, 422, 'taken');
  assert.equal((await post(path, person({ level: 'owner' }))).status, 303);
  assert.equal((await post(path, person({ email: 'dee2@example.test' }))).status, 303);
  assert.equal((await post(path, person({ email: 'dee3@example.test' }))).status, 410);
  assert.deepEqual(db.rows("SELECT id, level, created_by, email_verified_at FROM participants WHERE id LIKE 'dee%' ORDER BY id").map((r) => ({ ...r })), [
    { id: 'dee', level: 'viewer', created_by: 'ada', email_verified_at: null }, { id: 'deea', level: 'viewer', created_by: 'ada', email_verified_at: null },
  ]);
  assert.deepEqual(db.rows("SELECT kind, participant, to_value FROM participant_events").map((r) => r.participant), ['dee', 'deea']);
  const dee = await enter({ email: 'dee@example.test', password: NEW });
  assert.match(await (await get('/t/board', dee)).text(), /Dee Dunn &middot; viewer/);
});

test('two people taking the last use at once: one gets it, and nothing of the other stays', async () => {
  const { db } = await team();
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const { token } = await createInvite(db, { by: 'ada', level: 'member', now });
  const invite = await readInvite(db, token, now);
  const got = await Promise.all(['dee', 'eve'].map((n) => acceptInvite(db, invite, { name: n, email: `${n}@example.test`, password: NEW, now })));
  assert.equal(got.filter((g) => g.id).length, 1);
  assert.equal(got.filter((g) => g.gone).length, 1);
  assert.equal(db.rows('SELECT * FROM participants').length, 3);
  assert.equal(db.rows('SELECT * FROM passwords').length, 2);
});

test('an invitation for an address is mailed, is for it alone, and proves it', async () => {
  const { db, act, post, sent } = await atWork();
  assert.equal(where(await act('invite', { level: 'owner', email: 'Dee@Example.test' })), '/t/team?notice=invited');
  assert.equal(sent[0].kind, 'invited');
  assert.equal(sent[0].to, 'Dee@Example.test');
  const path = sent[0].url.slice(ORIGIN.length);
  assert.equal((await post(path, person({ email: 'eve@example.test' }))).status, 303);
  const [dee] = db.rows("SELECT email, level, email_verified_at FROM participants WHERE id = 'dee'");
  assert.deepEqual([dee.email, dee.level, Boolean(dee.email_verified_at)], ['dee@example.test', 'owner', true]);
});

test('what an invitation may ask for', () => {
  const problem = (over) => inviteProblem({ level: 'member', ...over });
  assert.equal(problem({}), null);
  assert.match(problem({ level: 'root' }), /level/);
  assert.match(problem({ level: 'owner' }), /by address/);
  assert.match(problem({ email: 'a b@c' }), /not an address/);
  assert.match(problem({ email: 'a@example.test', uses: 2 }), /once/);
  for (const n of [0, 101, 1.5, NaN]) assert.match(problem({ uses: n }), /times/, String(n));
  for (const n of [0, 91, NaN]) assert.match(problem({ days: n }), /days/, String(n));
});

test('an invitation ends when an owner ends it, with its time, and with the owner who made it', async () => {
  const { db, act, get } = await atWork();
  const path = await linkOn(await act('invite', { level: 'member' }));
  const status = async () => (await get(path)).status;
  for (const [off, on] of [
    ["UPDATE participants SET disabled_at = 'x' WHERE id = 'ada'", "UPDATE participants SET disabled_at = NULL WHERE id = 'ada'"],
    ["UPDATE participants SET level = 'member' WHERE id = 'ada'", "UPDATE participants SET level = 'owner' WHERE id = 'ada'"],
    ["UPDATE invites SET expires_at = '2020-01-01T00:00:00Z'", "UPDATE invites SET expires_at = '2999-01-01T00:00:00Z'"],
  ]) {
    await db.prepare(off).run();
    assert.equal(await status(), 410, off);
    await db.prepare(on).run();
    assert.equal(await status(), 200, on);
  }
  assert.equal(where(await act('revoke', { id: String(db.rows('SELECT id FROM invites')[0].id) })), '/t/team?notice=revoked');
  assert.equal(await status(), 410);
});

test('a person added by hand gets a link: mailed, or shown to the owner when mail did not carry it', async () => {
  const mailed = await atWork();
  assert.equal(where(await mailed.act('add', { name: 'Dee', email: 'dee@example.test', level: 'member' })), '/t/team?notice=mailed');
  assert.deepEqual([mailed.sent[0].kind, mailed.sent[0].minutes], ['set_password', 4320]);
  assert.equal((await mailed.act('add', { name: 'Dee', email: 'DEE@example.test', level: 'member' })).status, 422);
  for (const options of [{ mail: false }, { accounts: { mail: () => async () => { throw new Error('down'); } } }]) {
    const { act, get, post, enter } = await atWork(options);
    const path = await linkOn(await act('add', { name: 'Dee', email: 'dee@example.test', level: 'member' }));
    assert.match(await (await get(path)).text(), /Set your password/);
    assert.equal((await post(path, { password: NEW, again: NEW })).status, 303);
    assert.ok(await enter({ email: 'dee@example.test', password: NEW }));
  }
});

test('a disable signs the person out for good; the last owner stays; a new link spends the one before', async () => {
  const { db, act, get, enter, ada, sent } = await atWork();
  await act('person', { id: 'cy', do: 'link' });
  await act('person', { id: 'cy', do: 'link' });
  const [first, second] = sent.map((m) => m.url.slice(ORIGIN.length));
  assert.deepEqual([(await get(first)).status, (await get(second)).status], [410, 200]);
  await db.prepare("INSERT INTO passwords (participant, hash, set_at) SELECT 'cy', hash, set_at FROM passwords WHERE participant = 'ada'").run();
  const cy = await enter({ email: 'cy@example.test' });
  assert.equal((await get('/t/board', cy)).status, 200);
  assert.equal(where(await act('person', { id: 'cy', do: 'disable' })), '/t/team?notice=saved');
  assert.equal((await get('/t/board', cy)).status, 303);
  await act('person', { id: 'cy', do: 'enable' });
  assert.equal((await get('/t/board', cy)).status, 303, 'an old session does not come back');
  assert.equal((await get(second)).status, 410);
  assert.ok(await enter({ email: 'cy@example.test' }));
  for (const change of [{ do: 'disable' }, { do: 'level', level: 'member' }]) {
    const res = await act('person', { id: 'ada', ...change });
    assert.equal(res.status, 422);
    assert.match(await res.text(), /last enabled owner/);
  }
  assert.equal((await act('person', { id: "cy' OR 1=1 --", do: 'disable' })).status, 422);
  assert.equal((await get('/t/team', ada)).status, 200);
});

test('a new id is letters, free in the tables and in the instance\'s own identity', async () => {
  const id = (name, email, ...has) => freeId({ name, email }, async (x) => has.includes(x));
  assert.equal(await id('José Álvarez', 'j@example.test'), 'jose');
  assert.equal(await id('Иван', 'ivan.p7@example.test'), 'ivanp');
  assert.equal(await id('李', '7@example.test'), 'person');
  assert.equal(await id('Dev', 'd@example.test', 'dev'), 'deva');
  const many = ['ada', ...Array.from({ length: 26 }, (_, i) => `ada${String.fromCharCode(97 + i)}`)];
  assert.equal(await id('Ada', 'a@example.test', ...many), 'adaaa');
});
