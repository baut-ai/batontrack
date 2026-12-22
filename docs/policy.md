---
status: active
audience: public
covers: policy.js, pipeline.js, batch.js, rules/base.js, rules/projects.js, migrations.js
---

# The policy

`definePolicy({ api, ... })` builds what `createTracker` and `createWorker` take. Every part is optional: a policy of `{ api: POLICY_API }` alone runs the base rules over the participants in the database. The engine refuses at start a policy whose `api` is another major of `POLICY_API`, or a later minor; `/health` then says why.

The operations a policy sees: `task.create`, `task.update`, `task.reviewer`, `task.transition`, `issue.description`, `comment.add`, `comment.ack`, `checklist.set|add|edit|remove`, `link.set|remove`, `epic.create|update|rollover`, `org.create|update`, `project.create|update`; and the reads `issue.get`, `view.query`, `archive.get`, `roadmap.get`, `projects.get`.

## Base rules

| Id | Kind | Rule |
| --- | --- | --- |
| V1 | invariant | Nothing is lost: no issue, comment, ack, event, revision or archive row is deleted; a label, link or checklist item a write removes lives on in its event |
| V2 | invariant | Every change to an issue is an event in the same batch; one to an organization or a project, a row of `project_events` |
| V3 | invariant | The archive is read-only (`A0`) |
| V4 | invariant | A link joins two tasks and closes no cycle |
| V5 | held | A viewer reads only; no policy lets a viewer write |
| B1 | base | A task is created with an assignee and a reviewer, each a human or agent at member or owner level |
| B2 | base | The reviewer is not the assignee |
| B3 | base | Done, either resolution, by the task's reviewer or an owner; an epic's status by an owner |
| B4 | base | Every other write by any member or owner |
| P1 | held | An organization and a project are created and changed by an owner |
| P2 | held | An epic takes its project once and a task stays in it; a blocks link and a rollover chain are in one project |
| P3 | held | A closed project has no open epic |

A policy may replace B2, B3 and B4 with its own rules, and may check B1, B2 or V4 at its own place in its order (`inline`). The invariants, V5 and P1 to P3 always hold. P2 and P3 bind only issues that have a project: a tracker without projects meets none of them. A project's `draft` and `paused` are words for whoever hands work out; the engine reads `closed` alone.

## Extension points

| Id | Point | Form |
| --- | --- | --- |
| X1 | Rules on write | `rules: { args, load, replace: { B2, B3, B4 }, check: [fn], inline: [id] }`. A rule is `(op, state) => void` and throws `Refusal(rule, name, text)`, which every surface returns unchanged |
| X2 | Writes in the same batch | `write(op, state, b)`: `b.add(statement)` on the policy's own tables, or a plain or `OR IGNORE` insert into `labels`, never another engine table; `b.event(e)` and `b.comment(c)` by the caller or a service actor the policy declares; helpers that write an engine row with its event |
| X3 | Own tables and ledger | `migrations: { dir, ledger, tables, adopt }`. A policy's file never creates, alters, drops, indexes, puts a trigger on, updates or deletes an engine table, and never names the engine's ledger; `planMigrations` refuses otherwise. `adopt` names the one file that adopts the engine's baseline on a database that had the tables before the ledger |
| X4 | Fields on full reads | `fields: [{ name, statement(db, ids), shape(rows) }]`: one side statement per chunk in every full read's batch; a name the engine uses refuses the start |
| X5 | Identity | `identity(env)` of `createWorker`: `bearer(token)`, `access(email)`, `actor(id)`, `actors()`, each answering `{ id, type: human \| agent \| service, level, name, caption }` or null. Without one, the participants in the database, read on every request |
| X6 | The pages' host | `ui: { marks, avatar(id), chrome }`: marks a host draws on desk rows, cards, counts and the issue page; `chrome` the actors, labels, time zone, words, key patterns, desk views, base path, way back, head, rules, script, extra nav, the Roadmap page (`roadmap`, on unless `false`) and the verdict store |
| X7 | Vocabulary, surfaces | `labels`; `tools: { setFor, args, text(tool, prop, engineText), server: { name, version, instructions(actor), signIn, opens(actor, surface) }, whoami(actor) }`; `views`; `legacyKeys: { pattern, canonical }`; `actors` |
| X8 | Roadmap label | `roadmap: { label }`, `roadmap` when absent |

The parts and their own parts are listed in `contract.json` (`policy.parts`). A part added is a minor of `POLICY_API`; one removed or changed is a major.

## Migrations

The engine keeps its schema in its own ledger, `batontrack_migrations`, and knows its tables are there by that ledger alone: an empty database gets every file; engine tables without the ledger are refused until a policy's `adopt` file records the baseline. A file that only adds schema (`CREATE TABLE`, `CREATE INDEX`, `ALTER TABLE ... ADD COLUMN`) is additive and applied by a deploy; anything else waits for a person. `classifyMigration` says which.
