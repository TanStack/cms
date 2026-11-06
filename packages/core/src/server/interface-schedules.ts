import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { getCmsConfig } from '../config'
import { interfaceScheduleSchema } from '../interfaces'
import { hasPermission } from '../lib/access'
import type { EventHandlerContext } from '../events'
import type { CmsOpContext } from '../ops'
import type { Doc } from '../schema'
import { CmsError } from '../errors'
import { nextCronRun } from '../lib/cron'
import { interfaceCollectionName, executeInterface } from './interfaces'
import { getStorage } from './storage'
import { commitDocument, searchAs } from './store'
import { readCommittedAs } from './store/read'
import { systemContext, withMode } from './access-context'
import { assertCollectionAccess, recordAdminAudit } from './auth'

/** Interface runs need the caller's session, not a read context. */
type InterfaceOpContext = Omit<CmsOpContext, 'access'>

/** Reads whose access the caller checks against the session itself. */
const SCHEDULE_READ = systemContext('interface schedules')

const statusSchema = z.object({
  generation: z.string(),
  nextRunAt: z.string(),
  paused: z.boolean().default(false),
  pausedBy: z.enum(['admin', 'failure']).optional(),
  failures: z.number().int().min(0).default(0),
  lastRunAt: z.string().optional(),
  lastRevision: z.number().optional(),
  lastError: z.string().optional(),
  retryAt: z.string().optional(),
})
export type InterfaceScheduleStatus = z.infer<typeof statusSchema>
const key = (id: string) =>
  `cms:interface:schedule:${interfaceCollectionName()}:${id}`
