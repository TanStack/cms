/**
 * The transactional outbox: it turns a committed content change into durable
 * async-event rows written *in the same transaction* as the change. This is
 * the bright line of the eventing design — nothing here runs a handler; it
 * only records immutable facts the dispatcher later delivers.
 *
 * It also carries the causation context: while a handler's `run` executes, an
 * `AsyncLocalStorage` holds the triggering event's id and chain depth, so any
 * writes the handler makes stamp their events with `causationId` and a
 * depth one deeper. That depth is what the dispatcher uses to stop a handler
 * from refiring itself (loop prevention).
 *
 * Server-only.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { getCmsConfig } from '../config'
import { matchingWebhooks } from './webhooks'
import type { CmsEvent } from '../config'
import type { CmsEventTypeInput } from '../events'
import type { Doc, JsonValue } from '../schema'
import type { EventRecord, StorageOps } from '../storage/types'

/**
 * The outbox `type` of a webhook delivery row. One row is enqueued per
 * (matching hook, content event); the dispatcher delivers it with the shared
 * retry/backoff + dead-letter machinery.
 */
export const WEBHOOK_EVENT_TYPE = 'webhook' as const

/**
 * The `data` column of a `webhook` outbox row: the exact `CmsEvent` wire
 * payload plus the index of the hook (in `config.webhooks`) it is destined for,
 * so delivery stays pinned to one hook even if the list is reordered within a
 * run.
 */
export interface WebhookEventData {
  hookIndex: number
  /** Resolved endpoint URL, for logging/dead-letter readability. */
  url: string
  payload: CmsEvent
}

/**
 * Whether the app registered any async handlers. With none, there is nothing
 * to deliver to, so we skip the outbox entirely and an app behaves exactly as
 * it did before the event system existed (no rows, no dispatch).
 */
export function hasEventHandlers(): boolean {
  try {
    return (getCmsConfig().eventHandlers?.length ?? 0) > 0
  } catch {
    return false
  }
}

interface CausationContext {
  causationId: string
  depth: number
}

const causation = new AsyncLocalStorage<CausationContext>()

/** The event/depth a handler write is currently attributed to, if any. */
export function currentCausation(): CausationContext | undefined {
  return causation.getStore()
}

/** Run `fn` with writes attributed to `ctx` (used while a handler executes). */
export function runWithCausation<T>(ctx: CausationContext, fn: () => T): T {
  return causation.run(ctx, fn)
}

/**
 * The event-specific body stored in the `data` column: the payload plus the
 * optional `previous` snapshot and `changedFields` from the envelope.
 */
export interface EventData {
  payload: JsonValue
  previous?: JsonValue
  changedFields?: Array<string>
  author?: string
  /** Internal delivery ledger; never part of the handler's event envelope. */
  deliveries?: Record<
    string,
    {
      attempts: number
      status: 'done' | 'retry' | 'dead'
      error: string | null
    }
  >
}

export interface EnqueueInput {
  type: CmsEventTypeInput
  collection?: string
  documentId?: string
  actor: string
  /** Who wrote the change, when someone else (`actor`) decided it. */
  author?: string
  occurredAt: string
  payload: JsonValue
  previous?: JsonValue
  changedFields?: Array<string>
}

/**
 * Insert one pending event row on `tx`. No-ops (returning null) when the
 * adapter has no outbox — the legacy in-process bus still fires, just without
 * durable delivery. Returns the new event id.
 */
export async function enqueueEvent(
  tx: StorageOps,
  input: EnqueueInput,
): Promise<string | null> {
  if (!tx.insertEvent || !hasEventHandlers()) return null
  const ctx = currentCausation()
  const id = randomUUID()
  const data: EventData = {
    payload: input.payload,
    ...(input.previous !== undefined ? { previous: input.previous } : {}),
    ...(input.changedFields ? { changedFields: input.changedFields } : {}),
    ...(input.author ? { author: input.author } : {}),
  }
  const record: EventRecord = {
    id,
    type: input.type,
    collection: input.collection ?? null,
    docId: input.documentId ?? null,
    actor: input.actor,
    occurredAt: input.occurredAt,
    // oxlint-disable-next-line eslint-js/no-restricted-syntax -- EventData's optional fields prevent a direct cast to the JsonValue column type
    data: data as unknown as JsonValue,
    status: 'pending',
    attempts: 0,
    // Due immediately; the dispatcher claims it on its next tick.
    nextAttemptAt: input.occurredAt,
    causationId: ctx?.causationId ?? null,
    causationDepth: ctx?.depth ?? 0,
  }
  await tx.insertEvent(record)
  return id
}

/**
 * Enqueue a durable `webhook` outbox row for each configured webhook that
 * subscribes to `event` (per-hook event/collection scoping). Called inside the
 * content-change transaction, so a webhook is never lost to a crash before
 * delivery.
 *
 * Unlike {@link enqueueEvent}, this is independent of `eventHandlers`: webhooks
 * are their own subscribers. Loop prevention still applies — a write made by an
 * event handler runs with a causation depth > 0, and those cascaded changes do
 * not re-fire webhooks (webhooks mirror the depth-0, direct-write contract the
 * in-process bus always delivered).
 */
