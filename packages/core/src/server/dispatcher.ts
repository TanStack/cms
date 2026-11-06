/**
 * The async event dispatcher: the durable, retried, at-least-once delivery of
 * outbox events to the handlers an app declares with `defineEventHandler`.
 *
 * It is deliberately on the *far* side of the commit firewall. Handlers run
 * here, after commit, off the write path — they may cause new writes but can
 * never alter or veto the change that fired them. Delivery is at-least-once
 * (handlers must be idempotent); failures back off and eventually dead-letter,
 * and a handler that keeps throwing is auto-disabled.
 *
 * Writes a handler makes go through a capability-scoped client as the system
 * actor and carry the triggering event's `causationId`; the dispatcher refuses
 * to deliver an event deeper in that causation chain than the handler allows,
 * which is what stops a handler from refiring itself.
 *
 * Server-only.
 */
import { cmsLogger, getCmsConfig, runWithCmsConfig } from '../config'
import { CmsError } from '../errors'
import { WEBHOOK_EVENT_TYPE, enqueueEvent, runWithCausation } from './outbox'
import { deliverWebhookOnce } from './webhooks'
import { nextCronRun } from '../lib/cron'
import { ORPHAN_SWEEP_HANDLER_ID, orphanSweepHandler } from './asset-sweep'
import {
  getStorage,
  registerDispatchKick,
  registerDispatchStop,
} from './storage'
import { readCommittedAs } from './store/read'
import { queryReadableDocuments, systemContext } from './access-context'
import {
  commitDocument,
  deleteDocument,
  unpublishDocument,
} from './store/write'
import type { ResolvedCmsConfig, CmsWebhook } from '../config'
import type {
  CmsEventEnvelope,
  EventHandlerDefinition,
  ScopedCmsClient,
} from '../events'
import type { AccessContext } from '../lib/access-context'
import type { Doc, JsonValue } from '../schema'
import type { EventData, WebhookEventData } from './outbox'
import type {
  EventRecord,
  ScheduleRecord,
  StorageAdapter,
} from '../storage/types'

const DEFAULTS = {
  batchSize: 20,
  maxAttempts: 10,
  disableAfter: 25,
  baseRetryMs: 1000,
  maxRetryMs: 60 * 60 * 1000,
} as const

/** Milliseconds a `claimed` event may sit before it is assumed abandoned. */
const STALE_CLAIM_MS = 5 * 60 * 1000

const SYSTEM_ACTOR = 'system'

function settings() {
  const e = getCmsConfig().events ?? {}
  return {
    dispatch: e.dispatch ?? 'auto',
    batchSize: e.batchSize ?? DEFAULTS.batchSize,
    maxAttempts: e.maxAttempts ?? DEFAULTS.maxAttempts,
    disableAfter: e.disableAfter ?? DEFAULTS.disableAfter,
    baseRetryMs: e.baseRetryMs ?? DEFAULTS.baseRetryMs,
    maxRetryMs: e.maxRetryMs ?? DEFAULTS.maxRetryMs,
  }
}

interface ResolvedHandler extends EventHandlerDefinition {
  id: string
}

function resolveId(def: EventHandlerDefinition, index: number): string {
  return def.id ?? `${def.on}:${def.collection ?? '*'}:${index}`
}

/**
 * The registered handlers with a stable id resolved for each, plus the
 * engine's built-in handlers (the asset orphan-sweep cron). Built-ins are
 * appended last and carry explicit ids, so app handlers keep their index-based
 * default ids. The built-in sweep always registers its schedule; its `run`
 * no-ops unless `assets.orphanSweep.enabled` — see `asset-sweep.ts`.
 */
export function eventHandlers(): Array<ResolvedHandler> {
  const list = getCmsConfig().eventHandlers ?? []
  const resolved = list.map((def, i) => ({ ...def, id: resolveId(def, i) }))
  const sweep = orphanSweepHandler()
  resolved.push({ ...sweep, id: sweep.id ?? ORPHAN_SWEEP_HANDLER_ID })
  return resolved
}

