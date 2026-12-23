---
title: Review Queue & Drafts
id: review-queue
order: 3
description: "How TanStack CMS stages author and agent writes in a review queue, keeps drafts of published documents, guards saves with optimistic concurrency, and records revisions and an audit trail."
keywords:
  - tanstack cms
  - review queue
  - drafts
  - governance
  - stageWrite
  - approve
  - reject
  - revisions
  - optimistic concurrency
  - audit trail
---

TanStack CMS has one workflow for every kind of change, whether a person or an agent makes it:

- **Unpublished documents** are saved directly by anyone who may publish.
- **Published documents** get a **draft**: the live version stays as it is until someone publishes the changes.
- **Authors and agents** never commit. Their changes are **staged** in the review queue at `/review`, where a reviewer approves or rejects them.

A change moves through the default flow's states: **Draft** (a publisher's private working copy), **Pending Review** (a staged proposal), **Approved** (a reviewer approved it; it waits for a publisher) and **Published**. A reviewer who may also publish approves and publishes in one step, so **Approved** only appears when reviewing and publishing are separate roles.

Every commit records a **revision**, and every decision (a direct save, an approval, a rejection, a discarded draft, a scheduled publish, an import) lands in the **audit trail**.

Pending proposals have a monotonically increasing `version`. Send the version shown to the reviewer as `expectedVersion` when calling `approveChange` or `rejectChange`; the built-in review screen does this automatically. A rejected, replaced or already decided proposal conflicts even with `force: true`. `force` overrides a stale live revision, while `forceDelete` separately opts into deleting referenced content and records a forced deletion in revision history.

Editing reads expose `pendingVersion`. Pass it as `expectedPendingVersion` to `save` (use `0` when there is no pending copy) to detect another editor changing a draft/proposal. The built-in editor reads both versions from `getDocEditorMeta`'s `state` and sends them with `save` as `expectedRevision` and `expectedPendingVersion`.

## Who Commits, Who Drafts, Who Is Reviewed

When someone saves in the editor (the `save` operation), the outcome depends on whether they may publish in that collection (the `content.publish` permission plus the collection's `access.publish` rule):

| Saver | Document is unpublished or new | Document is published |
| --- | --- | --- |
| Can publish (`editor`, `admin`) | Committed immediately | Saved as a **draft**; live version unchanged |
| Can publish, with **Publish changes** (`save({ publish: true })`) | Committed | Committed; the draft is folded in and goes live |
| Cannot publish (`author`) | **Staged** for review | **Staged** for review |
| Any agent (content agent, MCP, WebMCP) | **Staged** for review | **Staged** for review |

- **Drafts** are private working copies of a published document. They don't appear in the review queue. The editor shows the draft over the live version; **Publish changes** commits it, and **Discard draft** (the strategy's `discard` action, for publishers) throws it away.
- **The editor's header** shows the strategy's label for the document (**Published**, **Draft**, **Pending Review**, …) and the actions the strategy offers the user. A reviewer can **Approve** or **Reject** a pending change from the document itself. Scheduling a change set stays in `/review`.
- **Staged changes** appear in `/review`, attributed to their author: `human` for an author's save, or `content-agent`, `mcp`, or `webmcp` for agent writes.

The rules come from the session's role, so custom roles and collection `access` rules change them too. See [Authentication & Access Control](../architecture/authentication).

## Agent Writes Are Always Staged

