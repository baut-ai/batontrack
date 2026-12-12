/**
 * POST <basePath>/mcp: Streamable HTTP, JSON-RPC answered as JSON. The actor
 * comes from the connection (an agent's bearer, a person's OAuth grant) and
 * the tool set from the actor (the policy's `tools.setFor`). Hiding a tool is
 * not the boundary: tools/call checks the set before the call. What the
 * server says of itself is the policy's (X7 `tools.server`).
 */
import { isRefusal } from '../domain/refusal.js';
import { allowedTools, unknownToolText } from '../domain/tool-sets.js';
import { DISPATCH, definitionsOf } from './tools.js';
import { serverOf } from '../policy.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
const rpcError = (id, code, message) => json({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
const rpcOk = (id, result) => json({ jsonrpc: '2.0', id, result });

/** The protocol revision answered when initialize names none. */
export const PROTOCOL_VERSION = '2025-06-18';

/** The revisions with the initialize handshake this server speaks, newest first: what an instance may negotiate (createWorker's protocolVersions). */
export const PROTOCOL_VERSIONS = /* @__PURE__ */ Object.freeze(['2025-11-25', '2025-06-18', '2025-03-26']);

/**
 * The revision initialize answers. Without `versions` the one the client
 * asked for, as before; with them, the client's when it is one of them,
 * else the newest of them (the specification's negotiation).
 */
export function negotiate(asked, versions = null) {
  if (!versions) return asked || PROTOCOL_VERSION;
  return versions.includes(asked) ? asked : versions[0];
}

/** The definitions of the tools `actor` holds, as the policy words them. */
export function toolsFor(policy, actor) {
  const allowed = new Set(allowedTools(policy.tools.setFor, actor));
  return definitionsOf(policy).filter((t) => allowed.has(t.name));
}

/** One MCP request for `actor`. deps: { tracker, protocolVersions }, the tracker the policy runs and the revisions negotiated, if any. */
export async function handleMcp(request, actor, { tracker, protocolVersions = null }) {
  if (request.method !== 'POST') return new Response('method not allowed', { status: 405, headers: { allow: 'POST' } });
  let msg;
  try {
    msg = await request.json();
  } catch {
    return rpcError(null, -32700, 'Parse error');
  }
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return rpcError(null, -32600, 'Invalid Request');
  const { id, method, params = {} } = msg;
  if (id === undefined || id === null) return new Response(null, { status: 202 });
  const server = serverOf(tracker.policy);
  if (method === 'initialize') {
    return rpcOk(id, {
      protocolVersion: negotiate(params.protocolVersion, protocolVersions),
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: server.name, version: server.version },
      instructions: server.instructions(actor),
    });
  }
  if (method === 'ping') return rpcOk(id, {});
  if (method === 'tools/list') return rpcOk(id, { tools: toolsFor(tracker.policy, actor) });
  if (method === 'tools/call') {
    const { name, arguments: args = {} } = params;
    if (!tracker.tools(actor).includes(name) || !DISPATCH[name]) {
      return rpcOk(id, { content: [{ type: 'text', text: unknownToolText(name, actor) }], isError: true });
    }
    try {
      const result = await DISPATCH[name](tracker, actor, args || {});
      return rpcOk(id, { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], structuredContent: result });
    } catch (err) {
      if (isRefusal(err)) {
        return rpcOk(id, { content: [{ type: 'text', text: err.mcpText }], structuredContent: err.toJSON(), isError: true });
      }
      return rpcOk(id, { content: [{ type: 'text', text: `Server failure: ${err.message}` }], isError: true });
    }
  }
  return rpcError(id, -32601, `Method not found: ${method}`);
}