// --- per-handler disable state (persisted in the meta table) ---------------

interface HandlerState {
  disabled: boolean
  failures: number
}

function stateKey(id: string): string {
  return `event_handler:${id}`
}

async function getHandlerState(
  storage: StorageAdapter,
  id: string,
): Promise<HandlerState> {
  const raw = await storage.getMeta(stateKey(id))
  if (!raw) return { disabled: false, failures: 0 }
  try {
    const parsed = JSON.parse(raw) as Partial<HandlerState>
    return {
      disabled: Boolean(parsed.disabled),
      failures: parsed.failures ?? 0,
    }
  } catch {
    return { disabled: false, failures: 0 }
  }
}

async function setHandlerState(
  storage: StorageAdapter,
  id: string,
  state: HandlerState,
): Promise<void> {
  await storage.setMeta(stateKey(id), JSON.stringify(state))
}

/** Whether a handler is currently disabled (admin/debugging query). */
export async function isHandlerDisabled(id: string): Promise<boolean> {
  const storage = await getStorage()
  return (await getHandlerState(storage, id)).disabled
}

/** Re-enable a handler and clear its failure count. */
export async function enableHandler(id: string): Promise<void> {
  const storage = await getStorage()
  await setHandlerState(storage, id, { disabled: false, failures: 0 })
}

// --- envelope + matching ----------------------------------------------------

function toEnvelope(rec: EventRecord): CmsEventEnvelope {
  // oxlint-disable-next-line eslint-js/no-restricted-syntax -- stored JSON column round-trips through the EventData shape written by enqueueEvent
  const data = rec.data as unknown as EventData
  return {
    id: rec.id,
    type: rec.type,
    ...(rec.collection ? { collection: rec.collection } : {}),
    ...(rec.docId ? { documentId: rec.docId } : {}),
    actor: rec.actor,
    occurredAt: rec.occurredAt,
    payload: data.payload,
    ...(data.previous !== undefined ? { previous: data.previous } : {}),
    ...(data.changedFields ? { changedFields: data.changedFields } : {}),
    ...(data.author ? { author: data.author } : {}),
    ...(rec.causationId ? { causationId: rec.causationId } : {}),
    causationDepth: rec.causationDepth,
  }
}

function whereAllows(def: ResolvedHandler, env: CmsEventEnvelope): boolean {
  if (!def.where) return true
  try {
    return def.where(env) !== false
  } catch (err) {
    cmsLogger().error(
      `[tanstack-cms] event handler "${def.id}" where() threw; skipping`,
      err,
    )
    return false
  }
}

/** Handlers whose filters (type, collection, depth cap, predicate) accept `env`. */
function matchingHandlers(env: CmsEventEnvelope): Array<ResolvedHandler> {
  const depth = env.causationDepth ?? 0
  return eventHandlers().filter((def) => {
    if (def.on !== env.type) return false
    if (def.collection && def.collection !== env.collection) return false
    // A cron event is addressed to exactly one handler.
    if (def.on === 'cron') {
      const payload = env.payload as { handlerId?: string } | null
      if (!payload || payload.handlerId !== def.id) return false
    }
    // Loop prevention: a handler never sees events deeper in a causation chain
    // than it opts into (default 0 = only direct user/agent writes).
    if (depth > (def.maxDepth ?? 0)) return false
    return whereAllows(def, env)
  })
}

// --- the scoped client handed to a handler ---------------------------------

/** The system context a handler reads with, named after the handler. */
function handlerContext(def: ResolvedHandler): AccessContext {
  return systemContext(`event handler ${def.id}`, {
    actor: def.on === 'cron' ? 'scheduler' : 'system',
  })
}

