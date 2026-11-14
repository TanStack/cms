/**
 * The async event system's client-safe surface: the event catalog, the typed
 * event envelope, and `defineEventHandler`.
 *
 * This is the post-commit half of the eventing design (see the events & hooks
 * spec). Where synchronous collection hooks (`CollectionHooks`) run inside the
 * write transaction and may mutate or veto, these events are immutable facts
 * recorded *after* commit and delivered asynchronously, durably, and with
 * retries by the dispatcher in `@tanstack/cms-core/server`.
 *
 * This module holds only data and types (no server imports) so a config that
 * declares `eventHandlers` stays importable in the browser bundle; the handler
 * runtime lives server-side.
 */
import type { AccessContext } from './lib/access-context'
import type { Doc, JsonValue } from './schema'

/** Events about a single document's lifecycle (all carry a full snapshot). */
export type CmsDocumentEventType =
  | 'document.created'
  | 'document.updated'
  | 'document.deleted'
  | 'document.published'
  | 'document.unpublished'

/** Every built-in async event type. */
export type CmsEventType =
  | CmsDocumentEventType
  | 'revision.created'
  | 'revision.restored'
  /** A write was staged for human review ("entered review"). */
  | 'review.submitted'
  | 'review.approved'
  | 'review.rejected'
  /** A document was assigned to (or unassigned from) a user. */
  | 'document.assigned'
  | 'comment.created'
  | 'media.uploaded'
  | 'media.deleted'
  | 'import.document'
  | 'import.completed'
  | 'cron'
  | 'handler.failed'
  | 'handler.disabled'
  /** Released publishing: a `goLive` applied, or a rollback undid one. */
  | 'release.live'
  | 'release.rolledBack'

/**
 * Accepts the known event types for autocompletion while still allowing an
 * app-defined string (so a handler can listen for a custom event).
 */
export type CmsEventTypeInput = CmsEventType | (string & {})

/**
 * The immutable fact delivered to a handler. `payload` is event-specific (see
 * the catalog in the spec); `previous` and `changedFields` are present on
 * `document.updated`. `causationId` chains a handler's own writes back to the
 * event that triggered them (loop prevention + an auditable chain).
 */
export interface CmsEventEnvelope<TPayload = JsonValue> {
  /** Unique event id (also the outbox row id). */
  id: string
  type: CmsEventTypeInput
  /** The collection this event concerns, when it is about a document. */
  collection?: string
  /** The document id this event concerns, when it is about a document. */
  documentId?: string
  /** Who caused the event (`human`, `agent`, `scheduler`, `system`, …). */
  actor: string
  /**
   * Who wrote the change, when it differs from `actor`: an approved
   * proposal's proposer, while `actor` is the approver.
   */
  author?: string
  /** ISO timestamp recorded in the firing transaction. */
  occurredAt: string
  payload: TPayload
  /** The document before an update (`document.updated` only). */
  previous?: JsonValue
  /** Top-level fields whose values changed (`document.updated` only). */
  changedFields?: Array<string>
  /** The event whose handler produced the write that fired this event. */
  causationId?: string
  /** How many handler hops deep in the causation chain this event is (0 = a direct user/agent write). */
  causationDepth?: number
}

/**
 * A capability-scoped operations client handed to a handler's `run`. Writes go
 * through as the system actor — audited and revisioned — and carry the
 * triggering event's `causationId`, so by default they do not refire events
 * (loop prevention). When a handler declares `access.collections`, writes to
 * any other collection fail closed.
 */
export interface ScopedCmsClient {
  /** The actor writes are attributed to (default `system`). */
  readonly actor: string
  /**
   * The context the client reads with: a system context naming the handler.
   * Pass it to the store's `…As` verbs or `cmsAs(cms, access)` for reads the
   * client doesn't cover.
   */
  readonly access: AccessContext
  /** Read a committed document (null when absent). */
  readDocument: (collection: string, id: string) => Promise<Doc | null>
  /** List committed documents in a collection. */
  listDocuments: (
    collection: string,
    options?: { limit?: number; offset?: number; locale?: string },
  ) => Promise<Array<Doc>>
  /** Create (or overwrite) a document. */
  createDocument: (
    collection: string,
    id: string,
    doc: Record<string, unknown>,
  ) => Promise<Doc>
  /** Merge a patch into an existing document. */
  updateDocument: (
    collection: string,
    id: string,
    patch: Record<string, unknown>,
  ) => Promise<Doc>
  /** Delete a document (false when it did not exist). */
  deleteDocument: (collection: string, id: string) => Promise<boolean>
  /** Unpublish a document. */
  unpublishDocument: (collection: string, id: string) => Promise<Doc>
}

