/**
 * Passwords: how one is hashed, checked and refused. Pure of the database
 * (auth/accounts.js stores what is made here).
 *
 * A hash is text that names its own parameters,
 * `pbkdf2-sha256$<iterations>$<salt>$<key>` (base64url), so the cost can rise
 * later: an older hash still verifies, `needsRehash` says it is behind, and
 * the next sign-in stores a new one. PBKDF2 is what WebCrypto has, and
 * 100 000 iterations is the most a Worker's runtime allows in one call.
 */
export const ITERATIONS = 100_000;
/** Length in characters. The top bounds the work a stranger can ask for. */
export const PASSWORD_MIN = 7;
export const PASSWORD_MAX = 200;
/** What a new password holds at least one of, in any alphabet. One set under an older rule still signs in. */
const KINDS = [/\p{Lu}/u, /\p{Ll}/u, /\p{Nd}/u];

const SALT_BYTES = 16;
const KEY_BYTES = 32;
const HASH = /^pbkdf2-sha256\$([1-9]\d{0,5})\$([A-Za-z0-9_-]{22})\$([A-Za-z0-9_-]{43})$/;

export const base64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unbase64url = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/** One spelling of a password: the same characters typed on two keyboards are the same bytes. */
const normal = (password) => String(password).normalize('NFKC');

async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(normal(password)), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, KEY_BYTES * 8));
}

/** Whether two byte strings are equal, in a time that does not say where they differ. */
export function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** A password's hash, under a salt of its own. */
export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  return `pbkdf2-sha256$${ITERATIONS}$${base64url(salt)}$${base64url(await derive(password, salt, ITERATIONS))}`;
}

// What a sign-in with no stored hash is checked against: it costs what a real
// check costs, so the time of the answer does not say whether an account is there.
const NOBODY = `pbkdf2-sha256$${ITERATIONS}$${'A'.repeat(22)}$${'A'.repeat(43)}`;

/** Whether `password` is the one `hash` was made from. With no hash, false, after the same work. */
export async function verifyPassword(password, hash) {
  if (typeof password !== 'string' || [...password].length > PASSWORD_MAX) return false;
  const read = HASH.exec(hash ?? NOBODY);
  if (!read) throw new Error('a stored password hash is not one this version reads');
  const same = sameBytes(await derive(password, unbase64url(read[2]), Number(read[1])), unbase64url(read[3]));
  return same && Boolean(hash);
}

/** Whether a hash was made at a lower cost than today's. */
export const needsRehash = (hash) => Number(HASH.exec(hash)?.[1] ?? 0) < ITERATIONS;

/**
 * Why a new password is refused, or null: 'short', 'long', 'personal' (it is
 * the person's address or name), 'kinds' (no capital letter, no small one or
 * no digit) or 'breached' (it is in a public leak).
 * `leaked(password)` answers how often a leak holds it; left out, that is not
 * asked.
 */
export async function passwordProblem(password, { email = '', name = '', leaked } = {}) {
  const value = normal(password ?? '');
  const length = [...value].length;
  if (length < PASSWORD_MIN) return 'short';
  if (length > PASSWORD_MAX) return 'long';
  const lower = value.toLowerCase();
  if ([email, email.split('@')[0], name].some((own) => own && own.toLowerCase() === lower)) return 'personal';
  if (!KINDS.every((kind) => kind.test(value))) return 'kinds';
  if (new Set(lower).size < 4) return 'breached';
  return leaked && (await leaked(value)) > 0 ? 'breached' : null;
}

/**
 * How often a password appears in the Have I Been Pwned lists. Only the first
 * five hex digits of its SHA-1 leave the Worker, and the answer is padded, so
 * neither the service nor the wire learns the password. A service that does
 * not answer in time refuses nobody: 0.
 */
export const leakCount = (fetcher = fetch, { timeoutMs = 2000 } = {}) => async (password) => {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(password)));
  const hex = [...digest].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  try {
    const res = await fetcher(`https://api.pwnedpasswords.com/range/${hex.slice(0, 5)}`, { headers: { 'Add-Padding': 'true' }, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return 0;
    for (const line of (await res.text()).split('\n')) {
      const [suffix, count] = line.trim().split(':');
      if (suffix === hex.slice(5)) return Number(count) || 0;
    }
  } catch { /* unreachable or slow: the other rules still hold */ }
  return 0;
};
