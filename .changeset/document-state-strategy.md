---
'@tanstack/cms-core': minor
'@tanstack/cms-api': minor
'@tanstack/cms-ui-react': patch
---

Add document state strategies. Every write now goes through its collection's strategy, which decides what an action does by returning effects (`stage`, `commit`, `publish(revision?)`, `unpublish`, `schedule`, `discard`, `emit`); core applies them in one transaction and writes the audit entry. Set one with `defineCms({ documentState })` or a collection's `documentState`. The built-ins are `reviewStrategy()` (the default, equal to today's flow including `review.autoApprove`) and `directStrategy()` (agent and author writes commit at once). `defineDocumentStateStrategy` types a custom one. Core refuses, with `FORBIDDEN` and an audited `refused` entry, a decision that drops an incoming change, emits a `document.*` event, changes a published document without `publish`, or lets an agent publish when the strategy doesn't grant it. New server exports: `submitWrite`, `documentStateStrategy`, and `actOnDocument(ctx, { collection, id, action })` (the generic door: run any strategy action as an access context), `availableDocumentActions(ctx, collection, id)` and `documentStateLabel(collection, id)`.

Behaviour changes (bug fixes):

- Direct commits (`commitDocument`, saves by publishers, deletes, scheduled publishes) now write an audit entry. Document audit entries carry the strategy `action` (`edit`, `approve`, `reject`, `discard`, `publish`, `import`, …), and `decision` can now also be `discarded` or `refused`.
- `discardDraft` is audited as `discarded` and no longer emits `review.rejected`.
- With `review.autoApprove`, `saveDoc` reports the save as live (`staged: false`, no `pendingId`) instead of `staged: true`.
- `importContent` (`tanstack-cms import`, seeding) is audited and emits `import.document` per document and `import.completed`.
- Events after `approve` (and auto-approval) name the approver as the actor (`reviewer`, `auto-approve`), with the proposer as the new `author` field on the event envelope.
- A coalesced `stageWrite` without an `instruction` keeps the earlier one.
- The review screen labels discarded and refused decisions.
