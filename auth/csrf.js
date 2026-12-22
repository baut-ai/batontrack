/**
 * What a form of the account pages must carry: it came from this origin, and,
 * for a person signed in, a token only a page served to that sign-in holds.
 * The token is an HMAC keyed by the credential the browser carries in an
 * HttpOnly cookie, so nothing is stored.
 */
const enc = new TextEncoder();
const keyOf = (credential) => crypto.subtle.importKey('raw', enc.encode(credential), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
const message = enc.encode('batontrack-form');

/** The token of a sign-in's forms, hex. */
export async function formToken(credential) {
  const sig = await crypto.subtle.sign('HMAC', await keyOf(credential), message);
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Whether `token` is formToken's for this credential. */
export async function formTokenValid(credential, token) {
  if (!credential || !/^[0-9a-f]{64}$/.test(token ?? '')) return false;
  return crypto.subtle.verify('HMAC', await keyOf(credential), Uint8Array.from(token.match(/../g), (h) => parseInt(h, 16)), message);
}

/** Whether a post came from a page of this origin. Every browser says so on a form's post; one that says nothing is refused. */
export const sameOrigin = (request) => request.headers.get('Origin') === new URL(request.url).origin;
