// The team's tracker: the engine's Worker on the team's policy. It serves
// MCP at /mcp, the REST API, OAuth for people's clients and the pages for
// people Cloudflare Access signs in. Its bindings are in wrangler.toml.
import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import { createWorker } from '@batontrack/core/worker';
import { handleUi } from '@batontrack/core/ui';
import { policy } from './policy.js';

const worker = createWorker({ policy, OAuthProvider, scopes: true, pages: { handleUi, ui: {} } });

export default { fetch: worker.fetch };