function scopedClient(def: ResolvedHandler): ScopedCmsClient {
  const allowed = def.access?.collections
  const assertWrite = (collection: string): void => {
    if (allowed && !allowed.includes(collection)) {
      throw new CmsError(
        `Event handler "${def.id}" may not write to "${collection}" (declared collections: ${allowed.join(', ') || 'none'}).`,
        'FORBIDDEN',
      )
    }
  }
  const access = handlerContext(def)
  return {
    actor: SYSTEM_ACTOR,
    access,
    readDocument: (collection, id) => readCommittedAs(access, collection, id),
    async listDocuments(collection, options) {
      const storage = await getStorage()
      const { items } = await queryReadableDocuments(
        storage,
        {
          collections: [collection],
          ...(options?.locale ? { locale: options.locale } : {}),
          ...(options?.limit !== undefined ? { limit: options.limit } : {}),
          ...(options?.offset !== undefined ? { offset: options.offset } : {}),
        },
        access,
      )
      return items.map((i) => i.doc)
    },
    createDocument(collection, id, doc) {
      assertWrite(collection)
      return commitDocument(collection, id, doc, { actor: SYSTEM_ACTOR })
    },
    async updateDocument(collection, id, patch) {
      assertWrite(collection)
      const existing = await readCommittedAs(access, collection, id)
      return commitDocument(
        collection,
        id,
        { ...(existing ?? {}), ...patch },
        { actor: SYSTEM_ACTOR },
      )
    },
    async deleteDocument(collection, id) {
      assertWrite(collection)
      const result = await deleteDocument(collection, id, {
        actor: SYSTEM_ACTOR,
      })
      return result === true
    },
    unpublishDocument(collection, id) {
      assertWrite(collection)
      return unpublishDocument(collection, id, {
        actor: SYSTEM_ACTOR,
      }) as Promise<Doc>
    },
  }
}

// --- running handlers + failure handling ------------------------------------

/** AI-mode handlers are delivered by the admin package (Phase B), not core. */
function isDeliverableHere(def: ResolvedHandler): boolean {
  return typeof def.run === 'function'
}

async function emitHandlerEvent(
  storage: StorageAdapter,
  type: 'handler.failed' | 'handler.disabled',
  payload: { handlerId: string; error: string; attempts: number },
): Promise<void> {
  await storage.transaction((tx) =>
    enqueueEvent(tx, {
      type,
      actor: SYSTEM_ACTOR,
      occurredAt: new Date().toISOString(),
      payload,
    }),
  )
}

async function recordFailure(
  storage: StorageAdapter,
  def: ResolvedHandler,
  error: unknown,
  attempts: number,
): Promise<void> {
  const message = error instanceof Error ? error.message : String(error)
  cmsLogger().error(
    `[tanstack-cms] event handler "${def.id}" failed (attempt ${attempts})`,
    error,
  )
  const state = await getHandlerState(storage, def.id)
  const failures = state.failures + 1
  const disableAfter = def.disableAfter ?? settings().disableAfter
  const disabled = failures >= disableAfter
  await setHandlerState(storage, def.id, { disabled, failures })
  await emitHandlerEvent(storage, 'handler.failed', {
    handlerId: def.id,
    error: message,
    attempts,
  })
  if (disabled) {
    cmsLogger().warn(
      `[tanstack-cms] event handler "${def.id}" auto-disabled after ${failures} consecutive failures`,
    )
    await emitHandlerEvent(storage, 'handler.disabled', {
      handlerId: def.id,
      error: message,
      attempts: failures,
    })
  }
}

function backoffDelay(attempts: number, baseMs: number, maxMs: number): number {
  const cap = Math.min(maxMs, baseMs * 2 ** (attempts - 1))
  // Full-ish jitter: a random point in the upper half of the window, so
  // retries spread out without collapsing to ~0.
  return Math.round(cap * (0.5 + Math.random() * 0.5))
}

type Outcome = 'done' | 'retry' | 'dead'

