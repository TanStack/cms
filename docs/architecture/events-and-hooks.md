---
title: Events & Hooks
id: events-and-hooks
order: 5
description: "The two halves of reacting to content changes in TanStack CMS: collection hooks, pre-commit checks that may veto a write, and durable asynchronous event handlers, post-commit announcements delivered with at-least-once retries, loop prevention, and cron schedules."
keywords:
  - tanstack cms
  - events
  - hooks
  - defineEventHandler
  - transactional outbox
  - dispatcher
  - cron
  - at-least-once
  - causationId
---

TanStack CMS reacts to content changes on two sides of one bright line: **the commit**. Think of a write as a game.

- **Hooks ask "we're about to go into the game: anything you want to make us aware of before we do?"** They are a pre-commit consultation. Collection hooks run inside the write request (and, for the pre-commit stages, inside the database transaction). `preValidate` and `postValidate` may rewrite the document; `beforeCommit` may veto the write by throwing but cannot mutate it. Use hooks for work that must be fast, deterministic, and part of the write itself: normalizing input, deriving fields, enforcing an invariant.
- **Events announce "we won the game!"** They are a post-commit announcement. Event handlers run asynchronously, off the write path, and receive an immutable record of what already happened. They can cause *new* writes but can never alter or undo the change that fired them. Use them for anything slow, networked, or allowed to fail: sending mail, calling an API, recomputing a derived collection.

The commit is a firewall between the two. Nothing a hook does survives a vetoed write, and nothing an event handler does can reach back across the commit.

The rule of thumb: *if it can be slow or fail, it is an event, not a hook.*

## Collection hooks

Hooks live on a collection. Every hook may be async; the engine awaits it. A `beforeCommit` hook throws to veto the write inside its transaction. Other pre-write hooks run before the transaction.

```ts
import { CmsError, defineCollection, slugify } from '@tanstack/cms-core'

export const post = defineCollection({
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'slug', label: 'Slug', type: 'slug' },
  ],
  hooks: {
    // Before Zod validation: normalize raw input, fill defaults, slugify.
    preValidate: ({ doc }) => ({ slug: slugify(String(doc.title)) }),
    // After Zod and before the write transaction: derive fields. The returned
    // doc is re-validated with Zod before it is written.
    postValidate: ({ doc }) => ({ /* ...derived fields... */ }),
    // Inside the write transaction: inspect related documents and throw to veto.
    beforeCommit: async ({ before, after, tx }) => {
      if (!tx.lockCollection) {
        throw new CmsError('This check requires transaction locks.', 'NOT_CONFIGURED')
      }
      // Lock the configured collection whose documents participate in this
      // invariant. Every writer that can change it must take the same lock.
      await tx.lockCollection('post')
      // Read related records through tx so the check sees this transaction.
    },
    // Before a delete transaction: throw to veto.
    preDelete: ({ id }) => { /* ...guard... */ },
    // After a read, before the response: transform the response only.
    // `access` is the reader's context (actor and mode).
    postRead: ({ doc, access }) => doc,
  },
})
```

| Stage | When | May mutate? | May veto? |
|---|---|---|---|
| `preValidate` | before Zod | yes — raw input | throw → request fails, nothing persisted |
| `postValidate` | after Zod, before the transaction | yes — re-validated after | throw → request fails, nothing persisted |
| `beforeCommit` | inside the transaction before live changes commit | no | throw → atomic transaction rolls back; hook-bearing writes on batch adapters fail before writes |
| `preDelete` | before the delete transaction | — | throw → request fails, nothing persisted |
| `postRead` | after a read, before the response | yes — response only, never stored | — |

`beforeCommit` receives `{ before, after, id, actor, tx }`. `before` is `null` for a create, and `after` is `null` for a delete. It runs on direct commits, approvals, scheduled publication, release activation and rollback, and deletes. A plain scheduled unpublish bypasses it so a hook cannot veto a timed withdrawal. If a custom strategy also commits content during scheduled unpublish, the guard runs for that content write. Other pre-write validation hooks still run on scheduled unpublishes and can fail; the scheduler reports those failures and retries them on a later sweep. `beforeCommit` does not run for a staged-only change. Generated live writes are included: this covers translation unlinking during purge and redirect changes caused by a published URL move. For release activation and rollback, the hook runs after every changed document has its proposed value in the transaction. Before a guarded write takes any document lock, the engine locks all collections with `beforeCommit` hooks in sorted order; this prevents hooks that lock one another's collections from taking those locks in opposite orders. The collection lock is held until the transaction ends, so this serializes writes guarded by these hooks. A hook that reads related documents should lock the configured collection whose records participate in the invariant before those reads. Every writer that can change those records must take the same lock. Pass a configured collection name to `lockCollection` so composite storage routes the lock to the same adapter as the reads. `lockCollection` is optional for adapters that serialize writes; a multi-writer adapter needs to implement it when a hook relies on collection locks. Hooks may veto by throwing but must not mutate document values or perform network calls or external side effects. Raw imports, seeding, migrations, and direct adapter writes bypass lifecycle hooks.

