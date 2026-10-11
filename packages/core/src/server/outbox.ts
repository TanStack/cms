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
import type { CmsEventTypeInput } from '../events'
import type { Doc, JsonValue } from '../schema'
import type { EventRecord, StorageOps } from '../storage/types'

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
    before: Doc | null
    after: Doc
    occurredAt: string
  },
): Promise<void> {
  const base = {
    collection: args.collection,
    documentId: args.id,
    actor: args.actor,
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
}

/** Record a `document.deleted` event (payload `{ id }`, `previous` = last snapshot). */
export async function enqueueDocumentDelete(
  tx: StorageOps,
  args: {
    collection: string
    id: string
    actor: string
    last: Doc | null
    occurredAt: string
  },
): Promise<void> {
  await enqueueEvent(tx, {
    collection: args.collection,
    documentId: args.id,
    actor: args.actor,
    occurredAt: args.occurredAt,
    type: 'document.deleted',
    payload: { id: args.id },
    ...(args.last ? { previous: args.last } : {}),
  })
}