/** Record a retry or dead-letter for an event (shared by handlers + webhooks). */
async function rescheduleOrDeadLetter(
  storage: StorageAdapter,
  rec: EventRecord,
  maxAttempts: number,
  error: string,
): Promise<'retry' | 'dead'> {
  const attempts = rec.attempts + 1
  if (attempts >= maxAttempts) {
    await storage.deadLetterEvent?.({ ...rec, attempts }, error)
    return 'dead'
  }
  const { baseRetryMs, maxRetryMs } = settings()
  const nextAttemptAt = new Date(
    Date.now() + backoffDelay(attempts, baseRetryMs, maxRetryMs),
  ).toISOString()
  await storage.markEventFailed?.(rec.id, attempts, nextAttemptAt, error)
  return 'retry'
}

/**
 * Deliver one `webhook` outbox row: a single HTTP attempt to the pinned hook,
 * marked done on success and otherwise retried/dead-lettered with the same
 * backoff as handler events. A hook that is no longer configured, or a
 * non-retryable HTTP response (4xx other than 429), dead-letters immediately —
 * retrying cannot help.
 */
async function deliverWebhookRecord(
  storage: StorageAdapter,
  rec: EventRecord,
): Promise<Outcome> {
  // oxlint-disable-next-line eslint-js/no-restricted-syntax -- stored JSON column round-trips through the WebhookEventData shape written by enqueueWebhooks
  const data = rec.data as unknown as WebhookEventData
  const hooks: Array<CmsWebhook> = getCmsConfig().webhooks ?? []
  const hook = hooks[data.hookIndex]
  if (!hook) {
    await storage.deadLetterEvent?.(
      rec,
      `Webhook #${data.hookIndex} (${data.url}) is no longer configured`,
    )
    return 'dead'
  }
  const attempt = await deliverWebhookOnce(hook, data.payload, rec.id)
  if (attempt.ok) {
    await storage.markEventDone?.(rec.id)
    return 'done'
  }
  const error = attempt.error ?? `HTTP ${attempt.status ?? 'error'}`
  cmsLogger().warn(
    `[tanstack-cms] webhook ${data.payload.event} → ${data.url} failed (attempt ${rec.attempts + 1}): ${error}`,
    {
      event: data.payload.event,
      collection: data.payload.collection,
      id: data.payload.id,
    },
  )
  // A definitive client error (non-retryable) will fail identically forever;
  // dead-letter it rather than burning the full attempt budget.
  const maxAttempts = attempt.retryable ? settings().maxAttempts : 1
  return rescheduleOrDeadLetter(storage, rec, maxAttempts, error)
}

async function deliver(
  storage: StorageAdapter,
  rec: EventRecord,
): Promise<Outcome> {
  if (rec.type === WEBHOOK_EVENT_TYPE) {
    return deliverWebhookRecord(storage, rec)
  }
  const env = toEnvelope(rec)
  const matched = matchingHandlers(env).filter(isDeliverableHere)

  // Only non-disabled handlers run; a disabled one is simply skipped so the
  // event can still succeed for the others.
  const active: Array<ResolvedHandler> = []
  for (const def of matched) {
    if (!(await getHandlerState(storage, def.id)).disabled) active.push(def)
  }

  const nextDepth = (env.causationDepth ?? 0) + 1
  const data = rec.data as Record<string, JsonValue>
  const deliveries: NonNullable<EventData['deliveries']> = Object.assign(
    Object.create(null) as NonNullable<EventData['deliveries']>,
    data.deliveries,
  )
  let retry = false

  for (const def of active) {
    const prior = deliveries[def.id]
    if (prior && prior.status !== 'retry') continue
    const run = def.run
    if (!run) continue
    // Legacy/custom outboxes without a ledger retain their bounded event count.
    // A newly registered handler on an existing ledger starts its own count.
    const attempts =
      (prior?.attempts ?? (data.deliveries === undefined ? rec.attempts : 0)) +
      1
    const client = scopedClient(def)
    try {
      await runWithCausation({ causationId: env.id, depth: nextDepth }, () =>
        Promise.resolve(
          run({ event: env, cms: client, access: client.access }),
        ),
      )
      const state = await getHandlerState(storage, def.id)
      if (state.failures > 0) {
        await setHandlerState(storage, def.id, { disabled: false, failures: 0 })
      }
      deliveries[def.id] = { attempts, status: 'done', error: null }
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      const status =
        attempts >= (def.maxAttempts ?? settings().maxAttempts)
          ? 'dead'
          : 'retry'
      deliveries[def.id] = { attempts, status, error }
      retry ||= status === 'retry'
      await recordFailure(storage, def, err, attempts)
    }
  }

  const updated = { ...rec, data: { ...data, deliveries } }
  const failed = Object.values(deliveries).filter((d) => d.status === 'dead')
  const error = Object.values(deliveries)
    .map((d) => d.error)
    .filter(Boolean)
    .join('; ')
  if (!retry && failed.length === 0) {
    await storage.markEventDone?.(rec.id)
    return 'done'
  }

  const attempts = rec.attempts + 1
  if (!retry) {
    await storage.deadLetterEvent?.({ ...updated, attempts }, error)
    return 'dead'
  }
  const { baseRetryMs, maxRetryMs } = settings()
  const nextAttemptAt = new Date(
    Date.now() + backoffDelay(attempts, baseRetryMs, maxRetryMs),
  ).toISOString()
  await storage.markEventFailed?.(
    rec.id,
    attempts,
    nextAttemptAt,
    error,
    updated.data,
  )
  return 'retry'
}

