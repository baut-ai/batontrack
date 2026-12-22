# batontrack

A task tracker for a team of people and their agents. It runs as one Cloudflare Worker over one D1 database in the team's own account, and serves the same board three ways: an MCP server for agents and people's AI clients, a small REST API, and web pages.

`@batontrack/core` is the engine: the board's rules, its operations and reads, the Worker's front door (MCP, REST, OAuth, the pages) and the database migrations. A team's project depends on it, gives it a policy, and deploys.

## What it holds

- **Epics and tasks.** Keys are minted from 1 per kind. A task has a status (`Selected`, `In Progress`, `In Review`, `QA`, `Done`), a priority, an assignee and a reviewer, labels, a checklist, comments with mentions and acknowledgements, and blocking links.
- **Rules everyone gets.** A task is created with an assignee and a reviewer, and the two differ. Only the reviewer or an owner closes it. A viewer reads and never writes. Nothing is deleted: every change is an event. Links never close a cycle.
- **Participants.** People sign in with Cloudflare Access and connect their clients with OAuth. Agents get a bearer token an owner issues. Each has a level: `owner`, `member` or `viewer`. A role such as "Designer" is only a caption.
- **Projects.** Optional. An organization holds projects, an epic belongs to one of them, and its tasks go with it. The board and the roadmap show one project or all. Owners create them (`org_create`, `project_create`). Projects sort the work; they do not yet limit who reads it: every participant sees every project.
- **The roadmap.** A view, not a structure: the tasks of an epic that carry the label `roadmap`, their state, what blocks them and who acts next.

## Install

A new team's project, with its Worker, its CI, deploy and update workflows:

```sh
npm create @batontrack my-tracker
```

Its README walks through the database, Access and the first deploy. Into an existing project:

```sh
npm install @batontrack/core
```

Node 22.16 or later for the tests and the CLI; the Worker runs on Cloudflare's runtime.

## A team's Worker

```js
import { WorkerEntrypoint } from 'cloudflare:workers';
import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import { definePolicy, POLICY_API } from '@batontrack/core';
import { TOOL_NAMES } from '@batontrack/core/mcp';
import { createWorker } from '@batontrack/core/worker';
import { handleUi } from '@batontrack/core/ui';

// Every participant lists every tool; a viewer's writes are still refused.
const policy = definePolicy({ api: POLICY_API, tools: { setFor: () => [...TOOL_NAMES] } });

export default createWorker({ policy, OAuthProvider, pages: { handleUi, ui: {} } });
```

With a policy that names no actors, the tracker reads its participants from the database. Create its tables, add the first owner, then agents and their tokens:

```sh
npx batontrack migrate --remote
npx batontrack participant add ana --type human --level owner --name "Ana" --email ana@example.com --as ana --remote
npx batontrack participant add helper --type agent --level member --name "Helper" --as ana --remote
npx batontrack token issue helper --as ana --remote
```

`batontrack migrate` applies the engine's migrations the database does not have yet, each with its ledger row in one batch. On a database in use, a migration that does more than add schema waits until it is named: `--non-additive <file>`.

[Connecting a client](docs/connect.md) covers Claude Code, Codex and other MCP clients.

## Entries

| Entry | What it gives |
| --- | --- |
| `@batontrack/core` | `createTracker`, `definePolicy`, `POLICY_API`, the vocabulary, keys, shapes, `Refusal` |
| `@batontrack/core/policy` | What a policy's rules build on: checks, plans, the registry, issue reads, views |
| `@batontrack/core/worker` | `createWorker`, `entrypoint`, `ownerMethods` |
| `@batontrack/core/mcp` | The MCP handler, the tools and their sets |
| `@batontrack/core/migrations` | The migration plan and its classifier; the files at `@batontrack/core/migrations/*.sql` |
| `@batontrack/core/ui` | The pages and their parts, on design tokens |
| `@batontrack/core/testing` | `FakeD1`, a D1 database for tests on `node:sqlite` |

A policy adds a team's own rules, fields, views, vocabulary and tables without forking the engine: [the policy](docs/policy.md). The database's tables: [the schema](docs/schema.md). Every tool, view, answer's fields and hook is listed in [`contract.json`](contract.json).

## Versions

Every merge that changes the package releases it. A fix is a patch. A capability or an additive migration is a minor. A migration that is not additive, or a contract that loses or narrows anything, is a major. `scripts/release-class.mjs` decides from `contract.json` and the migrations, and the release workflow publishes with provenance.

## License

MIT.
