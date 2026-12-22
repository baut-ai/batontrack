/**
 * A person's confirmation of a client on the authorize page. The sign-in says
 * who is signing in, never which client asks, and registration is open, so a
 * grant is issued only after the person has seen the client and its redirect
 * URI on a page and posted its confirmation. The confirmation is bound to the
 * request and to the person's session without a secret of our own: an HMAC,
 * keyed by the credential of the sign-in, the session's token or the Access
 * assertion (an HttpOnly cookie another origin cannot read), over the
 * authorize query. Only a page that person's session was served can carry a
 * valid one.
 */
const enc = new TextEncoder();
const message = (query) => enc.encode(`oauth-consent\n${query}`);
const hmacKey = (credential) => crypto.subtle.importKey('raw', enc.encode(credential), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);

/** The confirmation for this exact authorize query under this sign-in, hex. */
export async function consentToken(credential, query) {
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(credential), message(query));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** True when token is the confirmation consentToken gives for this session and query. */
export async function consentValid(credential, query, token) {
  if (!/^[0-9a-f]{64}$/.test(token)) return false;
  const sig = Uint8Array.from(token.match(/../g), (h) => parseInt(h, 16));
  return crypto.subtle.verify('HMAC', await hmacKey(credential), sig, message(query));
}

/**
 * The confirmation page: the client as it declared itself, and where the code
 * would go. `server` names the tracker (X7 `tools.server.name`), `actor` the
 * participant the grant acts as.
 */
export function consentPage({ server, actor, client, clientId, redirectUri, scope, query, token, action }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Authorize a client - ${esc(server)}</title>
<style>body{font:16px system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1rem}code{word-break:break-all}button{font:inherit;padding:.5rem 1rem;margin-right:.5rem}</style>
</head><body>
<h1>Authorize this client?</h1>
<p>A client asks for <strong>${esc(actor)} access</strong> to the ${esc(server)} board: it can do anything you can, including closing tasks, clearing flags and changing reviewers.</p>
<dl>
<dt>Name (declared by the client)</dt><dd>${esc(client.clientName || '(none)')}</dd>
<dt>Client id</dt><dd><code>${esc(clientId)}</code></dd>
<dt>Redirect URI (where the code is sent)</dt><dd><code>${esc(redirectUri)}</code></dd>
<dt>Scope</dt><dd>${esc((scope || []).join(' ') || '(none)')}</dd>
</dl>
<p>Approve only if you started this from a client of your own and the redirect URI is its address.</p>
<form method="post" action="${esc(action)}">
<input type="hidden" name="query" value="${esc(query)}">
<input type="hidden" name="token" value="${esc(token)}">
<button type="submit" name="decision" value="approve">Approve</button><button type="submit" name="decision" value="deny">Deny</button>
</form>
</body></html>
`;
}
