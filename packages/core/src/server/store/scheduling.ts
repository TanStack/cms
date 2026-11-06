/**
 * Scheduled publishing and unpublishing.
 *
 * Server-only.
 */
import { emitCmsEvent } from '../events'
import { enqueueDocumentChange } from '../outbox'
import { CmsError } from '../../errors'
import { cmsLogger } from '../../config'
import { upgradeStoredDoc } from '../content-migrations'
import {
  getStorage,
  notifyStorageCommit,
  registerScheduledSweep,
} from '../storage'
import {
  checkFieldRules,
  collections,
  recordAudit,
  recordRevision,
  runAfterChange,
  runPreValidate,
  runPostValidate,
  validate,
  writeDocument,
} from './internal'
import { readDocument } from './read'
import { stageWrite } from './review'
import { commitDocument } from './write'
import type { Doc } from '../../schema'
import type { IndexedDocumentRecord, StorageAdapter } from '../../storage/types'
import type { Pending } from './internal'

function sealScheduledDoc(doc: Doc, mode: 'publish' | 'unpublish'): Doc {
  if (mode === 'publish') return { ...doc, published: true }
  const { unpublishAt: _done, ...rest } = doc
  return { ...rest, published: false }
}

async function applyScheduledDocument(
  storage: StorageAdapter,
  row: IndexedDocumentRecord,
  nowIso: string,
  mode: 'publish' | 'unpublish',
  summary: string,
): Promise<boolean> {
  const col = collections()[row.collection]
  const current = await upgradeStoredDoc(row.collection, row.id, row.doc)
  let next = sealScheduledDoc(current, mode)
  if (col) {
    next = validate(
      col,
      await runPreValidate(col, next, row.id, 'update', 'scheduler'),
    )
    await checkFieldRules(storage, col, row.id, next)
  }
  next = await runPostValidate(col, next, row.id, 'update', 'scheduler')
  next = sealScheduledDoc(next, mode)
  if (col) next = { ...next, ...validate(col, next) }
  if (col) await checkFieldRules(storage, col, row.id, next)
  const committed = await storage.transaction(async (tx) => {
    const live = await tx.getDocument(row.collection, row.id)
    if (
      !live ||
      live.doc._revision !== row.doc._revision ||
      (mode === 'publish'
        ? live.published || live.publishAt !== row.publishAt
        : !live.published || live.unpublishAt !== row.unpublishAt)
    )
      return null
    if (col) await checkFieldRules(tx, col, row.id, next, { validators: false })
    const revision = (await tx.maxRevision(row.collection, row.id)) + 1
    const doc: Doc = {
      ...sealScheduledDoc(next, mode),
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
      summary,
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
    await enqueueDocumentChange(tx, {
      collection: row.collection,
      id: row.id,
      actor: 'scheduler',
      before: current,
      after: doc,
      occurredAt: nowIso,
    })
    return doc
  })
  if (!committed) return false
  notifyStorageCommit()
  await runAfterChange(col, {
    doc: committed,
    id: row.id,
    operation: 'update',
    actor: 'scheduler',
  })
  const event = mode === 'publish' ? 'publish' : 'unpublish'
  emitCmsEvent('change', {
    collection: row.collection,
    id: row.id,
    actor: 'scheduler',
    doc: committed,
  })
  emitCmsEvent(event, {
    collection: row.collection,
    id: row.id,
    actor: 'scheduler',
    doc: committed,
  })
  return true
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
        storage,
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
        storage,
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
