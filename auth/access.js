/**
 * A person's sign-in through Cloudflare Access: the
 * Access assertion a request carries is verified here, by the Worker itself
 * (RS256 under the team's published keys, then the claim rules below: the
 * team domain as issuer, the application's audience, expiry and not-before),
 * and the address it names is handed to the identity (X5 `access(email)`),
 * which answers the person or nobody. Access says who; the identity says
 * whether.
 *
 * The deployment gives ACCESS_TEAM_DOMAIN (the team's host) and ACCESS_AUD
 * (the application's audience tag). An identity without `access` signs in
 * nobody: the sign-in is not configured.
 */

const KEY_TTL_MS = 60 * 60 * 1000;
// A kid missing from the cached keys is the sign of a rotation: the certs are
// fetched again, but for one team at most once in this long.
const REFETCH_MIN_MS = 60 * 1000;
/** Clock drift allowed on exp and nbf, in seconds. */
export const CLOCK_SKEW_SECONDS = 60;
const keyCache = new Map();

export class LoginError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** The Access assertion a request carries (header, else the CF_Authorization cookie), or null. */
export function accessAssertion(request) {
  const header = request.headers.get('Cf-Access-Jwt-Assertion');
  if (header) return header.trim();
  const m = /(?:^|;\s*)CF_Authorization=([^;]+)/.exec(request.headers.get('Cookie') || '');
  return m ? m[1].trim() : null;
}

const B64URL = /^[A-Za-z0-9_-]+$/;

/** base64url to a binary string. */
const unbase64 = (part) => atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '='));

/** The assertion's three parts read: { header, payload, signature, signed }, or a LoginError(401). */
export function readAssertion(token) {
  const parts = String(token ?? '').split('.');
  if (parts.length !== 3 || parts.some((p) => !B64URL.test(p))) throw new LoginError(401, 'malformed assertion');
  let read;
  try {
    read = {
      header: JSON.parse(unbase64(parts[0])),
      payload: JSON.parse(unbase64(parts[1])),
      signature: Uint8Array.from(unbase64(parts[2]), (c) => c.charCodeAt(0)),
      signed: `${parts[0]}.${parts[1]}`,
    };
  } catch {
    throw new LoginError(401, 'malformed assertion');
  }
  if (read.header?.alg !== 'RS256' || !read.header.kid) throw new LoginError(401, 'unsupported assertion algorithm');
  return read;
}

/**
 * The claim rules: the assertion is the team's, for this application, in
 * its validity window, and names someone. Answers { email, service }: the
 * address lower-cased, or a service token's common name with service true.
 * Throws LoginError(403) naming the claim that fails.
 */
export function checkClaims(claims, { team, audience, nowSeconds, skew = CLOCK_SKEW_SECONDS }) {
  if (!claims || typeof claims !== 'object') throw new LoginError(403, 'malformed assertion');
  if (!team || claims.iss !== `https://${team}`) throw new LoginError(403, 'assertion from another team');
  const audiences = [].concat(claims.aud);
  if (!audience || !audiences.includes(audience)) throw new LoginError(403, 'assertion for another application');
  if (typeof claims.exp !== 'number' || claims.exp + skew < nowSeconds) throw new LoginError(403, 'assertion expired');
  if (typeof claims.nbf === 'number' && claims.nbf - skew > nowSeconds) throw new LoginError(403, 'assertion not yet valid');
  const lower = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
  const email = lower(claims.email);
  const commonName = lower(claims.common_name);
  if (!email && !commonName) throw new LoginError(403, 'assertion carries no identity');
  return email ? { email, service: false } : { email: commonName, service: true };
}

async function keysOf(team, now, fetcher, kid) {
  const hit = keyCache.get(team);
  const fresh = hit && now - hit.at < KEY_TTL_MS;
  if (fresh && (hit.keys.has(kid) || now - hit.tried < REFETCH_MIN_MS)) return hit.keys;
  if (hit) hit.tried = now;
  const res = await fetcher(`https://${team}/cdn-cgi/access/certs`);
  if (!res.ok) throw new LoginError(502, 'Access public keys unavailable');
  const keys = new Map();
  for (const jwk of (await res.json()).keys || []) {
    keys.set(jwk.kid, await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']));
  }
  keyCache.set(team, { at: now, tried: now, keys });
  return keys;
}

/**
 * The participant id a request's Access assertion signs in, or a LoginError:
 * 500 when the sign-in is not configured, 401 for no or a broken assertion,
 * 502 when the team's keys cannot be fetched, 403 for a failed claim or an
 * address the identity does not sign in (a service token never signs in a
 * person). signIn holds the texts of the 500 and of that 403
 * (X7 `tools.server.signIn`).
 */
export async function actorFromAccess(request, env, { identity, signIn, now = Date.now(), fetcher = fetch }) {
  const team = env.ACCESS_TEAM_DOMAIN;
  if (!team || !env.ACCESS_AUD || typeof identity?.access !== 'function') throw new LoginError(500, signIn.unconfigured);
  const token = accessAssertion(request);
  if (!token) throw new LoginError(401, 'no Access assertion on the request');
  const read = readAssertion(token);
  const key = (await keysOf(team, now, fetcher, read.header.kid)).get(read.header.kid);
  if (!key) throw new LoginError(401, 'assertion signed by an unknown key');
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, read.signature, new TextEncoder().encode(read.signed));
  if (!ok) throw new LoginError(401, 'assertion signature does not verify');
  const { email, service } = checkClaims(read.payload, { team, audience: env.ACCESS_AUD, nowSeconds: Math.floor(now / 1000) });
  const person = service ? null : await identity.access(email);
  if (!person || person.type !== 'human') throw new LoginError(403, signIn.refused);
  return person.id;
}