Agents work through the [agent tools](../mcp/operations-registry#the-agent-tool-registry-opschemas). The write tools (`save_document`, `delete_document`, `unpublish_document`, `restore_revision`, `schedule_document`) all call `stageWrite()`. No agent tool commits, publishes, or deletes, whatever the role of the user or API key behind it, unless the collection's [strategy](#choosing-the-flow-document-state-strategies) commits staged writes (`review.autoApprove`, `directStrategy()`). Proposing a deletion still needs delete rights (`content.delete` and the collection's `delete` rule), and proposing an unpublish needs publish rights, so an author's agent cannot fill the queue with deletions.

```text
Agent tool call (create / update / delete / unpublish / restore / schedule)
  │
  ▼
runOp(name, input, actor, access)      permission, collection, and field rules
  │
  ▼
stageWrite({ collection, docId, type, doc, actor, instruction })
  ├─ runs preValidate hooks and validates against the collection schema
  ├─ checks field rules (unique, min/max, validate)
  ├─ records the `before` snapshot and the document's current revision
  └─ inserts or coalesces one pending change per document
  │
  ▼
Reviewer opens /review
  ├─ Approve & publish / Approve as draft / Approve & delete → approve()
  │    checks the live revision still matches the staged one (else CONFLICT),
  │    runs beforeCommit inside the write transaction, commits the document
  │    (or deletes it), records a revision and an audit entry
  └─ Reject → reject()
       drops the pending change and records an audit entry
```

If validation fails, `stageWrite` throws a `CmsError` with code `VALIDATION_FAILED` naming the field and problem. Agents receive it as a tool error and can correct themselves and retry.

### Coalescing and Refinement

An agent often makes several edits to the same document before anyone reviews them. `stageWrite` keeps **one pending change per document**: later writes replace the proposed `after` state but keep the original `before` snapshot, so the reviewer sees a single net diff. An author's re-save merges onto their open proposal the same way.

The pending change belongs to the door that opened it: an agent proposal (`agent`), an author's save (`review`) or a publisher's draft (`draft`). While it is open, a write through another door fails with `CONFLICT` and `details: { pendingId, source }` naming it. Approve, reject or discard it first.

Agents can read their own staged work. `get_document` (in the agent's `edit` mode) and `save_document` read the pending version, including a document that hasn't been committed yet, so an agent can create a document, read it back, and refine it before anyone approves. `list_documents` lists committed documents; staged creates appear in the review queue.

## Reviewing Changes

The `/review` page lists pending changes with a field-level diff, the proposer, and any instruction note the agent attached. Deletions are highlighted in red and list the fields that will be removed.

Anyone with `content.read` can view the queue (limited to collections they may read, with unreadable fields redacted). Deciding requires `review.decide`. A reviewer who may also publish (or, for deletions, delete) in that collection applies the change as they approve it:

- **Approve & publish** commits the change and publishes it. For a proposal that already sets `published: true`, the document goes live as proposed.
- **Approve as draft** (offered for proposals that don't publish) commits the content with `published: false`.
- **Approve & delete** deletes the document, leaving a tombstone revision.
- **Reject** discards the change.

The audit entry records both parties, for example `mcp (approved by Jane Doe)`. The underlying operations are `approveChange({ id, publish?, force? })` and `rejectChange({ id })`.

A reviewer without `content.publish` sees **Approve** instead. It moves the change to **Approved** (audited as `transitioned`, with a `review.approved` event) and leaves the live document as it is. A publisher then sees **Publish**, which applies the approved change and publishes it (on a published document they can also schedule it with **Publish at**); a new submission sends it back to **Pending Review**. For example, a `reviewer` role that approves but can't publish:

```ts
defineCms({
  roles: {
    reviewer: ['content.read', 'review.decide'],
  },
  // ...
})
```

Each pending change also shows its strategy's label for the document's state (for example **Pending Review** or **Approved**, or a custom strategy's **Changes requested**), and its buttons are the actions the strategy offers you, so a custom strategy's actions (such as **Approve (legal)**) appear next to Approve and Reject. When the strategy offers `schedule`, a **Publish at** field sets or clears the change set's publish time, and a **Publishes …** badge shows it. These buttons call `act({ collection, id, action, publishAt?, reason?, expectedVersion? })` with the document's id, which runs the action through the strategy and refuses one it doesn't offer you.

A pending change remembers the revision of the live document it was proposed against. When someone commits a new live revision while it is open:

- If they changed different fields, the proposal moves onto the new revision: its own changes are re-applied over it, its `version` goes up, and approving it keeps both.
- If they changed a field the proposal also changed (or the proposal deletes the document), the proposal is invalidated. It leaves the queue with an audit entry `discarded`, reason `stale`, and a `review.discarded` event (payload `{ reason: 'stale' }`, the proposer as `author`) so the proposer can be told.

If the live revision still moved on underneath a proposal (for example, the database was written directly), approving fails with `CONFLICT` and `details: { baseRevision, actualRevision }` rather than silently overwriting the newer version. The review page explains the conflict and offers **Approve anyway**, which passes `force: true`.

## Choosing the Flow: Document State Strategies

The flow above is the built-in **review** strategy, the default. Every write goes through its collection's document state strategy, which decides what an action (`edit`, `submit`, `approve`, …) does by returning effects such as `stage()`, `commit()` and `publish()`. Core applies them in one transaction and writes the audit entry.

```ts
import { defineCms, directStrategy, reviewStrategy } from '@tanstack/cms-core'

defineCms({
  // The default: equal to `review: { autoApprove }`.
  documentState: reviewStrategy({ autoApprove: false }),
  collections: [
    // A personal notes collection: agent and author writes commit at once.
    { ...note, documentState: directStrategy() },
  ],
})
```

The default strategy's states and actions, generated from `reviewStrategy().describe()` with `stateGraphToMermaid`:

```mermaid
stateDiagram-v2
  state "Unpublished" as unpublished
  state "Published" as published
  state "Draft" as draft
  state "Pending Review" as pending_review
  state "Approved" as approved
  unpublished --> pending_review: submit
  published --> pending_review: submit
  published --> draft: draft
  draft --> published: edit
  draft --> published: discard
  pending_review --> approved: approve
  pending_review --> published: approve (publisher)
  pending_review --> unpublished: reject
  approved --> published: publish
  approved --> pending_review: submit
  approved --> unpublished: reject
  unpublished --> published: publish
  published --> unpublished: unpublish
```

Core refuses (with `FORBIDDEN`, audited as `refused`) a decision that drops an incoming change, emits a `document.*` event, or changes a published document's content without `publish`. Publish is actor-neutral: the strategy's decision and the caller's permissions govern it — there is no agent publish floor, so an agent publishes exactly where the strategy and its permissions allow (e.g. an auto-approved write under the review strategy goes live). See [Document state strategy](../architecture/terminology#document-state-strategy).

A decision can return a `state` as well as effects. Core stores it on the change set with the strategy's `id@version` and hands it back on the next decision, so a custom strategy can track steps such as a legal sign-off; a decision that only changes the state, or stages an edit with a new state, is audited as `transitioned`, with the state before (`from`) and after (`to`). A stage that stores no state is audited as `staged`; the built-ins store `pending_review` or `draft`, so their stages are `transitioned`. When a strategy's `version` goes up, its `migrate({ version, state })` upgrades change sets written by the older version. A change set it can't read (another strategy wrote it, there is no `migrate`, or `migrate` returns `{ stranded }`) is **stranded**: core refuses every decision on it except discarding it. `listStrandedChangeSets()` from `@tanstack/cms-core/server` lists them, and the review page offers reviewers a **Discard** button for each.

To write your own flow, such as a legal and an editorial sign-off in parallel, see [Custom Document State Strategies](./custom-strategies).

## Publishing strategy

The document state strategy decides *how* a change reaches its live document; the **publishing strategy** decides *when* a publish becomes public. It is set once for the whole app (there is no per-collection override — a release is site-atomic):

```ts
import { defineCms, releasedPublishing, reviewStrategy } from '@tanstack/cms-core'

defineCms({
  documentState: reviewStrategy(),
  publishing: releasedPublishing(),
  collections: [ /* … */ ],
})
```

Two presets are built in:

- **`livePublishing()`** — a publish goes live immediately, per document. This is the default and today's behaviour; leaving `publishing` unset changes nothing.
- **`releasedPublishing()`** — a publish marks the document *pending release* instead of going live. A single **go-live** then applies every pending change across all collections in one transaction and records an immutable **Release**.

### Released flow: publish → pending → go-live → live

Under `releasedPublishing()`, a `publish` effect still commits the revision, but it does not flip `published`; it records `pendingReleaseRevision` on the document instead. An `unpublish` records `pendingReleaseUnpublish`. The live document — what the reader path serves — is untouched until go-live, so publishing an edit to a live document keeps the old revision public while the new one waits. The `published` flag remains the single source of truth for what is live; there is no snapshot or deploy step in this phase.

Four operations drive releases (empty/ no-op in live mode):

- `releasesPending` — the documents awaiting the next release.
- `releasesList` — past and current releases, newest first.
- `releasesGoLive` — apply every pending change as one atomic Release, then emit `release.live`. A read-only **preflight** runs first: every pending revision must still exist, and every relation target of a published document must be either already live or itself pending-publish in the same release. Any issue aborts with `RELEASE_PREFLIGHT_FAILED` and nothing is applied. Go-live and rollback require the same `content.publish` permission as a direct publish.
- `releasesRollback` — undo a release. Rollback is **latest-only**: only the currently-live release can be rolled back, and it re-applies each entry's pre-release state in reverse, emitting `release.rolledBack`. Because a restore creates a new revision, a release can only be rolled back once — a second attempt fails with `RELEASE_NOT_LATEST` by construction.

### Scheduling under released publishing

A scheduled publish or unpublish that fires goes through the same effect executor, so in released mode it too becomes *pending release* rather than going live — the scheduler never starts a release on its own. Run `releasesGoLive` (manually or from your own automation) to ship what the scheduler queued.

### Not yet (future phases)

Phase 1 is pinned/in-app only. Still to come: snapshot/pull materialization and deploy adapters, verified-live health checks, a release queue with priorities and concurrency, rich-text link-integrity preflight, full-site snapshot rollback, an admin Go Live panel, per-collection publishing overrides, and custom publishing strategies.

## Optimistic Concurrency

Saves can carry the `_revision` the editor loaded as `expectedRevision`. If the stored document has moved on (someone else saved in the meantime), the save fails with `CONFLICT` and `details: { expectedRevision, actualRevision }` instead of overwriting their work. The admin editor sends it automatically and asks you to reload. HTTP clients pass it the same way:

```ts validate=type
import { CmsApiError, createCmsClient } from '@tanstack/cms-client'

const cms = createCmsClient({ baseUrl: 'https://cms.example.com' })

export async function rename(id: string, title: string, loadedRevision: number) {
  try {
    return await cms.save({
      collection: 'post',
      id,
      doc: { title },
      expectedRevision: loadedRevision,
    })
  } catch (e) {
    if (e instanceof CmsApiError && e.code === 'CONFLICT') {
      return { conflict: true as const }
    }
    throw e
  }
}
```

## Revisions

Every commit stores a full snapshot of the document as a numbered revision: direct saves, approvals, revision restores, scheduled publishing, and deletions (as a tombstone with `_deleted: true`). The editor lists them, and anyone with `content.publish` can restore one (`restoreDocRevision`); restoring is itself a new revision. An agent's `restore_revision` is staged like any other agent write.

## Scheduling

Documents carry `publishAt` and `unpublishAt` system fields. When a time passes, the scheduler publishes (or unpublishes) the document, records a revision, and logs an audit entry with actor `scheduler`. The sweep runs automatically as the store is used (at most once per second); on idle sites, call `runScheduledPublishing()` from `@tanstack/cms-core/server` in a cron job for exact timing. An agent's `schedule_document` is staged for review.

Scheduling a future publish of a **published** document schedules its open draft or proposal instead: the live version stays up, the pending change carries `publishAt`, and at that time the scheduler commits and publishes it (actor `scheduler`, the proposer as `author`). A published document with nothing pending has nothing to schedule, so `scheduleDocument` fails with `BAD_REQUEST`; save a draft first.

## Deleting Referenced Documents

Deleting a document that other documents reference through a `relation` field fails with `CONFLICT` and lists the references, unless the delete passes `force: true`. Relations inside `group`, `array`, and `blocks` fields count too; their `field` is the dotted path, such as `body.2.author`. The editor shows inbound references before you delete.

Writes check the other direction: every relation value, at any depth, must name an existing document (or one with a pending create), or the write fails with `VALIDATION_FAILED`. `tanstack-cms import` and seeding skip this check, so content can be loaded in any order.

## Data Shapes

```ts
type WriteType = 'create' | 'update' | 'delete'

interface Pending {
  id: string
  collection: string
  docId: string
  type: WriteType
  before: Doc | null
  after: Doc
  actor: string
  instruction?: string
  createdAt: string
  /** `agent`, `review` (an author's save), or `draft` (a publisher's draft). */
  source: 'agent' | 'draft' | 'review'
  /** The document's `_revision` when the change was staged. */
  baseRevision?: number
  /** Bumped by every write to the change set. */
  version?: number
  /** When the scheduler publishes this change set (a published document's scheduled update). */
  publishAt?: string
  /** The strategy state, with the `id@version` that wrote it. */
  workflow?: { strategy: string; state: unknown }
}

interface AuditEntry {
  id: string
  collection: string
  docId: string
  type: WriteType
  actor: string
  action?: string // the strategy action: 'edit', 'approve', 'discard', …
  decision:
    | 'approved'
    | 'rejected'
    | 'discarded'
    | 'refused'
    | 'transitioned'
    | 'staged'
  changeSet?: string // the change set the decision acted on
  from?: unknown // its strategy state before the decision
  to?: unknown // and after it (a closing decision's returned state, else null once closed)
  effects?: Array<unknown> // the effects the decision ran
  reason?: string // a refusal's reason, or 'stale'
  at: string
}
```

## Using the Workflow from Server Code

The store functions in `@tanstack/cms-core/server` are what the operations call. They are async and do not check permissions themselves; guard them with `requirePermission` when you expose them.

```ts validate=type
import {
  approve,
  listAudit,
  listPending,
  reject,
  stageWrite,
} from '@tanstack/cms-core/server'

export async function importDraftPost() {
  // Stage a change for review, attributed to this script.
  const pending = await stageWrite({
    collection: 'post',
    docId: 'launch-notes',
    type: 'create',
    doc: { title: 'Launch notes', body: 'What shipped this week.' },
    actor: 'import-script',
    instruction: 'Imported from the changelog',
  })

  const queue = await listPending()
  const history = await listAudit()
  return { pending, queue, history }
}

export async function decide(pendingId: string, ok: boolean, reviewer: string) {
  return ok
    ? approve(pendingId, { publish: false, approver: reviewer })
    : reject(pendingId, { rejecter: reviewer })
}
```

`commitDocument(collection, id, doc, { expectedRevision })` commits directly (folding in any draft), `saveDraft(...)` stores a draft, and `discardDraft(collection, id)` drops it.

## Next Steps

- [Custom Document State Strategies](./custom-strategies) - Your own approval flow, built with XState
- [Conversational Content Agent](./content-agent) - The in-app agent that stages changes
- [HTTP MCP Server](../mcp/http-mcp-server) - External agents that stage changes
- [Authentication & Access Control](../architecture/authentication) - Who may approve, publish, and delete
