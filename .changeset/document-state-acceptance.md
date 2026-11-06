---
'@tanstack/cms-core': minor
---

The document state strategy acceptance suite ships as `@tanstack/cms-core/document-state/acceptance`: `runDocumentStateAcceptance(name, { database, strategies }, runner)` runs the parallel-approval spec (eleven steps plus core's rules) with an injected test runner and strategies, and the built-in SQLite, libsql and Postgres storages all run it. The XState parallel-approval example in the new "Custom Document State Strategies" docs page passes it. New exports: `stateGraphToMermaid(graph)` (a Mermaid chart of a strategy's `describe()`; the review-queue docs embed the default strategy's) and, from `@tanstack/cms-core/server`, `readChangeSet(collection, id)` (the open change set as its strategy reads it).

Breaking changes:

- Core no longer asks the strategy about a stranded change set. Every action on it except `discard` is refused (`rule: 'stranded'`), and core runs the `discard` itself for a reviewer (`review.decide`, not an agent); a strategy's emits on that discard no longer run. `availableDocumentActions` offers reviewers only **Discard change set** on it, and `documentStateLabel` reads `Stranded`.
- An audit entry's `to` records the state a closing decision returned (for example the final approval's `published`); it was always `null` once the change set closed.