/** What a handler's `run` receives. */
export interface EventHandlerContext<TPayload = JsonValue> {
  event: CmsEventEnvelope<TPayload>
  cms: ScopedCmsClient
  /** The handler's access context (the same one as `cms.access`). */
  access: AccessContext
}

/**
 * An async event handler. Supply `run` for a code handler, `schedule` with
 * `on: 'cron'` for a timed handler, or `ai` for a prompt-driven one (AI mode
 * runs through the admin package; the fields are declared here so a config is
 * forward-compatible).
 *
 * ```ts
 * defineEventHandler({
 *   on: 'document.created',
 *   collection: 'comment',
 *   where: (e) => e.changedFields?.includes('status') ?? true,
 *   run: async ({ event, cms }) => {
 *     await cms.updateDocument('post', event.payload.postId, { … })
 *   },
 * })
 * ```
 */
export interface EventHandlerDefinition<TPayload = JsonValue> {
  /**
   * Stable id used for disable state and the execution log. Defaults to a
   * deterministic id derived from `on`, `collection`, and registration order;
   * set it explicitly if you reorder handlers and want state to carry over.
   */
  id?: string
  /** The event type to listen for, or `'cron'` for a scheduled handler. */
  on: CmsEventTypeInput
  /** Only fire for this collection (document events). */
  collection?: string
  /** Extra predicate; return false to skip this event. */
  where?: (event: CmsEventEnvelope<TPayload>) => boolean
  /** The side effect. Writes should go through `ctx.cms`. */
  run?: (ctx: EventHandlerContext<TPayload>) => void | Promise<void>
  /** Cron expression (5-field, UTC) when `on` is `'cron'`. */
  schedule?: string
  /** Max delivery attempts before the event is dead-lettered. Default 10. */
  maxAttempts?: number
  /** Consecutive failures before the handler auto-disables. Default 25. */
  disableAfter?: number
  /**
   * How deep in a causation chain an event may be and still reach this
   * handler. Default 0: a handler's own write-backs never refire it. Raise it
   * to allow bounded cascades.
   */
  maxDepth?: number
  /** Capability scope: writes are limited to these collections (fail closed). */
  access?: { collections?: ReadonlyArray<string> }
  /** AI mode prompt (admin package). */
  ai?: string
  /** AI-mode cost ceiling. */
  budget?: { maxCostUsd?: number }
  /** What to do when AI confidence is low. */
  onLowConfidence?: 'review' | 'write' | 'drop'
}

/** Type-safe identity helper for an event handler (`defineCms({ eventHandlers })`). */
export function defineEventHandler<TPayload = JsonValue>(
  definition: EventHandlerDefinition<TPayload>,
): EventHandlerDefinition<TPayload> {
  return definition
}

/** Per-app async-event settings (`defineCms({ events })`). */
export interface CmsEventsConfig {
  /**
   * `auto` (default): the engine drains the outbox in the background after
   * each commit and on a timer. `manual`: nothing is delivered until you call
   * `runEventDispatch()` yourself (a cron job, a worker, or a test).
   */
  dispatch?: 'auto' | 'manual'
  /** Events claimed per dispatch batch. Default 20. */
  batchSize?: number
  /** Default max delivery attempts, overridable per handler. Default 10. */
  maxAttempts?: number
  /** Default consecutive-failure disable threshold, per handler. Default 25. */
  disableAfter?: number
  /** First retry delay in ms (doubles each attempt, with jitter). Default 1000. */
  baseRetryMs?: number
  /** Retry delay ceiling in ms. Default 3600000 (1h). */
  maxRetryMs?: number
}
