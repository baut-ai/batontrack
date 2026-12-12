// A person's Access sign-in on neutral participants: the key cache and its
// rotation, the claim rules, and the identity's answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LoginError, accessAssertion, actorFromAccess, checkClaims, readAssertion } from './access.js';

const AUD = 'app-aud';
const EMAIL = 'alice@example.test';
const T0 = 1_800_000_000_000;
const MINUTE = 60 * 1000;
const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) };

const b64url = (bytes) => Buffer.from(bytes).toString('base64url');
const json = (value) => b64url(new TextEncoder().encode(JSON.stringify(value)));

async function newKey(kid) {
  const pair = await crypto.subtle.generateKey(RSA, true, ['sign', 'verify']);
  return { kid, pair, jwk: { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid } };
}

async function assertion(key, team, nowMs, claims = {}) {
  const head = `${json({ alg: 'RS256', kid: key.kid })}.${json({ iss: `https://${team}`, aud: [AUD], email: EMAIL, exp: Math.floor(nowMs / 1000) + 3600, ...claims })}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key.pair.privateKey, new TextEncoder().encode(head));
  return new Request('https://tracker.example.test/oauth/authorize', { headers: { 'Cf-Access-Jwt-Assertion': `${head}.${b64url(new Uint8Array(sig))}` } });
}

// A fetcher serving whatever `served.keys` holds now; `calls` counts the fetches.
function certsFetcher(served) {
  const fetcher = async () => {
    fetcher.calls += 1;
    if (served.fail) return { ok: false, status: 500 };
    return { ok: true, json: async () => ({ keys: served.keys.map((k) => k.jwk) }) };
  };
  fetcher.calls = 0;
  return fetcher;
}

const ALICE = { id: 'alice', type: 'human', level: 'member', name: 'Alice', caption: null };
const BOT = { id: 'bot', type: 'agent', level: 'member', name: 'Bot', caption: null };
const PEOPLE = { [EMAIL]: ALICE, 'bot@example.test': BOT };
const identity = { access: (email) => PEOPLE[email] ?? null, actor: () => null };
const SIGN_IN = { unconfigured: 'not configured here', refused: 'not one of us' };
const envOf = (team) => ({ ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: AUD });
const login = (team, req, now, fetcher, who = identity) => actorFromAccess(req, envOf(team), { identity: who, signIn: SIGN_IN, now, fetcher });

test('a key added after the first fetch verifies once the refetch bound has passed', async () => {
  const team = 'rotation.cloudflareaccess.test';
  const [k1, k2] = [await newKey('k1'), await newKey('k2')];
  const served = { keys: [k1] };
  const fetcher = certsFetcher(served);
  assert.equal(await login(team, await assertion(k1, team, T0), T0, fetcher), 'alice');
  served.keys = [k1, k2];
  const later = T0 + 2 * MINUTE;
  assert.equal(await login(team, await assertion(k2, team, later), later, fetcher), 'alice');
  assert.equal(fetcher.calls, 2);
  assert.equal(await login(team, await assertion(k2, team, later), later, fetcher), 'alice');
  assert.equal(fetcher.calls, 2, 'the known kid is served from the cache');
});

test('an unknown kid refetches at most once a minute per team, and stays 401 after the refetch', async () => {
  const team = 'bounded.cloudflareaccess.test';
  const [k1, stranger] = [await newKey('k1'), await newKey('stranger')];
  const fetcher = certsFetcher({ keys: [k1] });
  await login(team, await assertion(k1, team, T0), T0, fetcher);
  const soon = T0 + 30 * 1000;
  await assert.rejects(login(team, await assertion(stranger, team, soon), soon, fetcher), { status: 401, message: 'assertion signed by an unknown key' });
  assert.equal(fetcher.calls, 1, 'inside the minute there is no refetch');
  const later = T0 + 61 * 1000;
  await assert.rejects(login(team, await assertion(stranger, team, later), later, fetcher), { status: 401, message: 'assertion signed by an unknown key' });
  assert.equal(fetcher.calls, 2, 'a kid absent from the certs is refused after one refetch');
  await assert.rejects(login(team, await assertion(stranger, team, later + 1000), later + 1000, fetcher), { status: 401 });
  assert.equal(fetcher.calls, 2, 'and the refetch is not repeated inside the minute');
});

test('a certs fetch failure is 502, on the first fetch and on a refetch', async () => {
  const team = 'failing.cloudflareaccess.test';
  const [k1, k2] = [await newKey('k1'), await newKey('k2')];
  const served = { keys: [k1], fail: true };
  const fetcher = certsFetcher(served);
  await assert.rejects(login(team, await assertion(k1, team, T0), T0, fetcher), { status: 502 });
  served.fail = false;
  await login(team, await assertion(k1, team, T0), T0, fetcher);
  served.fail = true;
  const later = T0 + 2 * MINUTE;
  await assert.rejects(login(team, await assertion(k2, team, later), later, fetcher), { status: 502 });
});