function generation(doc: Doc) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        doc.definition,
        doc.schedule,
        doc.scheduleOwner,
        doc.title,
      ]),
    )
    .digest('hex')
}
function clock(now?: string) {
  const date = new Date(now ?? Date.now())
  if (!Number.isFinite(date.getTime()))
    throw new CmsError('Invalid schedule time.', 'BAD_REQUEST')
  return date
}
async function storedStatus(
  id: string,
): Promise<InterfaceScheduleStatus | null> {
  const raw = await (await getStorage()).getMeta(key(id))
  return raw ? statusSchema.parse(JSON.parse(raw)) : null
}
async function putStatus(id: string, status: InterfaceScheduleStatus | null) {
  await (
    await getStorage()
  ).setMeta(key(id), status ? JSON.stringify(status) : '')
}
function scheduled(doc: Doc | null) {
  return (
    doc?.published === true &&
    doc.kind === 'report' &&
    doc.mode === 'snapshot' &&
    interfaceScheduleSchema.safeParse(doc.schedule).success
  )
}
async function sync(id: string, doc: Doc | null, now: Date) {
  const prior = await storedStatus(id)
  if (!scheduled(doc)) {
    if (prior) await putStatus(id, null)
    return null
  }
  const schedule = interfaceScheduleSchema.parse(doc?.schedule)
  const hash = generation(doc ?? {})
  if (prior?.generation === hash) return prior
  const state: InterfaceScheduleStatus = {
    generation: hash,
    nextRunAt: nextCronRun(schedule.cron, now).toISOString(),
    paused: prior?.pausedBy === 'admin',
    pausedBy: prior?.pausedBy === 'admin' ? 'admin' : undefined,
    failures: 0,
    lastRunAt: prior?.lastRunAt,
    lastRevision: prior?.lastRevision,
  }
  await putStatus(id, state)
  return state
}
function admin(ctx: InterfaceOpContext) {
  if (
    !ctx.session.isAuthenticated ||
    !ctx.session.isAdmin ||
    ctx.session.scope?.collections
  )
    throw new CmsError('An unscoped administrator is required.', 'FORBIDDEN')
}
export async function getInterfaceScheduleStatus(
  id: string,
  ctx: InterfaceOpContext,
) {
  admin(ctx)
  const doc = await readCommittedAs(
    SCHEDULE_READ,
    interfaceCollectionName(),
    id,
  )
  if (!doc) throw new CmsError('Interface not found.', 'NOT_FOUND')
  assertCollectionAccess(ctx.session, interfaceCollectionName(), 'read', doc)
  return {
    schedule: doc.schedule ?? null,
    owner: String(doc.scheduleOwner ?? ''),
    status: await sync(id, doc, clock()),
  }
}
export async function setInterfaceSchedulePaused(
  input: { id: string; paused: boolean; expectedRevision: number },
  ctx: InterfaceOpContext,
) {
  admin(ctx)
  const doc = await readCommittedAs(
    SCHEDULE_READ,
    interfaceCollectionName(),
    input.id,
  )
  if (!scheduled(doc))
    throw new CmsError('This report has no published schedule.', 'BAD_REQUEST')
  assertCollectionAccess(ctx.session, interfaceCollectionName(), 'update', doc)
  if (doc?._revision !== input.expectedRevision)
    throw new CmsError(
      'Report changed. Reload before changing its schedule.',
      'CONFLICT',
    )
  const state = await sync(input.id, doc, clock())
  if (!state) throw new CmsError('Schedule not found.', 'NOT_FOUND')
  const next = {
    ...state,
    paused: input.paused,
    pausedBy: input.paused ? ('admin' as const) : undefined,
    failures: 0,
    retryAt: undefined,
  }
  await putStatus(input.id, next)
  await recordAdminAudit({
    action: input.paused
      ? 'interface.schedule.paused'
      : 'interface.schedule.resumed',
    target: input.id,
    actor: ctx.session.user?.id,
  })
  return next
}
async function capture(
  id: string,
  doc: Doc,
  ctx: InterfaceOpContext,
  runKey: string,
) {
  const collection = interfaceCollectionName()
  assertCollectionAccess(ctx.session, collection, 'update', doc)
  assertCollectionAccess(ctx.session, collection, 'publish', doc)
  if (doc.snapshotRunKey === runKey) return doc
  if (await (await getStorage()).getPendingFor(collection, id))
    throw new CmsError(
      'Report edits are awaiting review. Scheduled refresh is waiting.',
      'CONFLICT',
    )
  const rendered = await executeInterface(doc.definition, {}, ctx)
  if (
    rendered.evidence.collections.some(
      (name) =>
        typeof getCmsConfig().collections[name].access?.read === 'function',
    )
  )
    throw new CmsError(
      'Use live mode for collections with per-document read rules.',
      'VALIDATION_FAILED',
    )
  const snapshotRef = `cms:interface:snapshot:${randomUUID()}`
  await (await getStorage()).setMeta(snapshotRef, JSON.stringify(rendered))
  // The run receipt commits with the revision. A retry after a crash sees it
  // even when the status metadata could not be updated, avoiding duplicate revisions.
  return commitDocument(
    collection,
    id,
    { ...doc, snapshotRef, snapshotRunKey: runKey },
    {
      session: ctx.session,
      actor: ctx.actor,
      summary: 'Refreshed approved report snapshot',
      expectedRevision: Number(doc._revision),
      expectedPendingVersion: 0,
    },
  )
}
export async function refreshInterfaceSnapshot(
  id: string,
  ctx: InterfaceOpContext,
) {
  admin(ctx)
  const doc = await readCommittedAs(
    SCHEDULE_READ,
    interfaceCollectionName(),
    id,
  )
  if (
    !doc ||
    !doc.published ||
    doc.kind !== 'report' ||
    doc.mode !== 'snapshot'
  )
    throw new CmsError(
      'An approved snapshot report is required.',
      'BAD_REQUEST',
    )
  const next = await capture(id, doc, ctx, `manual:${randomUUID()}`)
  const state = await sync(id, next, clock())
  if (state)
    await putStatus(id, {
      ...state,
      lastRunAt: new Date().toISOString(),
      lastRevision: Number(next._revision),
      lastError: undefined,
      failures: 0,
      retryAt: undefined,
    })
  await recordAdminAudit({
    action: 'interface.snapshot.refreshed',
    target: id,
    actor: ctx.session.user?.id,
  })
  return { revision: Number(next._revision) }
}
/** Run due approved snapshot definitions; no model and no write-capable source binding. */
export async function runInterfaceSchedules(options?: { now?: string }) {
  const now = clock(options?.now)
  const collection = interfaceCollectionName()
  const resolver = getCmsConfig().interfaces?.scheduleSession
  const result = { refreshed: 0, waiting: 0, failed: 0 }
  for (let offset = 0; ; offset += 200) {
    const page = await searchAs(withMode(SCHEDULE_READ, 'live'), {
      collection,
      limit: 200,
      offset,
      sort: { field: 'id' },
    })
    for (const { id, doc } of page.items) {
      const state = await sync(id, doc, now)
      if (
        !state ||
        state.paused ||
        Date.parse(state.nextRunAt) > now.getTime() ||
        (state.retryAt && Date.parse(state.retryAt) > now.getTime())
      )
        continue
      try {
        const session = resolver
          ? await resolver(String(doc.scheduleOwner ?? ''))
          : null
        if (
          !session?.isAuthenticated ||
          !session.isAdmin ||
          session.user?.id !== String(doc.scheduleOwner) ||
          session.scope?.collections ||
          !hasPermission(session, 'content.read')
        )
          throw new CmsError(
            'The schedule owner is unavailable or no longer an unscoped administrator.',
            'FORBIDDEN',
          )
        const next = await capture(
          id,
          doc,
          { session, actor: `scheduler:${session.user?.id ?? 'unknown'}` },
          `${state.generation}:${state.nextRunAt}`,
        )
        await putStatus(id, {
          ...state,
          nextRunAt: nextCronRun(
            interfaceScheduleSchema.parse(doc.schedule).cron,
            now,
          ).toISOString(),
          lastRunAt: now.toISOString(),
          lastRevision: Number(next._revision),
          lastError: undefined,
          failures: 0,
          retryAt: undefined,
        })
        result.refreshed++
      } catch (error) {
        const waiting =
          error instanceof CmsError &&
          (error.code === 'CONFLICT' || error.code === 'FORBIDDEN')
        const failures = waiting ? state.failures : state.failures + 1
        await putStatus(id, {
          ...state,
          failures,
          lastError: (error instanceof Error
            ? error.message
            : String(error)
          ).slice(0, 500),
          retryAt: new Date(
            now.getTime() + Math.min(60, 2 ** Math.min(failures, 6)) * 60000,
          ).toISOString(),
          paused: failures >= 5,
          pausedBy: failures >= 5 ? 'failure' : undefined,
        })
        if (waiting) result.waiting++
        else result.failed++
      }
    }
    if (page.items.length < 200) break
  }
  return result
}
/** Durable cron/config events use the current published document, never the queued payload. */
export async function handleInterfaceScheduleEvent({
  event,
}: EventHandlerContext) {
  if (event.type === 'cron') {
    await runInterfaceSchedules({ now: event.occurredAt })
    return
  }
  if (event.collection !== interfaceCollectionName() || !event.documentId)
    return
  await sync(
    event.documentId,
    await readCommittedAs(
      SCHEDULE_READ,
      interfaceCollectionName(),
      event.documentId,
    ),
    clock(),
  )
}
