---
'@tanstack/cms-core': minor
'@tanstack/cms-api': minor
'@tanstack/cms-client': minor
'@tanstack/cms-store-postgres': minor
'@tanstack/cms-ui-react': patch
---

Change sets carry the document state strategy's state. A decision's `state` is stored on the document's one coalesced change set with the strategy's `id@version`, upgraded by the strategy's `migrate` when its version moves on; a change set no version can read is stranded and core refuses every decision on it except discarding it (new server export `listStrandedChangeSets`). Audit entries gain `changeSet`, `from` / `to` (the state before and after), `effects` and `reason`, and a decision that only changes the state is audited as the new `transitioned` decision. The review screen's audit trail labels it and the new `staged` decision. Storage migrations add the columns (SQLite/libsql v16, Postgres v8); `StorageOps` gains an optional `findDuePendingPublish` for the scheduler sweep.

Breaking changes (phase 4 bug fixes and rulings):

- Stage-only decisions are audited. An agent proposal, an author's review request or a publisher's draft now writes an audit row (`transitioned` with the built-ins, which store `pending_review` or `draft`; `staged` for a strategy that stores no state). Code that counts audit rows per decision should filter by `decision` or `action`.

- One event vocabulary: the in-process bus (`onCmsEvent`, plugin `onEvent`), webhooks and the `/api/cms/v1/events` stream use the durable names `document.created`, `document.updated`, `document.published`, `document.unpublished` and `document.deleted` (new `CmsContentEvent` type; `CmsEvent.event`, webhook payloads, `x-cms-event` and the client's `CmsLiveEvent` carry them). `document.published` fires only when a document goes live; a save of a live document is `document.updated` and no longer fires `publish`. The short names `publish`, `unpublish`, `delete`, `change` and `update` stay as deprecated aliases (`CmsEventAlias`) until phase 6: webhook `events` lists and the new `onCmsEvent(names, listener)` filter still match them. Default webhooks keep firing for publishes, unpublishes, deletes and updates of a live document. Code that compares `event.event` with a short name, and webhook receivers that read the event name, must switch to the `document.*` names.
- While a document's change set is open, a write from another source (an agent proposal, an author's review request, a publisher's draft) fails with `CONFLICT` and `details: { pendingId, source }` instead of taking it over. Same-source re-saves merge onto it, so an author's second save keeps their earlier staged edits.
- A direct commit that changes other fields rebases an open proposal onto the new revision (its `version` goes up). One that changes a field the proposal changed, or any commit under a staged delete, invalidates it: the change set is deleted, audited as `discarded` with `reason: 'stale'`, and `review.discarded` is emitted with the proposer as `author`. Approving it is then `NOT_FOUND` instead of `CONFLICT`.
- `scheduleDocument` with a future `publishAt` on a published document schedules its open change set and keeps the live version up, instead of unpublishing it until then; the scheduler sweep commits and publishes the change set as `scheduler`. With nothing pending it fails with `BAD_REQUEST`. Strategies get a `schedule` action, and the agent floor also covers scheduling a publish.
