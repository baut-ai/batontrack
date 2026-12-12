// The package's `/mcp` entry: the tool catalog, the
// definitions an actor lists as the policy words them, the MCP handler, and
// the tool allow-list a policy's tool sets are written over.

export { TOOL_DEFS } from './routes/tools.js';
export { PROTOCOL_VERSION, PROTOCOL_VERSIONS, handleMcp, negotiate, toolsFor } from './routes/mcp.js';
export { TOOL_NAMES, allowedTools, unknownToolText } from './domain/tool-sets.js';