export async function enqueueWebhooks(
  tx: StorageOps,
  event: CmsEvent,
): Promise<void> {
  if (!tx.insertEvent) return
  // Handler write-backs (depth > 0) never fan out to webhooks: this is the
  // loop-prevention guarantee (a webhook-triggered change cannot cascade back
  // into an unbounded re-enqueue of the same webhooks).
  if ((currentCausation()?.depth ?? 0) > 0) return
  const config = getCmsConfig()
  const hooks = config.webhooks ?? []
  if (!hooks.length) return
  const matching = matchingWebhooks(event)
  if (!matching.length) return
  for (const hook of matching) {
    const hookIndex = hooks.indexOf(hook)
    const url = typeof hook.url === 'function' ? (hook.url() ?? '') : hook.url
    const data: WebhookEventData = { hookIndex, url, payload: event }
    const record: EventRecord = {
      id: randomUUID(),
      type: WEBHOOK_EVENT_TYPE,
      collection: event.collection,
      docId: event.id,
      actor: event.actor,
      occurredAt: event.at,
      // oxlint-disable-next-line eslint-js/no-restricted-syntax -- WebhookEventData is written and read back by the dispatcher; the column type is the opaque JsonValue
      data: data as unknown as JsonValue,
      status: 'pending',
      attempts: 0,
      nextAttemptAt: event.at,
      causationId: null,
      causationDepth: 0,
    }
    await tx.insertEvent(record)
  }
}

/**
 * Build the `CmsEvent` wire payloads a create/update commit emits
 * (`change`, then `publish`/`unpublish` on a publish-state transition), exactly
 * as the in-process bus (`emitCommit`) did. The webhook contract is defined by
 * these payloads, so enqueue and in-process delivery stay byte-identical.
 */
function commitWebhookEvents(args: {
  collection: string
  id: string
  actor: string
  before: Doc | null
  after: Doc
  occurredAt: string
}): Array<CmsEvent> {
  const base = {
    collection: args.collection,
    id: args.id,
    actor: args.actor,
    at: args.occurredAt,
    doc: args.after,
  }
  const events: Array<CmsEvent> = [{ event: 'change', ...base }]
  const wasPublished = Boolean(args.before?.published)
  const isPublished = Boolean(args.after.published)
  if (isPublished) {
    events.push({ event: 'publish', ...base })
  } else if (wasPublished) {
    events.push({ event: 'unpublish', ...base })
  }
  return events
}

const INTERNAL_FIELDS = new Set(['_revision', '_updatedAt', '_contentVersion'])

/** Top-level fields whose value changed between two document snapshots. */
export function changedFields(before: Doc, after: Doc): Array<string> {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  const changed: Array<string> = []
  for (const k of keys) {
    if (INTERNAL_FIELDS.has(k)) continue
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) changed.push(k)
  }
  return changed
}

/**
 * Record the events a create/update commit produces: `document.created` or
 * `document.updated` (with `previous` + `changedFields`), plus
 * `document.published` / `document.unpublished` on a publish-state transition.
 * Call inside the write transaction, after the document row is written.
 */
export async function enqueueDocumentChange(
  tx: StorageOps,
  args: {
    collection: string
    id: string
    actor: string
    author?: string
    before: Doc | null
    after: Doc
    occurredAt: string
  },
): Promise<void> {
  const base = {
    collection: args.collection,
    documentId: args.id,
    actor: args.actor,
    ...(args.author ? { author: args.author } : {}),
    occurredAt: args.occurredAt,
  }
  if (args.before) {
    await enqueueEvent(tx, {
      ...base,
      type: 'document.updated',
      payload: args.after,
      previous: args.before,
      changedFields: changedFields(args.before, args.after),
    })
  } else {
    await enqueueEvent(tx, {
      ...base,
      type: 'document.created',
      payload: args.after,
    })
  }
  const wasPublished = Boolean(args.before?.published)
  const isPublished = Boolean(args.after.published)
  if (!wasPublished && isPublished) {
    await enqueueEvent(tx, {
      ...base,
      type: 'document.published',
      payload: args.after,
    })
  } else if (wasPublished && !isPublished) {
    await enqueueEvent(tx, {
      ...base,
      type: 'document.unpublished',
      payload: args.after,
    })
  }
  for (const event of commitWebhookEvents(args)) {
    await enqueueWebhooks(tx, event)
  }
}

/** Record a `document.deleted` event (payload `{ id }`, `previous` = last snapshot). */
export async function enqueueDocumentDelete(
  tx: StorageOps,
  args: {
    collection: string
    id: string
    actor: string
    author?: string
    last: Doc | null
    occurredAt: string
  },
): Promise<void> {
  await enqueueEvent(tx, {
    collection: args.collection,
    documentId: args.id,
    actor: args.actor,
    ...(args.author ? { author: args.author } : {}),
    occurredAt: args.occurredAt,
    type: 'document.deleted',
    payload: { id: args.id },
    ...(args.last ? { previous: args.last } : {}),
  })
  // The webhook `delete` payload carries no `doc` (matching the in-process bus).
  await enqueueWebhooks(tx, {
    event: 'delete',
    collection: args.collection,
    id: args.id,
    actor: args.actor,
    at: args.occurredAt,
  })
}
