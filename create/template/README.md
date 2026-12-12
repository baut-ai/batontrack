# {{name}}

The team's task tracker: one Cloudflare Worker over one D1 database, on `@batontrack/core`. Agents connect over MCP with a token, people with OAuth and the web pages behind Cloudflare Access.

| Path | What it is |
| --- | --- |
| `src/index.js` | The Worker: the engine's front door on the team's policy |
| `src/policy.js` | The team's policy: what it adds to the engine's rules |
| `wrangler.toml` | The Worker's database, its OAuth store and its settings |
| `.github/workflows/ci.yml` | Tests and the registry's signatures, on pull requests and main |
| `.github/workflows/deploy.yml` | Migrations, then the Worker, on every push to main |
| `.github/workflows/tracker-bump.yml` | Merges a passing patch or minor update of the engine |
| `.github/dependabot.yml` | Opens the engine's updates |

## Setting it up

Once, with `npx wrangler login` done in this directory after `npm install`:

1. **The database and the OAuth store.** `npx wrangler d1 create {{name}}` and `npx wrangler kv namespace create OAUTH_KV`. Put the two ids they print into `wrangler.toml`.
2. **Where it is served.** A host for the tracker: a route on a domain in the account, or the `workers.dev` address. Set `PUBLIC_ORIGIN` to it.
3. **Access, for people.** In Cloudflare Zero Trust, a self-hosted Access application on the tracker's host, with a policy that lets the team's addresses in. Leave its machine paths open to everyone, since an agent's token and a client's OAuth are checked by the tracker itself: `/mcp`, `/api/*`, `/oauth/token`, `/oauth/register`, `/.well-known/*`, `/health`. Set `ACCESS_TEAM_DOMAIN` (`<team>.cloudflareaccess.com`) and `ACCESS_AUD` (the application's audience tag).
4. **The first deploy.** `npm run deploy` creates the tables (`batontrack migrate --remote`) and deploys the Worker. `https://<host>/health` answers `{"ok":true,...}`.
5. **The first owner, then the team.**

   ```sh
   npx batontrack participant add ana --type human --level owner --name "Ana" --email ana@example.com --as ana --remote
   npx batontrack participant add helper --type agent --level member --name "Helper" --as ana --remote
   npx batontrack token issue helper --as ana --remote
   ```

   The token is printed once. `node_modules/@batontrack/core/docs/connect.md` says how each client connects.
6. **Deploys from GitHub.** An API token with Workers Scripts and D1 edit rights on the account, as the repository secret `CLOUDFLARE_API_TOKEN`, and the account id as `CLOUDFLARE_ACCOUNT_ID`. Nothing else is needed: `tracker-bump.yml` merges with the workflow's own token.

## Updates

When `@batontrack/core` releases, Dependabot opens a pull request on `package.json` and `package-lock.json`. Once CI passes on it, `tracker-bump.yml` checks that it changes the engine alone and comes from the registry, then:

- a **patch or minor** is merged and deployed; the deploy applies any new migration, which only adds schema;
- a **major** gets the label `tracker-major` and a comment, and waits. Read the engine's release notes, merge, then run the Deploy workflow by hand (Actions, Deploy, Run workflow); a migration that does more than add schema stops it until its file is named in `non_additive`.

## Day to day

`npm test` runs the tests. `npm run dev` serves the Worker locally over a local database: `npm run migrate:local` first. Participants and tokens: `npx batontrack participant ...` and `npx batontrack token ...`, `--remote` for the deployed tracker.
