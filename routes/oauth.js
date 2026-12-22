/**
 * <basePath>/oauth/authorize: the one page of the OAuth provider the engine
 * serves itself. The person is signed in by the tracker's own session, where
 * it keeps accounts, or by Cloudflare Access in front of the path, whose
 * assertion is verified here (auth/access.js) and resolved by the identity to
 * a participant. The sign-in says who is signing in, not which client asks, and
 * registration is open, so no grant is issued on a GET: it shows the client
 * and its redirect URI, and the grant is completed only by the POST of that
 * page, carrying the confirmation bound to the request and the person's
 * session (auth/consent.js). The grant's props name the participant:
 * { actor: <id> }.
 */
import { LoginError, accessAssertion } from '../auth/access.js';
import { consentPage, consentToken, consentValid } from '../auth/consent.js';

const text = (status, body) => new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });
const page = (body) => new Response(body, {
  status: 200,
  headers: {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    'x-frame-options': 'DENY',
  },
});

/** The provider's reading of an authorize query: { oauthRequest }, or { response } to send back. */
async function parse(request, env, query) {
  try {
    return { oauthRequest: await env.OAUTH_PROVIDER.parseAuthRequest(new Request(`${new URL(request.url).origin}${new URL(request.url).pathname}?${query}`)) };
  } catch (err) {
    if (err && err.redirectTo) return { response: Response.redirect(err.redirectTo, 302) };
    return { response: text(400, `The authorization request is invalid: ${err?.message || err}.`) };
  }
}

async function showConsent(request, env, actor, server, credential) {
  if (!credential) return text(401, 'Sign-in refused: no Access assertion on the request.');
  const query = new URL(request.url).search.slice(1);
  const { oauthRequest, response } = await parse(request, env, query);
  if (response) return response;
  const client = await env.OAUTH_PROVIDER.lookupClient(oauthRequest.clientId);
  if (!client) return text(400, 'The authorization request names an unknown client.');
  const token = await consentToken(credential, query);
  return page(consentPage({ server, actor, client, clientId: oauthRequest.clientId, redirectUri: oauthRequest.redirectUri, scope: oauthRequest.scope, query, token, action: new URL(request.url).pathname }));
}

async function decide(request, env, actor, credential) {
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) return text(403, 'The confirmation came from another origin.');
  let form;
  try {
    form = await request.formData();
  } catch {
    return text(400, 'The confirmation is not a form.');
  }
  const query = String(form.get('query') ?? '');
  if (!credential || !(await consentValid(credential, query, String(form.get('token') ?? '')))) {
    return text(403, 'The confirmation does not match this sign-in. Open the authorization link again.');
  }
  if (form.get('decision') !== 'approve') return text(200, 'Authorization denied. Nothing was granted.');
  const { oauthRequest, response } = await parse(request, env, query);
  if (response) return response;
  const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({
    request: oauthRequest,
    userId: actor,
    metadata: { client: oauthRequest.clientId },
    scope: oauthRequest.scope,
    props: { actor },
  });
  return Response.redirect(redirectTo, 302);
}

/**
 * The authorize page. verify(request, env) answers the participant the
 * request signs in, or throws a LoginError; `server` names the tracker on the
 * page (X7 `tools.server.name`). `credential` is the secret of the person's
 * sign-in the confirmation is bound to: the Access assertion unless given.
 */
export async function handleAuthorize(request, env, { verify, server, credential = accessAssertion(request) }) {
  if (request.method !== 'GET' && request.method !== 'POST') return text(405, 'method not allowed');
  let actor;
  try {
    actor = await verify(request, env);
  } catch (err) {
    if (err instanceof LoginError) return text(err.status, `Sign-in refused: ${err.message}.`);
    throw err;
  }
  return request.method === 'GET' ? showConsent(request, env, actor, server, credential) : decide(request, env, actor, credential);
}
