/**
 * Scheduled publishing and unpublishing.
 *
 * Server-only.
 */
import { emitCmsEvent } from '../events'
import { CmsError } from '../../errors'
import { upgradeStoredDoc } from '../content-migrations'
import { getStorage, registerScheduledSweep } from '../storage'
import { recordAudit, recordRevision, writeDocument } from './internal'
import { readDocument } from './read'
import { stageWrite } from './review'
import { commitDocument } from './write'
import type { Doc } from '../../schema'
import type { StorageAdapter } from '../../storage/types'
import type { Pending } from './internal'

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
    const current = await upgradeStoredDoc(row.collection, row.id, row.doc)
    await storage.transaction(async (tx) => {
      const revision = (await tx.maxRevision(row.collection, row.id)) + 1
      const doc: Doc = {
        ...current,
        published: true,
        _revision: revision,
        _updatedAt: nowIso,
      }
      await writeDocument(tx, row.collection, row.id, doc, nowIso)
      await recordRevision(tx, {
        collection: row.collection,
        docId: row.id,
        revision,
        doc,
        actor: 'scheduler',
        summary: `Auto-published on schedule (${publishAt})`,
        at: nowIso,
      })
      await recordAudit(tx, {
        collection: row.collection,
        docId: row.id,
        type: 'update',
        actor: 'scheduler',
        decision: 'approved',
        at: nowIso,
      })
    })
    out.push({ collection: row.collection, id: row.id, publishedAt: nowIso })
    emitCmsEvent('publish', {
      collection: row.collection,
      id: row.id,
      actor: 'scheduler',
    })
  }

  for (const row of await storage.findDueUnpublish(nowIso)) {
    const unpublishAt = row.unpublishAt ?? ''
    if (!unpublishAt || unpublishAt > nowIso) continue
    const current = await upgradeStoredDoc(row.collection, row.id, row.doc)
    await storage.transaction(async (tx) => {
      const revision = (await tx.maxRevision(row.collection, row.id)) + 1
      const { unpublishAt: _done, ...rest } = current
      const doc: Doc = {
        ...rest,
        published: false,
        _revision: revision,
        _updatedAt: nowIso,
      }
      await writeDocument(tx, row.collection, row.id, doc, nowIso)
      await recordRevision(tx, {
        collection: row.collection,
        docId: row.id,
        revision,
        doc,
        actor: 'scheduler',
        summary: `Auto-unpublished on schedule (${unpublishAt})`,
        at: nowIso,
      })
      await recordAudit(tx, {
        collection: row.collection,
        docId: row.id,
        type: 'update',
        actor: 'scheduler',
        decision: 'approved',
        at: nowIso,
      })
    })
    emitCmsEvent('unpublish', {
      collection: row.collection,
      id: row.id,
      actor: 'scheduler',
    })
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
