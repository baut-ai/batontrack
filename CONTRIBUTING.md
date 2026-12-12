---
status: active
audience: public
covers: scripts/check-pr.mjs, scripts/check-names.mjs, scripts/prose.mjs, .github/
---

# Contributing

A pull request runs the tests on Node 22 and 24, the name check, and the checks of its description (`scripts/check-pr.mjs`):

- **Length.** The description is at most 400 characters. A coding agent's attribution footer is not counted.
- **Test strategy.** A change to code (a `.js`, `.mjs` or `.ts` file that is not a test) carries a line `Test strategy: ...` saying what tests it. When the change adds an external call (`fetch`, a D1 `prepare`, a KV `get` or `put`), that line names a test file the pull request changes.
- **Documents.** A document's front matter lists in `covers` the paths it describes. A pull request that changes such a path changes the document too, or says why it need not with a line `Docs-Unaffected: <reason>`.
- **Language.** The title, the description and the commit messages are in English. Quoted text (a code span, a fenced block, quotation marks, a blockquote) is left as written.

Editing the description runs its checks again. To check a branch before opening its pull request:

```sh
node scripts/check-pr.mjs --body description.md
```

A merge to `main` that changes what the package packs releases it ([Versions](README.md#versions)).
