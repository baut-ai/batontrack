# Batontrack: for a coding agent

What the code does not show. What the package is: [README](README.md). What a pull request must carry: [CONTRIBUTING](CONTRIBUTING.md).

## Checks

CI runs these; run them before a push:

```sh
npm test
npm run contract -- --check
npm run schema -- --check
node scripts/check-tokens.mjs
node scripts/check-pr.mjs --body description.md
```

One file's tests: `node --test <file>`. There is nothing to install: the package has no dependencies, and the tests run on Node's own runner and SQLite.

## Rules

- `contract.json` and `docs/schema.md` are generated. After a change to tools, views, answers, exports or migrations, run `npm run contract` and `npm run schema` and commit the result.
- A merge to `main` that changes a packed file publishes to npm, and a published version cannot be taken back. A field, tool or export removed or narrowed makes the release a major: keep it unless the task is to remove it.
- A released migration file is never edited, because databases that already ran it will not run it again. A schema change is a new file, additive where it can be: a tracker in use applies any other kind only when a person names it.
- The repository is public, history included. Keep the names of the people, teams and projects that use the tracker, their hosts and their task keys out of the code, comments, commits and pull requests. Commit from a GitHub noreply address. The Names job checks this against a list only CI has, so a local run cannot clear you; it reads a pull request's description as it stood at the last push, so an edit alone does not turn it green.
- The rules every tracker needs live here; what one team wants is its policy ([the policy](docs/policy.md)), not a special case in the engine.
