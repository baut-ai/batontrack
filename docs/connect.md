---
status: active
audience: public
covers: worker.js, routes/mcp.js, auth/people.js, auth/tokens.js
---

# Connecting a client to a team's tracker

A team's tracker serves MCP at `https://<host><base>/mcp`, where `<base>` is the `basePath` the Worker was built with (empty, or a path such as `/tracker`). Who connects decides how:

- **A person** connects their own client with OAuth. The authorize page signs them in, through Access or with [the tracker's own accounts](#signing-in-with-an-address-and-a-password), and the participants table says whether they may: a participant with that address, not disabled. Each person signs in as themselves.
- **An agent** connects with a bearer token. An owner issues it with `batontrack token issue <agent id>`, which prints it once. The token is sent as `Authorization: Bearer <token>`. Where the tracker lets them ([agent tokens](#signing-in-with-an-address-and-a-password)), people also make tokens for agents that act as them.

A disabled participant or a revoked token stops working from the next request on. A viewer can connect and read; every write is refused with the rule `V5`.

## Claude Code

A person, with OAuth:

```sh
claude mcp add --transport http tracker https://<host><base>/mcp
```

Then run `/mcp` in Claude Code and choose the server to sign in. A browser opens on the tracker's authorize page, where they sign in.

An agent, with its token:

```sh
claude mcp add --transport http tracker https://<host><base>/mcp --header "Authorization: Bearer <token>"
```

Add `--scope project` or `--scope user` to keep the server beyond the current project. Keep a token out of a project's shared `.mcp.json`: write `${TRACKER_TOKEN}` there and set the variable on the agent's machine.

## Claude.ai

A person adds a custom connector with the URL `https://<host><base>/mcp` (Settings, then Connectors, then Add custom connector; on a team or enterprise plan an owner adds it first, under Organization settings). Claude.ai registers itself, then sends the person to the authorize page. A connector signs in a person; it takes no bearer token.

## Codex

In `~/.codex/config.toml`, or a trusted project's `.codex/config.toml`:

```toml
[mcp_servers.tracker]
url = "https://<host><base>/mcp"
scopes = ["tracker"]
```

A person then runs `codex mcp login tracker --scopes tracker` (`--no-browser` on a machine without one) and signs in on the authorize page.

An agent names the environment variable that holds its token:

```toml
[mcp_servers.tracker]
url = "https://<host><base>/mcp"
bearer_token_env_var = "TRACKER_TOKEN"
```

## Any MCP client

The transport is Streamable HTTP: JSON-RPC by POST to `https://<host><base>/mcp`, answered as JSON.

- **Bearer**: send `Authorization: Bearer <token>` on every request.
- **OAuth 2.1**: a request without a token is answered `401` with `WWW-Authenticate` naming the protected resource's metadata. Discovery:
  - `https://<host>/.well-known/oauth-protected-resource<base>/mcp` (RFC 9728), naming the authorization server, the origin itself;
  - `https://<host>/.well-known/oauth-authorization-server` (RFC 8414): the authorize, token and registration endpoints under `<base>/oauth/`.

  The one scope is `tracker`: a client asks for it (`scope=tracker`), which most take from the metadata's `scopes_supported` when the deploy lists it.

  A client registers dynamically (`<base>/oauth/register`) or, when the deploy turns it on, names a Client ID Metadata Document. PKCE with S256 is required, and the token is bound to the resource `https://<host><base>/mcp`.

To try a connection by hand, the MCP Inspector's command line:

```sh
npx @modelcontextprotocol/inspector --cli https://<host><base>/mcp --transport http --header "Authorization: Bearer <token>" --method tools/list
```

## The deploy's options

A team's Worker turns these on in `createWorker` (the `/worker` entry):

| Option | What it does |
| --- | --- |
| `scopes: true` | The metadata lists `scopes_supported: ["tracker"]`, and every `401` carries `scope="tracker"` |
| `clientIdMetadataDocument: true` | Clients may name a Client ID Metadata Document instead of registering. The Worker needs the compatibility flag `global_fetch_strictly_public` |
| `protocolVersions` | `initialize` answers the revision the client asks for when it is listed, else the first. On by default when the Worker takes the default identity (no `identity` given), with all of `['2025-11-25', '2025-06-18', '2025-03-26']`; `null` turns it off |
| `pages: { handleUi, ui }` | The tracker's pages under `<base>`, for a participant Access signs in |
| `accounts: true` or `{ mail, leaked, requireFactor, tokens }` | The tracker's own sign-in, below. Needs `pages` |

## Signing in with an address and a password

With `accounts` the tracker signs its people in itself, on `<base>/login`: a participant of the tables with an address and a password. `<base>/account` changes the password and ends sessions, and `<base>/reset/<secret>` sets a password from a mailed link.

- **Access beside it.** While `ACCESS_TEAM_DOMAIN` is set, a person Access signs in still gets the pages, and may set their first password on `<base>/account`. Unset it once everyone has one.
- **Mail.** `mail: emailSender({ from: { email, name } })`, of the `/worker` entry, sends through a [Cloudflare Email Service](https://developers.cloudflare.com/email-service/) binding:

  ```toml
  [[send_email]]
  name = "EMAIL"
  allowed_sender_addresses = ["tracker@example.com"]
  ```

  The sender's domain is onboarded first (dashboard, Compute, Email Service, Email Sending). Onboarding adds a DMARC record of `p=reject` when the domain has none: check that whatever else sends mail for the domain is signed, or onboard a subdomain. The Workers Free plan sends only to verified addresses.

  `texts: { reset_password: (message) => ({ subject, lines, action }) }` replaces a message's words. Another service is any `(env) => async (message) => ...`, with `message` `{ kind, to, name, server, url, minutes }`. While there is no binding, and without `mail`, there is no reset page, and the login page says to ask an owner.
- **People.** An owner's `<base>/team` page invites by a link (a level, 7 days, one use, unless it says otherwise), mailed when it names an address; adds a person by hand, who gets a link to set their password; changes a level, disables and enables. An owner is invited by address alone. The same from a terminal, which is how the first owner gets a password:

  ```sh
  npx batontrack participant add ada --type human --level owner --name Ada --email ada@example.com --remote
  npx batontrack password link ada --as ada --url https://<host><base> --remote
  npx batontrack invite create --as ada --level member --url https://<host><base> --remote
  ```

- **Passwords** have at least 7 characters, with a capital letter, a small letter and a digit, and are checked against Have I Been Pwned's list; only five digits of a hash are sent there. `leaked: async (password) => 0` turns the check off.
- **A second factor.** A person turns it on in `<base>/account/factor` with an authenticator app, and gets ten recovery codes. It needs a Worker secret, `ACCOUNTS_KEY`, which encrypts the apps' secrets: `openssl rand -base64 32 | npx wrangler secret put ACCOUNTS_KEY`. Keep it: with another key the apps' codes stop working, and people sign in with a recovery code or have an owner reset them. `requireFactor: true`, or a list of levels such as `['owner']`, asks for one: whoever lacks it gets the page to set it up and nothing else.
- **Limits.** Five wrong codes in 15 minutes for a person. Five failures in 15 minutes for an address and 30 for a network address (an IPv6 one counts by its first 64 bits); three reset links an hour for an address.
- **Sessions** last 30 days from their last use. A new password ends all the others, and a disabled person's end at once, with their links: `enable` brings none of them back, from the team page or the terminal.
- **Clients.** The MCP authorize page signs a person in on `<base>/login`, then asks them to let the client in, as before. `<base>/account` lists the clients and disconnects them. A new password, a disable and a reset second factor disconnect them too, within a minute. `participant disable` in a terminal cannot reach the clients' store: they stop at once, but work again after an `enable` in a terminal; an `enable` on the team page disconnects them.
- **Agent tokens.** With `tokens: true` (members and viewers) or a list of levels, a person makes tokens on `<base>/account`, for the current password: ten at most, for 30, 90 or 365 days, each shown once. An agent that holds one acts as that person on MCP, and on REST unless the policy's `opens` says no; it never opens the account pages. A new password, a disable and a second factor an owner resets end them all. This needs the default identity.

### A sign-up of your own

Only an owner adds people, so a public sign-up is the instance's: its pages, its questions, its mail that proves the address. The `/accounts` entry holds what they need:

- `joinPerson(db, { id, name, email, password, now, also })` adds a person with a verified address and a password. The instance picks the `id`; `also` takes its own statements into the same batch. `{ taken: true }` when the address or the id is someone's.
- `erasePerson(db, { id, now, also })` takes a person's data out: name, address, password, sessions, second factor, and what in the log leads to them. The row stays, disabled, because tasks and comments carry its id. Give people who may ask for this ids that say nothing about them. An owner is not erased until they stop being one.
- `passwordProblem`, `leakCount`, `checkPassword`, `sameOrigin`, `authEvent`, `endClients` and a few more are the parts the engine's own pages use.
