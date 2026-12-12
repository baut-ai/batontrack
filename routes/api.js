/**
 * REST under <basePath>/api, for a caller that holds a bearer and no MCP
 * client: POST /tasks, GET /tasks/<key>, POST /tasks/<key>/comments,
 * GET /health; the same shapes and rules as the tools. Which actors may open
 * it is the policy's (X7 `tools.server.opens`), asked before this handler.
 */
import { isRefusal } from '../domain/refusal.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

/** The request's JSON object, or null when the body is not one. */
async function jsonBody(request) {
  try {
    const body = await request.json();
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

/** One REST request under `prefix` for `actor`. deps: { tracker, now }. */
export async function handleApi(request, actor, { tracker, now }, prefix) {
  const path = new URL(request.url).pathname.slice(prefix.length);
  try {
    if (path === '/health' && request.method === 'GET') {
      return json({ ok: true, time: now() });
    }
    if (path === '/tasks' && request.method === 'POST') {
      let body;
      try {
        body = await request.json();
      } catch {
        return json({ error: { rule: 'ARG', name: 'argument', text: 'The body is JSON: task_create\'s arguments.' } }, 400);
      }
      return json(await tracker.create(actor, body || {}), 201);
    }
    const m = /^\/tasks\/([^/]+)$/.exec(path);
    if (m && request.method === 'GET') return json(await tracker.get(actor, { key: decodeURIComponent(m[1]) }));
    // A comment on the task the path names; the key is the path's.
    const c = /^\/tasks\/([^/]+)\/comments$/.exec(path);
    if (c && request.method === 'POST') {
      const body = await jsonBody(request);
      if (!body) return json({ error: { rule: 'ARG', name: 'argument', text: 'The body is a JSON object: { body, dry_run }.' } }, 400);
      return json(await tracker.commentAdd(actor, { ...body, key: decodeURIComponent(c[1]) }), 201);
    }
    return json({ error: 'not found' }, 404);
  } catch (err) {
    if (!isRefusal(err)) throw err;
    const status = err.rule === 'ARG' && err.ruleName === 'unknown-key' ? 404 : 422;
    return json(err.toJSON(), status);
  }
}