// --- cron -------------------------------------------------------------------

function scheduleId(handlerId: string): string {
  return `sched:${handlerId}`
}

/** Create/update/remove schedule rows to match the configured cron handlers. */
async function syncSchedules(
  storage: StorageAdapter,
  nowIso: string,
): Promise<void> {
  if (!storage.listSchedules || !storage.upsertSchedule) return
  const cronHandlers = eventHandlers().filter(
    (h) => h.on === 'cron' && typeof h.schedule === 'string',
  )
  const existing = await storage.listSchedules()
  const byId = new Map(existing.map((s) => [s.id, s]))
  for (const h of cronHandlers) {
    const id = scheduleId(h.id)
    const cron = h.schedule as string
    const current = byId.get(id)
    // Keep a surviving row's next_run_at (so schedules persist across
    // restarts); only (re)compute it when the row is new or its cron changed.
    if (!current || current.cron !== cron || current.handlerId !== h.id) {
      await storage.upsertSchedule({
        id,
        handlerId: h.id,
        cron,
        nextRunAt: nextCronRun(cron, new Date(nowIso)).toISOString(),
        payload: null,
      })
    }
  }
  await storage.deleteSchedulesExcept?.(
    cronHandlers.map((h) => scheduleId(h.id)),
  )
}

/**
 * Advance every due schedule and enqueue its `cron` event, atomically, so two
 * dispatchers never double-fire the same tick (the transaction that advances
 * `next_run_at` is the one that enqueues the event).
 */
async function tickCron(
  storage: StorageAdapter,
  nowIso: string,
): Promise<void> {
  if (!storage.dueSchedules) return
  await syncSchedules(storage, nowIso)
  await storage.transaction(async (tx) => {
    const due = (await tx.dueSchedules?.(nowIso)) ?? []
    for (const s of due) {
      const next = nextCronRun(s.cron, new Date(nowIso)).toISOString()
      await tx.setScheduleNextRun?.(s.id, next)
      await enqueueEvent(tx, {
        type: 'cron',
        actor: 'scheduler',
        occurredAt: nowIso,
        payload: {
          schedule: s.cron,
          runAt: s.nextRunAt,
          handlerId: s.handlerId,
        },
      })
    }
  })
}

// --- the public drain -------------------------------------------------------

export interface DispatchResult {
  claimed: number
  delivered: number
  retried: number
  deadLettered: number
}

/**
 * Drain the outbox once: run the cron tick, then claim and deliver due events
 * in batches until none remain due. Safe to call concurrently (the claim
 * protocol hands disjoint rows to each caller) and from a cron job on an idle
 * site. Runs regardless of `events.dispatch` mode.
 */