test('the identity says who: a person it knows signs in, anyone else, an agent or a service token is refused in the policy\'s words', async () => {
  const team = 'who.cloudflareaccess.test';
  const k1 = await newKey('k1');
  const fetcher = certsFetcher({ keys: [k1] });
  assert.equal(await login(team, await assertion(k1, team, T0), T0, fetcher), 'alice');
  for (const claims of [{ email: 'someone@example.test' }, { email: 'bot@example.test' }, { email: undefined, common_name: 'abc.access' }]) {
    await assert.rejects(login(team, await assertion(k1, team, T0, claims), T0, fetcher), { status: 403, message: 'not one of us' });
  }
});

test('with no team, no audience or an identity without access the sign-in is not configured, before the assertion is read', async () => {
  const req = new Request('https://tracker.example.test/oauth/authorize');
  const refused = (env, who) => assert.rejects(actorFromAccess(req, env, { identity: who, signIn: SIGN_IN }), (e) => e instanceof LoginError && e.status === 500 && e.message === 'not configured here');
  await refused({ ACCESS_AUD: AUD }, identity);
  await refused({ ACCESS_TEAM_DOMAIN: 'x.test' }, identity);
  await refused({ ACCESS_TEAM_DOMAIN: 'x.test', ACCESS_AUD: AUD }, { actor: () => null });
  await assert.rejects(actorFromAccess(req, envOf('x.test'), { identity, signIn: SIGN_IN }), { status: 401, message: 'no Access assertion on the request' });
});

test('the assertion is read from the header, else the cookie', () => {
  assert.equal(accessAssertion(new Request('https://x.test/', { headers: { 'Cf-Access-Jwt-Assertion': ' a.b.c ' } })), 'a.b.c');
  assert.equal(accessAssertion(new Request('https://x.test/', { headers: { Cookie: 'x=1; CF_Authorization=d.e.f; y=2' } })), 'd.e.f');
  assert.equal(accessAssertion(new Request('https://x.test/')), null);
});

test('the claim rules: the team, the audience, the window and someone named, each refused by its own reason', () => {
  const now = 1_800_000_000;
  const rules = { team: 't.test', audience: AUD, nowSeconds: now };
  const good = { iss: 'https://t.test', aud: AUD, exp: now + 10, email: ' Alice@Example.TEST ' };
  assert.deepEqual(checkClaims(good, rules), { email: 'alice@example.test', service: false });
  assert.deepEqual(checkClaims({ ...good, email: undefined, common_name: 'ABC.access' }, rules), { email: 'abc.access', service: true });
  const reason = (claims, opts = rules) => { try { checkClaims(claims, opts); return null; } catch (e) { assert.equal(e.status, 403); return e.message; } };
  assert.equal(reason(null), 'malformed assertion');
  assert.equal(reason({ ...good, iss: 'https://other.test' }), 'assertion from another team');
  assert.equal(reason({ ...good, aud: ['x', 'y'] }), 'assertion for another application');
  assert.equal(reason(good, { ...rules, audience: '' }), 'assertion for another application');
  assert.equal(reason({ ...good, exp: now - 61 }), 'assertion expired');
  assert.equal(reason({ ...good, exp: now - 60 }), null, 'a minute of skew');
  assert.equal(reason({ ...good, exp: undefined }), 'assertion expired');
  assert.equal(reason({ ...good, nbf: now + 61 }), 'assertion not yet valid');
  assert.equal(reason({ ...good, email: '', common_name: ' ' }), 'assertion carries no identity');
});

test('an assertion that is no RS256 JWT is refused 401 before any key is fetched', () => {
  const part = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const reason = (token) => { try { readAssertion(token); return null; } catch (e) { assert.equal(e.status, 401); return e.message; } };
  assert.equal(reason('not-a-jwt'), 'malformed assertion');
  assert.equal(reason('a..c'), 'malformed assertion');
  assert.equal(reason(`${part({ alg: 'RS256', kid: 'k' })}.bm90IGpzb24.sig`), 'malformed assertion');
  assert.equal(reason(`${part({ alg: 'HS256', kid: 'k' })}.${part({})}.sig`), 'unsupported assertion algorithm');
  assert.equal(reason(`${part({ alg: 'RS256' })}.${part({})}.sig`), 'unsupported assertion algorithm');
  assert.equal(reason(`${part(null)}.${part({})}.sig`), 'unsupported assertion algorithm');
  assert.equal(reason(`${part({ alg: 'RS256', kid: 'k' })}.${part({})}.sig`), null);
});