The engine rejects a live write that would invoke a `beforeCommit` hook when the effective adapter has `transactionMode: 'batch'`. Batch reads can flush queued writes, so a later veto cannot meet the hook's rollback contract. Atomic adapters roll back a vetoed transaction. Composite adapters still cannot promise atomic commits across independent databases if a database commit itself fails; do not treat a hook as a cross-database transaction coordinator.

`postRead` runs on reads rather than writes, so it is not part of commit validation. It transforms the response only.

> **The 50ms guideline.** Hooks must be fast and deterministic. Network calls, LLM calls, or any unbounded work in a hook blocks the request and risks the transaction, so move it to an event handler. Outside production (`NODE_ENV !== 'production'`), the engine times every hook and logs one warning per hook (per collection and stage, per process) that takes longer than 50ms.

### Deprecated: `afterChange` and `afterDelete`

`afterChange` and `afterDelete` run synchronously *after* the commit, inside the request. That is announcing the result in the style of a consultation: the work blocks the response, isn't retried, and is lost on a crash. Both are deprecated and will be removed before 1.0. Move the work to a durable event handler:

| Deprecated hook | Event handler |
|---|---|
| `afterChange` | `on: 'document.created'` and `on: 'document.updated'` (plus `document.published` / `document.unpublished` if only publish state matters) |
| `afterDelete` | `on: 'document.deleted'` |

```ts
// Before
hooks: {
  afterChange: async ({ id }) => { await purgeCache(`/post/${id}`) },
}

// After
eventHandlers: [
  defineEventHandler({
    on: 'document.updated',
    collection: 'post',
    run: async ({ event }) => { await purgeCache(`/post/${event.documentId}`) },
  }),
]
```

The legacy alias names `beforeValidate`, `beforeChange`, `beforeDelete`, and `afterRead` were removed. Rename them to `preValidate`, `postValidate`, `preDelete`, and `postRead`.

## Events: post-commit work