export async function runEventDispatch(options?: {
  now?: string
  limit?: number
}): Promise<DispatchResult> {
  const storage = await getStorage({ dispatch: false })
  const nowIso = options?.now ?? new Date().toISOString()
  const batch = options?.limit ?? settings().batchSize

  // Recover events a crashed dispatcher left `claimed`.
  const staleCutoff = new Date(
    new Date(nowIso).getTime() - STALE_CLAIM_MS,
  ).toISOString()
  await storage.reclaimStaleEvents?.(staleCutoff)

  await tickCron(storage, nowIso)

  const result: DispatchResult = {
    claimed: 0,
    delivered: 0,
    retried: 0,
    deadLettered: 0,
  }
  if (!storage.claimEvents) return result

  for (;;) {
    const events = await storage.claimEvents(nowIso, batch)
    if (events.length === 0) break
    result.claimed += events.length
    for (const rec of events) {
      const outcome = await deliver(storage, rec)
      if (outcome === 'done') result.delivered++
      else if (outcome === 'retry') result.retried++
      else result.deadLettered++
    }
    if (events.length < batch) break
  }
  return result
}

/** Dead-lettered events (admin / debugging). */
export async function listDeadLetterEvents(options?: {
  limit?: number
  offset?: number
}) {
  const storage = await getStorage()
  return (await storage.listDeadLetters?.(options)) ?? []
}

/** The persisted cron schedules (admin / debugging). */
export async function listEventSchedules(): Promise<Array<ScheduleRecord>> {
  const storage = await getStorage()
  return (await storage.listSchedules?.()) ?? []
}

// --- background auto-dispatch ----------------------------------------------

interface DispatchRunner {
  draining?: Promise<void>
  rerun: boolean
  stopped: boolean
  timer: ReturnType<typeof setInterval>
}

const runners = new Map<ResolvedCmsConfig, DispatchRunner>()

async function drain(
  config: ResolvedCmsConfig,
  runner: DispatchRunner,
): Promise<void> {
  if (runner.draining) {
    // A kick arrived mid-drain; make sure we sweep again once this pass ends.
    runner.rerun = true
    return
  }
  runner.draining = runWithCmsConfig(config, async () => {
    do {
      runner.rerun = false
      try {
        await runEventDispatch()
      } catch (err) {
        cmsLogger().error('[tanstack-cms] event dispatch failed', err)
      }
    } while (runner.rerun && !runner.stopped)
  })
  try {
    await runner.draining
  } finally {
    runner.draining = undefined
  }
}

async function stopDispatch(): Promise<void> {
  for (const runner of runners.values()) {
    runner.stopped = true
    clearInterval(runner.timer)
  }
  await Promise.all(
    [...runners.values()].map((runner) => runner.draining ?? Promise.resolve()),
  )
  runners.clear()
}

/**
 * Nudge a background drain. No-op in `manual` dispatch mode or when the outbox
 * has no possible work (no event handlers and no webhooks — webhooks also ride
 * the outbox now). De-duplicated: concurrent kicks coalesce into one drain that
 * re-runs if work arrived while it was busy.
 */
export function kickDispatch(): void {
  let cfg
  try {
    cfg = getCmsConfig()
  } catch {
    return
  }
  if ((cfg.events?.dispatch ?? 'auto') !== 'auto') return
  const hasHandlers = (cfg.eventHandlers?.length ?? 0) > 0
  const hasWebhooks = (cfg.webhooks?.length ?? 0) > 0
  if (!hasHandlers && !hasWebhooks) return
  let runner = runners.get(cfg)
  if (!runner) {
    const timer = setInterval(() => runWithCmsConfig(cfg, kickDispatch), 1000)
    timer.unref()
    runner = { rerun: false, stopped: false, timer }
    runners.set(cfg, runner)
  }
  if (!runner.stopped) void drain(cfg, runner)
}

registerDispatchKick(kickDispatch)
registerDispatchStop(stopDispatch)
