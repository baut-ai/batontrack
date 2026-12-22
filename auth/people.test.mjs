// An instance's own sign-up and erasure: a person joins and signs in, and
// once erased nothing in the database leads to them but their id.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PASSWORD, team, where } from './accounts-fixture.mjs';
import { erasePerson, joinPerson } from './people.js';

const now = '2027-01-10T10:00:00Z';
const dee = (over = {}) => ({ id: 'v-7k3m9q', name: ' Dee Dunn ', email: 'Dee@Example.test', password: PASSWORD, now, ...over });

test('a person joins with a proved address, and signs in', async () => {
  const { db, enter, get } = await team();
  assert.deepEqual(await joinPerson(db, dee()), { id: 'v-7k3m9q' });
  assert.deepEqual({ ...db.rows("SELECT level, name, email, created_by, email_verified_at FROM participants WHERE id = 'v-7k3m9q'")[0] },
    { level: 'member', name: 'Dee Dunn', email: 'dee@example.test', created_by: 'v-7k3m9q', email_verified_at: now });
  assert.match(await (await get('/t/account', await enter({ email: 'dee@example.test' }))).text(), /Dee Dunn/);
});

test('a taken address or id adds nobody, and an owner is not made here', async () => {
  const { db } = await team();
  await joinPerson(db, dee());
  assert.deepEqual(await joinPerson(db, dee({ id: 'v-other' })), { taken: true });
  assert.deepEqual(await joinPerson(db, dee({ email: 'eve@example.test' })), { taken: true });
  assert.equal(db.rows('SELECT * FROM participants').length, 3);
  await assert.rejects(joinPerson(db, dee({ id: 'v-x', level: 'owner' })), TypeError);
  await assert.rejects(joinPerson(db, dee({ id: 'V X' })), TypeError);
  await assert.rejects(joinPerson(db, dee({ id: 'v-x', name: ' ' })), TypeError);
});

test('the instance\'s own statements stand or fall with the person', async () => {
  const { db } = await team();
  await assert.rejects(joinPerson(db, dee({ also: [db.prepare('INSERT INTO nowhere VALUES (1)')] })));
  assert.equal(db.rows("SELECT * FROM participants WHERE id = 'v-7k3m9q'").length, 0);
  await joinPerson(db, dee());
  await assert.rejects(erasePerson(db, { id: 'v-7k3m9q', now, also: [db.prepare('INSERT INTO nowhere VALUES (1)')] }));
  assert.equal(db.rows("SELECT name FROM participants WHERE id = 'v-7k3m9q'")[0].name, 'Dee Dunn');
});

test('an erased person is out, and no table holds their name, address or its hash', async () => {
  const { db, enter, get, post, settle } = await team();
  await joinPerson(db, dee());
  await post('/t/login', { email: 'dee@example.test', password: 'not this one' });
  await post('/t/forgot', { email: 'dee@example.test' });
  await settle();
  const cookie = await enter({ email: 'dee@example.test' });
  await db.prepare("INSERT INTO invites (hash, level, email, created_by, created_at, expires_at) VALUES ('h', 'member', 'dee@example.test', 'ada', ?, '2999-01-01T00:00:00Z')").bind(now).run();
  const subject = db.rows("SELECT subject FROM auth_events WHERE participant = 'v-7k3m9q' AND subject IS NOT NULL")[0].subject;

  assert.equal(await erasePerson(db, { id: 'v-7k3m9q', now }), true);
  assert.equal(db.rows('SELECT * FROM auth_events WHERE subject = ?', subject).length, 0);
  assert.equal(where(await get('/t/account', cookie)), '/t/login');
  assert.equal(await enter({ email: 'dee@example.test' }), null);
  for (const { name } of db.rows("SELECT name FROM sqlite_master WHERE type = 'table'")) {
    const held = JSON.stringify(db.rows(`SELECT * FROM "${name}"`));
    assert.doesNotMatch(held, /dee/i, name);
    // The sign-in just tried is a stranger's: it names the address's hash again.
    if (name !== 'auth_events') assert.ok(!held.includes(subject), name);
  }
  assert.ok(db.rows("SELECT revoked_at FROM invites WHERE hash = 'h'")[0].revoked_at, 'an invitation for them does not become anyone\'s');
  assert.deepEqual(await joinPerson(db, dee({ id: 'v-again' })), { id: 'v-again' }, 'they may come back');
});

test('an owner, an agent and nobody are not erased', async () => {
  const { db } = await team();
  assert.equal(await erasePerson(db, { id: 'ada', now }), false);
  assert.equal(await erasePerson(db, { id: 'nobody', now }), false);
  assert.equal(db.rows("SELECT name FROM participants WHERE id = 'ada'")[0].name, 'Ada <b>');
});