`defineEventHandler` registers a handler, and `defineCms({ eventHandlers })` installs it. Handlers are delivered **at-least-once** from a durable outbox, so they must be idempotent (check-then-write is the blessed pattern). `run` receives `{ event, cms, access }`. `access` is a system [access context](../api/cms-core-server#access-contexts) naming the handler (actor `scheduler` for `cron` handlers), and `cms` reads as it (`cms.access`).

```ts
import { defineCms, defineEventHandler } from '@tanstack/cms-core'

export const cms = defineCms({
  collections: [],
  blockTypes: [],
  eventHandlers: [
    defineEventHandler({
      on: 'document.published',
      collection: 'post',
      where: (event) => event.changedFields?.includes('published') ?? true,
      run: async ({ event, cms }) => {
        // Side effects go here; writes go through `cms` (see below).
        await notifySubscribers(event.documentId)
      },
    }),
  ],
})
```

### The envelope

Every handler receives an immutable `event`:

```ts
interface CmsEventEnvelope {
  id: string                 // the outbox row id
  type: string               // e.g. 'document.updated'
  collection?: string
  documentId?: string
  actor: string              // human | agent | scheduler | system | ...
  occurredAt: string         // ISO timestamp, recorded in the firing transaction
  payload: unknown           // event-specific; a full doc snapshot for document.*
  previous?: unknown         // the prior snapshot on document.updated
  changedFields?: string[]   // top-level fields that changed on document.updated
  causationId?: string       // the event whose handler produced this write
}
```

### The event catalog

| Event | Payload |
|---|---|
| `document.created` | full doc snapshot |
| `document.updated` | full doc snapshot + `previous` + `changedFields` |
| `document.deleted` | `{ id }` + last snapshot in `previous` |
| `document.published` / `document.unpublished` | full doc snapshot |
| `cron` | `{ schedule, runAt, handlerId }` |
| `handler.failed` / `handler.disabled` | `{ handlerId, error, attempts }` |

### Writing back with the scoped client

`ctx.cms` is a capability-scoped operations client. Writes go through as the **system actor**, so they are audited and revisioned like any other write. Declare `access.collections` to restrict where a handler may write — attempts to write elsewhere fail closed.

```ts
defineEventHandler({
  on: 'comment.created',
  access: { collections: ['post'] },
  run: async ({ event, cms }) => {
    const post = await cms.readDocument('post', event.payload.postId)
    await cms.updateDocument('post', event.payload.postId, {
      commentCount: (Number(post?.commentCount) || 0) + 1,
    })
  },
})
```

### Loop prevention

A handler's own write-backs do **not** refire it. Each event carries a causation `depth`: a direct user or agent write is depth 0, an event produced by a depth-0 handler's write is depth 1, and so on. By default a handler only sees depth-0 events, so a handler that writes to the same collection it listens on cannot recurse. Raise `maxDepth` to allow a bounded cascade. The `causationId` on each event chains back to the event that caused it, giving an auditable trail.

## Delivery, retries, and dead letters

Event rows are written in the **same transaction** as the content change (a transactional outbox), so a crash between commit and delivery loses nothing — the dispatcher picks the rows up on restart.

- **At-least-once.** The dispatcher claims due events atomically (`SELECT … FOR UPDATE SKIP LOCKED` on Postgres), so two instances never deliver the same event twice in the same window. Handlers must still be idempotent.
- **Retries.** Each handler has its own persisted attempt count and `maxAttempts` (default 10). A handler can lower or raise the application default. Completed and exhausted handlers are skipped on later retries of the same event. Once remaining handlers finish or exhaust their limits, an event with exhausted deliveries moves to the **dead-letter** table. A crash before delivery progress is persisted can still repeat a completed side effect, so handlers must remain idempotent.
- **Auto-disable.** After `disableAfter` consecutive failures (default 25) a handler is disabled and a `handler.disabled` event fires. Every failed attempt fires a `handler.failed` event.

```ts
defineCms({
  // ...
  events: {
    dispatch: 'auto',   // 'manual' to drive delivery yourself (tests, workers)
    maxAttempts: 10,
    disableAfter: 25,
  },
})
```

In `auto` mode (the default) each CMS configuration has its own background drain.
The first storage access starts it; commits wake it immediately, and an unreferenced
one-second timer wakes it for due retries and cron ticks while the process is alive.
`closeStore()` stops the timers and waits for active automatic handlers before
closing connections. In `manual` mode nothing is delivered until you call
`runEventDispatch()` — from a worker, a cron job, or a test:

```ts
import { runEventDispatch } from '@tanstack/cms-core/server'

const result = await runEventDispatch()
// { claimed, delivered, retried, deadLettered }
```

## Cron handlers

A handler with `on: 'cron'` and a 5-field `schedule` (UTC) fires on a timer. Schedules are persisted, so they survive restarts, and a due tick enqueues exactly one `cron` event even when several dispatchers race it.

```ts
defineEventHandler({
  on: 'cron',
  schedule: '0 9 * * MON',   // every Monday at 09:00 UTC
  run: async ({ cms }) => {
    await buildWeeklyReport(cms)
  },
})
```

On an idle site, call `runEventDispatch()` from an external scheduler for exact timing, exactly as you would call `runScheduledPublishing()` for scheduled publishes.

## Interface schedules and live subscriptions

`interfaceScheduleHandlers` supplies a shared minutely tick and lifecycle
handlers for approved snapshot reports. Configure `interfaces.scheduleSession`
to resolve the owner's current access. The saved schedule lives with the reviewed
interface definition; run status lives in private database metadata. Each
snapshot revision commits its run receipt atomically so retries cannot duplicate
that run. See [scheduled snapshots](../schema/building-pages#scheduled-snapshots).

Base uses manual dispatch with a worker started on server boot. The worker
reloads the current database schema registry before each dispatch and serializes
it with schema mutations. This keeps schedules active without open browsers.

Live interface viewers use the in-process SSE content stream. Query tracing
records each component's source collections; events rerun affected components
without invoking a model. Request-specific configs can share an application's
bus through `shareCmsEventScope`, while listeners retain their authorization
context. Multiple processes require a shared event broker for cross-instance
push updates; a full-read fallback recovers missed events.

## When to use which

- **Hook** (before the game) — the work is part of the write, must be fast, and should block or veto it: slugify, derive a field, enforce an invariant, transform a response.
- **Event handler** (after the game) — the work reacts to a committed change and may be slow or fail: send a notification, call an external API, recompute a derived collection, run a nightly job. This includes anything you would once have put in `afterChange` or `afterDelete`.
