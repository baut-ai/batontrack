// Passwords, sessions and the sign-in over them: what each refuses, what the
// database keeps, and what a password change ends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeD1 } from '../testing.js';
import { LIMITS, checkPassword, setPassword, signIn } from './accounts.js';
import { ITERATIONS, hashPassword, leakCount, needsRehash, passwordProblem, verifyPassword } from './passwords.js';
import {
  PENDING_MINUTES, SESSION_COOKIE, SESSION_DAYS, clearedCookie, endSession, minutesFrom, newToken, readSession, sessionCookie, sessionToken,
} from './sessions.js';

const NOW = '2026-02-01T09:00:00Z';
const PASSWORD = 'Correct horse battery 1';
const at = (minutes) => minutesFrom(NOW, minutes);
const DAY = 24 * 60;

async function team() {
  const db = new FakeD1();
  const add = (id, type, level, email) => db.prepare('INSERT INTO participants (id, type, level, name, email, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(id, type, level, id.toUpperCase(), email, 'ada', NOW).run();
  await add('ada', 'human', 'owner', 'Ada@example.test');
  await add('cy', 'human', 'member', 'cy@example.test');
  await setPassword(db, { participant: 'ada', password: PASSWORD, now: NOW });
  return db;
}

const enter = (db, over = {}) => signIn(db, { email: 'ada@example.test', password: PASSWORD, source: '192.0.2.1', userAgent: 'test', now: NOW, ...over });
const kinds = (db) => db.rows('SELECT kind FROM auth_events ORDER BY id').map((r) => r.kind);

test('a hash verifies its password alone, never repeats, and names its cost', async () => {
  const [a, b] = [await hashPassword(PASSWORD), await hashPassword(PASSWORD)];
  assert.notEqual(a, b);
  assert.ok(a.startsWith(`pbkdf2-sha256$${ITERATIONS}$`));
  assert.equal(await verifyPassword(PASSWORD, a), true);
  assert.equal(await verifyPassword(`${PASSWORD} `, a), false);
  assert.equal(await verifyPassword(PASSWORD, null), false);
  assert.equal(await verifyPassword(undefined, a), false);
  await assert.rejects(verifyPassword(PASSWORD, 'plain'), /not one this version reads/);
  assert.equal(needsRehash(a), false);
  assert.equal(needsRehash(a.replace(String(ITERATIONS), '50000')), true);
  assert.equal(await verifyPassword('caf\u00e9 caf\u00e9 caf\u00e9', await hashPassword('cafe\u0301 cafe\u0301 cafe\u0301')), true, 'one spelling');
});

test('the hash is PBKDF2-HMAC-SHA256 as others compute it', async () => {
  const { pbkdf2Sync } = await import('node:crypto');
  const [, , salt, key] = (await hashPassword(PASSWORD)).split('$');
  assert.equal(pbkdf2Sync(PASSWORD, Buffer.from(salt, 'base64url'), ITERATIONS, 32, 'sha256').toString('base64url'), key);
});

test('a new password is refused for its length, for being the person, or for a leak', async () => {
  const who = { email: 'ada.lovelace@example.test', name: 'Ada Lovelace' };
  assert.equal(await passwordProblem('Sh0rt!', who), 'short');
  assert.equal(await passwordProblem('Seven7s', who), null);
  assert.equal(await passwordProblem('Пароль7', who), null, 'letters of any alphabet');
  for (const lacking of ['seven7s', 'SEVEN7S', 'SevenUp']) assert.equal(await passwordProblem(lacking, who), 'kinds', lacking);
  assert.equal(await passwordProblem('x1y2'.repeat(51), who), 'long');
  assert.equal(await passwordProblem('ADA.lovelace', who), 'personal');
  assert.equal(await passwordProblem('ada lovelace', who), 'personal');
  assert.equal(await passwordProblem('Aa1Aa1Aa1Aa1', who), 'breached');
  assert.equal(await passwordProblem(PASSWORD, { ...who, leaked: async () => 3 }), 'breached');
  assert.equal(await passwordProblem(PASSWORD, { ...who, leaked: async () => 0 }), null);
  assert.equal(await passwordProblem(undefined, who), 'short');
});

test('the leak check sends five digits of a SHA-1, and a silent service refuses nobody', async () => {
  const asked = [];
  // SHA-1 of "password": 5BAA6 1E4C9B93F3F0682250B6CF8331B7EE68FD8.
  const count = leakCount(async (url) => {
    asked.push(url);
    return new Response('0018A45C4D1DEF81644B54AB7F969B88D65:0\r\n1E4C9B93F3F0682250B6CF8331B7EE68FD8:42\r\n');
  });
  assert.equal(await count('password'), 42);
  assert.deepEqual(asked, ['https://api.pwnedpasswords.com/range/5BAA6']);
  assert.equal(await count(PASSWORD), 0);
  assert.equal(await leakCount(async () => { throw new Error('down'); })('password'), 0);
  assert.equal(await leakCount(async () => new Response('', { status: 503 }))('password'), 0);
});

test('a sign-in opens a session; the database keeps neither the token, the password nor the address tried', async () => {
  const db = await team();
  const { token, pending, participant } = await enter(db, { email: ' ADA@example.test ' });
  assert.deepEqual({ pending, participant }, { pending: false, participant: 'ada' });
  const session = await readSession(db, token, NOW);
  assert.deepEqual(session.participant, { id: 'ada', type: 'human', level: 'owner', name: 'ADA', caption: null });
  const kept = JSON.stringify(['sessions', 'passwords', 'auth_events'].map((t) => db.rows(`SELECT * FROM ${t}`)));
  for (const secret of [token, PASSWORD, 'example.test', '192.0.2.1']) assert.ok(!kept.includes(secret), secret);
  assert.deepEqual(kinds(db), ['password_set', 'sign_in']);
});

test('a wrong password, an unknown address, a person with none set and a disabled one are one answer', async () => {
  const db = await team();
  const no = { refused: 'credentials' };
  assert.deepEqual(await enter(db, { password: 'wrong password' }), no);
  assert.deepEqual(await enter(db, { email: 'nobody@example.test' }), no);
  assert.deepEqual(await enter(db, { email: 'cy@example.test' }), no);
  assert.deepEqual(await enter(db, { email: '' }), no);
  await db.prepare("UPDATE participants SET disabled_at = ? WHERE id = 'ada'").bind(NOW).run();
  assert.deepEqual(await enter(db), no);
  assert.equal(db.rows('SELECT * FROM sessions').length, 0);
});

test('an address takes five failures, attempts at once included, and is let in when the time has passed', async () => {
  const db = await team();
  const tries = await Promise.all(Array.from({ length: LIMITS.address + 3 }, () => enter(db, { password: 'wrong password' })));
  assert.deepEqual(tries.map((t) => t.refused).sort(), [...Array(LIMITS.address).fill('credentials'), ...Array(3).fill('limited')]);
  assert.deepEqual(await enter(db, { now: at(5) }), { refused: 'limited' }, 'the right password too');
  assert.deepEqual(await enter(db, { email: 'nobody@example.test' }), { refused: 'credentials' }, 'another address is not held');
  assert.ok((await enter(db, { now: at(LIMITS.minutes) })).token, 'the refused tries did not prolong it');
});

test('a sign-in clears the failures before it for the address, not for the network it came from', async () => {
  const db = await team();
  for (let i = 0; i < LIMITS.address - 1; i += 1) await enter(db, { password: 'wrong password' });
  assert.ok((await enter(db)).token);
  assert.deepEqual(await enter(db, { password: 'wrong password' }), { refused: 'credentials' });
  assert.ok((await enter(db)).token);
  for (let i = LIMITS.address; i < LIMITS.source; i += 1) await enter(db, { email: `n${i}@example.test` });
  assert.deepEqual(await enter(db), { refused: 'limited' });
  assert.ok((await enter(db, { source: '192.0.2.2' })).token, 'from elsewhere');
});

test('with a second factor confirmed the session is pending: short, never renewed', async () => {
  const db = await team();
  await db.prepare("INSERT INTO mfa_totp (participant, secret, created_at, confirmed_at) VALUES ('ada', 'x', ?, ?)").bind(NOW, NOW).run();
  const { token, pending } = await enter(db);
  assert.equal(pending, true);
  assert.equal((await readSession(db, token, at(PENDING_MINUTES - 1))).pending, true);
  assert.equal(await readSession(db, token, at(PENDING_MINUTES)), null);
  assert.deepEqual(kinds(db), ['password_set', 'password_passed']);
});

test('a session slides with use, written once an hour, and ends unused, revoked or with its person disabled', async () => {
  const db = await team();
  const { token } = await enter(db);
  assert.equal((await readSession(db, token, at(30))).renewed, false);
  assert.equal((await readSession(db, token, at(20 * DAY))).renewed, true);
  assert.ok(await readSession(db, token, at(49 * DAY)));
  assert.equal(await readSession(db, token, at(49 * DAY + SESSION_DAYS * DAY)), null);
  const second = (await enter(db)).token;
  await db.prepare("UPDATE participants SET level = 'viewer' WHERE id = 'ada'").run();
  assert.equal((await readSession(db, second, NOW)).participant.level, 'viewer');
  await db.prepare("UPDATE participants SET disabled_at = ? WHERE id = 'ada'").bind(NOW).run();
  assert.equal(await readSession(db, second, NOW), null);
  await db.prepare("UPDATE participants SET disabled_at = NULL WHERE id = 'ada'").run();
  await endSession(db, second, NOW);
  assert.equal(await readSession(db, second, NOW), null);
  for (const bad of [newToken(), 'short', '', null]) assert.equal(await readSession(db, bad, NOW), null);
});

test('a new password ends every other session and spends the mailed links', async () => {
  const db = await team();
  const [mine, other] = [(await enter(db)).token, (await enter(db)).token];
  await db.prepare("INSERT INTO auth_tokens (hash, participant, purpose, email, created_at, expires_at) VALUES ('h', 'ada', 'reset_password', 'ada@example.test', ?, ?)").bind(NOW, at(30)).run();
  await setPassword(db, { participant: 'ada', password: 'another long one', keep: (await readSession(db, mine, NOW)).hash, now: at(1) });
  assert.ok(await readSession(db, mine, at(2)));
  assert.equal(await readSession(db, other, at(2)), null);
  assert.deepEqual(db.rows('SELECT used_at FROM auth_tokens').map((r) => r.used_at), [at(1)]);
  const check = (participant, password, now = NOW) => checkPassword(db, { participant, password, now });
  assert.equal(await check('ada', 'another long one'), 'ok');
  assert.equal(await check('cy', PASSWORD), 'wrong', 'none set');
  for (let i = 0; i < LIMITS.address; i += 1) assert.equal(await check('ada', PASSWORD), 'wrong');
  assert.equal(await check('ada', 'another long one'), 'limited');
  assert.equal(await check('ada', 'another long one', at(LIMITS.minutes)), 'ok');
});

test('a sign-in with a cheaper hash stores a new one', async () => {
  const db = await team();
  const { pbkdf2Sync } = await import('node:crypto');
  const salt = Buffer.alloc(16, 7);
  const old = `pbkdf2-sha256$1000$${salt.toString('base64url')}$${pbkdf2Sync(PASSWORD, salt, 1000, 32, 'sha256').toString('base64url')}`;
  await db.prepare("UPDATE passwords SET hash = ? WHERE participant = 'ada'").bind(old).run();
  assert.ok((await enter(db)).token);
  assert.equal(needsRehash(db.rows('SELECT hash FROM passwords')[0].hash), false);
  assert.ok((await enter(db)).token);
});

test('the cookie is for this host over HTTPS, out of reach of a script, and is read back exactly', () => {
  const token = newToken();
  const set = sessionCookie(token);
  for (const part of ['Path=/', 'Secure', 'HttpOnly', 'SameSite=Lax', `Max-Age=${SESSION_DAYS * 86400}`]) assert.ok(set.includes(part), part);
  assert.ok(!/Domain/i.test(set));
  assert.ok(sessionCookie(token, { pending: true }).includes(`Max-Age=${PENDING_MINUTES * 60}`));
  assert.ok(clearedCookie().includes('Max-Age=0'));
  const read = (cookie) => sessionToken(new Request('https://tracker.example/', { headers: cookie ? { Cookie: cookie } : {} }));
  assert.equal(read(`a=1; ${SESSION_COOKIE}=${token}; b=2`), token);
  assert.equal(read(`x${SESSION_COOKIE}=${token}`), null);
  assert.equal(read(`${SESSION_COOKIE}=${token}'--`), null);
  assert.equal(read(null), null);
});
