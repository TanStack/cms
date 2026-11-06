/**
 * Scheduled publishing and unpublishing.
 *
 * Server-only.
 */
import { CmsError } from '../../errors'
import { cmsLogger } from '../../config'
import { systemContext } from '../access-context'
import { getStorage, registerScheduledSweep } from '../storage'
import { executeStrategyWrite } from './document-state'
import { readDocument } from './read'
import { stageWrite } from './review'
import { commitDocument } from './write'
import type { Doc } from '../../schema'
import type { IndexedDocumentRecord, StorageAdapter } from '../../storage/types'
import type { Pending } from './internal'

const SCHEDULER = systemContext('scheduled publishing', { actor: 'scheduler' })

/**
 * Fire the strategy's `publish` / `unpublish` action as the scheduler. Skips
 * (returns false) when the document changed since the sweep found it due.
 */
async function applyScheduledDocument(
  row: IndexedDocumentRecord,
  nowIso: string,
  mode: 'publish' | 'unpublish',
  summary: string,
): Promise<boolean> {
  const outcome = await executeStrategyWrite({
    ctx: SCHEDULER,
    by: 'scheduler',
    collection: row.collection,
    docId: row.id,
    action: { type: mode },
    summary,
    at: nowIso,
    async precondition(_tx, readLive) {
      const live = await readLive()
      const due =
        live !== null &&
        live.doc._revision === row.doc._revision &&
        (mode === 'publish'
          ? !live.published && live.publishAt === row.publishAt
          : live.published && live.unpublishAt === row.unpublishAt)
      return due
    },
  })
  return !outcome.skipped
}

export interface ScheduledPublishResult {
  collection: string
  id: string
  publishedAt: string
}

async function publishDue(
  storage: StorageAdapter,
  nowIso: string = new Date().toISOString(),
): Promise<Array<ScheduledPublishResult>> {
  const due = await storage.findDueScheduled(nowIso)
  const out: Array<ScheduledPublishResult> = []
  for (const row of due) {
    const publishAt =
      typeof row.doc.publishAt === 'string' ? row.doc.publishAt : ''
    if (!publishAt || row.doc.published || publishAt > nowIso) continue
    try {
      const changed = await applyScheduledDocument(
        row,
        nowIso,
        'publish',
        `Auto-published on schedule (${publishAt})`,
      )
      if (changed)
        out.push({
          collection: row.collection,
          id: row.id,
          publishedAt: nowIso,
        })
    } catch (err) {
      cmsLogger().error(
        `[tanstack-cms] scheduled publish failed for ${row.collection}/${row.id}:`,
        err,
      )
    }
  }

  for (const row of await storage.findDueUnpublish(nowIso)) {
    const unpublishAt = row.unpublishAt ?? ''
    if (!unpublishAt || unpublishAt > nowIso) continue
    try {
      await applyScheduledDocument(
        row,
        nowIso,
        'unpublish',
        `Auto-unpublished on schedule (${unpublishAt})`,
      )
    } catch (err) {
      cmsLogger().error(
        `[tanstack-cms] scheduled unpublish failed for ${row.collection}/${row.id}:`,
        err,
      )
    }
  }
  return out
}

registerScheduledSweep(publishDue)

/**
 * Publish every scheduled draft whose `publishAt <= nowIso`, and unpublish
 * every live document whose `unpublishAt <= nowIso`. Also runs
 * automatically (throttled to once per second) as the store is used; call it
 * from a cron job for exact timing on idle sites.
 */
export async function runScheduledPublishing(
  nowIso?: string,
): Promise<Array<ScheduledPublishResult>> {
  return publishDue(await getStorage(), nowIso)
}

/** Set (or clear with `null`/`""`) a document's `publishAt` schedule. */
export async function scheduleDocument(
  collectionName: string,
  docId: string,
  publishAt: string | null,
  options?: { actor?: string; stage?: boolean },
): Promise<Doc | Pending> {
  const existing = await readDocument(collectionName, docId)
  if (!existing) {
    throw new CmsError(
      `No ${collectionName} document with id "${docId}".`,
      'NOT_FOUND',
    )
  }
  const clean = publishAt && publishAt.trim() !== '' ? publishAt.trim() : ''
  if (clean && Number.isNaN(Date.parse(clean))) {
    throw new CmsError(`Invalid publishAt datetime: "${clean}"`, 'BAD_REQUEST')
  }
  const isFuture = clean !== '' && clean > new Date().toISOString()
  const next: Record<string, unknown> = {
    ...existing,
    publishAt: clean || undefined,
    ...(isFuture ? { published: false } : {}),
  }
  const instruction = clean
    ? `Schedule publish for ${clean}`
    : 'Clear publish schedule'
  if (options?.stage) {
    return stageWrite({
      collection: collectionName,
      docId,
      type: 'update',
      doc: next,
      actor: options.actor ?? 'agent',
      instruction,
    })
  }
  return commitDocument(collectionName, docId, next, {
    actor: options?.actor ?? 'human',
    summary: instruction,
  })
}
