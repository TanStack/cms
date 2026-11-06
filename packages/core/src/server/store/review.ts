/**
 * The review gate: staging writes, drafts, approving and rejecting
 * pending changes, and the audit log.
 *
 * Server-only.
 */
import { randomUUID } from 'node:crypto'
import { emitCmsEvent } from '../events'
import { queueNotification } from '../notifications'
import { enqueueDocumentChange, enqueueEvent } from '../outbox'
import { deleteAssetBlob } from '../media-store'
import { CmsError } from '../../errors'
import { getCmsConfig } from '../../config'
import { assetCollectionName, emptyDoc } from '../../schema'
import {
  stampContentVersion,
  upgradeIncomingDoc,
  upgradeStoredDoc,
} from '../content-migrations'
import { getStorage, notifyStorageCommit } from '../storage'
import {
  applyPostRead,
  assertExpectedRevision,
  assertSingletonSlot,
  checkFieldRules,
  emitCommit,
  recordAudit,
  recordRevision,
  requireWritableCollection,
  runAfterChange,
  runAfterDelete,
  runPreValidate,
  runPostValidate,
  runPreDelete,
  validate,
  writeDocument,
} from './internal'
import { readDocument } from './read'
import { commitDeletion } from './write'
import { assertCollectionAccess } from '../auth'
import { protectWrite } from '../access'
import { systemContext } from '../access-context'
import type { CmsSession } from '../../lib/auth'
import type { Doc } from '../../schema'
import type { PendingSource, StorageOps, WriteType } from '../../storage/types'
import type { AuditEntry, Pending } from './internal'

export interface StageWriteArgs {
  collection: string
  docId: string
  type: WriteType
  doc: Record<string, unknown>
  actor: string
  instruction?: string
  source?: PendingSource
  expectedRevision?: number
  expectedPendingVersion?: number
}

/**
 * Validate and stage a write in the review queue. Nothing touches committed
 * documents until someone approves. A second staged write for the same
 * document coalesces into the existing pending entry.
 */
const STAGE_BEFORE_READ = systemContext('stageWrite: the committed document')

export async function stageWrite(args: StageWriteArgs): Promise<Pending> {
  const collection = requireWritableCollection(args.collection)
  const storage = await getStorage()
  const beforeRow = await storage.getDocument(args.collection, args.docId)
  const before = beforeRow
    ? await applyPostRead(
        args.collection,
        args.docId,
        beforeRow.doc,
        STAGE_BEFORE_READ,
      )
    : null
  const existing = await storage.getPendingFor(args.collection, args.docId)

  let type: WriteType
  let after: Doc
  if (args.type === 'delete') {
    if (!before && !existing) {
      throw new CmsError(
        `No ${args.collection} document with id "${args.docId}".`,
        'NOT_FOUND',
      )
    }
    type = 'delete'
    after = before ?? existing?.after ?? {}
  } else {
    if (!before) await assertSingletonSlot(storage, collection, args.docId)
    type = before ? 'update' : 'create'
    const incoming = await upgradeIncomingDoc(
      args.collection,
      args.docId,
      args.doc as Doc,
    )
    after = validate(
      collection,
      await runPreValidate(
        collection,
        { ...emptyDoc(collection), ...incoming },
        args.docId,
        type,
        args.actor,
      ),
    )
    await checkFieldRules(storage, collection, args.docId, after)
    after = stampContentVersion(args.collection, after)
  }

  const baseRevision =
    typeof beforeRow?.doc._revision === 'number'
      ? beforeRow.doc._revision
      : undefined
  const source = args.source ?? 'agent'
  // A draft is the author's own private save; it has not "entered review".
  const entersReview = source !== 'draft'
  let shouldAutoApprove = false
  if (entersReview) {
    try {
      const rule = getCmsConfig().review?.autoApprove
      if (typeof rule === 'boolean') {
        shouldAutoApprove = rule
      } else if (typeof rule === 'function') {
        shouldAutoApprove = Boolean(
          await rule({
            collection: args.collection,
            docId: args.docId,
            type,
            actor: args.actor,
            source,
          }),
        )
      }
    } catch {
      shouldAutoApprove = false
    }
  }
  const pending = await storage.transaction(async (tx) => {
    const current = await tx.getDocument(args.collection, args.docId)
    assertExpectedRevision(
      current?.doc ?? null,
      args.expectedRevision ?? baseRevision ?? 0,
    )
    if (!current) await assertSingletonSlot(tx, collection, args.docId)
    if (args.type !== 'delete')
      await checkFieldRules(tx, collection, args.docId, after, {
        validators: false,
      })
    const latest = await tx.getPendingFor(args.collection, args.docId)
    if (
      args.expectedPendingVersion !== undefined &&
      args.expectedPendingVersion !== (latest?.version ?? 0)
    )
      throw new CmsError(
        'The pending document changed. Reload it before saving.',
        'CONFLICT',
      )
    const record: Pending = {
      id: latest?.id ?? randomUUID(),
      version: (latest?.version ?? 0) + 1,
      collection: args.collection,
      docId: args.docId,
      type,
      before: latest ? (latest.before ?? before) : before,
      after,
      actor: args.actor,
      instruction: args.instruction,
      createdAt: new Date().toISOString(),
      source,
      baseRevision: latest?.baseRevision ?? baseRevision,
    }
    await tx.putPending(record)
    // Record the "entered review" event in the same transaction as the stage,
    // so a durable handler and the notifier see every submission exactly once.
    if (entersReview && !shouldAutoApprove && !latest) {
      await enqueueEvent(tx, {
        type: 'review.submitted',
        collection: record.collection,
        documentId: record.docId,
        actor: record.actor,
        occurredAt: record.createdAt,
        payload: {
          pendingId: record.id,
          type: record.type,
          source: record.source,
          ...(record.instruction ? { instruction: record.instruction } : {}),
        },
      })
    }
    return record
  })
  if (shouldAutoApprove) {
    return approve(pending.id, { approver: 'auto-approve', force: true })
  }
  // Fire the notification off the write path (coalesced re-stages of an
  // existing proposal do not re-notify — only the first submission does).
  if (entersReview && pending.version === 1) {
    const assignee =
      typeof pending.after._assignee === 'string'
        ? pending.after._assignee
        : typeof before?._assignee === 'string'
          ? before._assignee
          : undefined
    queueNotification({
      type: 'review.submitted',
      collection: pending.collection,
      documentId: pending.docId,
      actor: pending.actor,
      ...(assignee ? { recipient: assignee } : {}),
      title: `${pending.collection}/${pending.docId} entered review (${pending.type})`,
      at: pending.createdAt,
    })
  }
  return pending
}

export async function listPending(options?: {
  limit?: number
  offset?: number
}): Promise<Array<Pending>> {
  const storage = await getStorage()
  return storage.listPending(options)
}

export async function getPending(pendingId: string): Promise<Pending | null> {
  const storage = await getStorage()
  return storage.getPending(pendingId)
}

export interface ApproveOptions {
  publish?: boolean
  /** Who approved (recorded on the audit entry). Defaults to the proposer. */
  approver?: string
  /**
   * Approve even if the live document changed after the proposal was staged,
   * overwriting those changes. Without it, a stale proposal is a `CONFLICT`.
   */
  force?: boolean
  forceDelete?: boolean
  expectedVersion?: number
  session?: CmsSession
}

async function assertPendingCurrent(
  tx: StorageOps,
  pending: Pending,
  force: boolean | undefined,
): Promise<void> {
  const current = await tx.getPending(pending.id)
  if (!current || (current.version ?? 0) !== (pending.version ?? 0)) {
    throw new CmsError(
      'This proposal was decided or changed. Reload the review queue.',
      'CONFLICT',
    )
  }
  if (force) return
  const live = await tx.getDocument(pending.collection, pending.docId)
  const actual =
    typeof live?.doc._revision === 'number' ? live.doc._revision : 0
  const base = pending.baseRevision ?? 0
  if (actual !== base) {
    throw new CmsError(
      `${pending.collection}/${pending.docId} changed after this proposal was staged (proposed against revision ${base}, now at revision ${actual}). Reject it, or approve with force to overwrite the newer version.`,
      'CONFLICT',
      { baseRevision: base, actualRevision: actual },
    )
  }
}

/** Commit a staged change: writes the document, a revision, and an audit entry. */
export async function approve(
  pendingId: string,
  options?: ApproveOptions,
): Promise<Pending> {
  const storage = await getStorage()
  const pending = await storage.getPending(pendingId)
  if (!pending) {
    throw new CmsError(`Unknown pending change: ${pendingId}`, 'NOT_FOUND')
  }
  if (
    options?.expectedVersion !== undefined &&
    options.expectedVersion !== (pending.version ?? 0)
  )
    throw new CmsError(
      'This proposal changed. Reload the review queue.',
      'CONFLICT',
    )
  await assertPendingCurrent(storage, pending, options?.force)
  const collection = requireWritableCollection(pending.collection)
  const now = new Date().toISOString()
  const auditActor = options?.approver
    ? `${pending.actor} (approved by ${options.approver})`
    : pending.actor

  if (pending.type === 'delete') {
    await runPreDelete(collection, pending.docId, pending.actor)
    const deleted = await storage.transaction(async (tx) => {
      await assertPendingCurrent(tx, pending, options?.force)
      const removed = await commitDeletion(
        tx,
        pending.collection,
        pending.docId,
        {
          actor: pending.actor,
          summary:
            pending.instruction ?? `Approved delete from ${pending.actor}`,
          force: options?.forceDelete,
          auditId: pending.id,
          auditActor,
          session: options?.session,
        },
        now,
      )
      await enqueueEvent(tx, {
        type: 'review.approved',
        collection: pending.collection,
        documentId: pending.docId,
        actor: auditActor,
        occurredAt: now,
        payload: { pendingId: pending.id, type: pending.type },
      })
      return removed
    })
    notifyStorageCommit()
    await runAfterDelete(collection, {
      id: pending.docId,
      actor: pending.actor,
    })
    emitCmsEvent('delete', {
      collection: pending.collection,
      id: pending.docId,
      actor: pending.actor,
      ...(deleted ? { doc: deleted } : {}),
    })
    return pending
  }

  const existingRow = await storage.getDocument(
    pending.collection,
    pending.docId,
  )
  const operation: 'create' | 'update' = existingRow ? 'update' : 'create'
  let doc: Doc = {
    ...(await upgradeStoredDoc(
      pending.collection,
      pending.docId,
      pending.after,
    )),
    ...(typeof options?.publish === 'boolean'
      ? { published: options.publish }
      : {}),
  }
  if (options?.session)
    doc = protectWrite(
      pending.collection,
      doc,
      existingRow?.doc,
      options.session,
    )
  doc = await runPostValidate(
    collection,
    doc,
    pending.docId,
    operation,
    pending.actor,
  )
  doc = { ...doc, ...validate(collection, doc) }
  if (collection) {
    await checkFieldRules(storage, collection, pending.docId, doc)
  }

  const committed = await storage.transaction(async (tx) => {
    await assertPendingCurrent(tx, pending, options?.force)
    if (options?.session) {
      const live = await tx.getDocument(pending.collection, pending.docId)
      assertCollectionAccess(
        options.session,
        pending.collection,
        live ? 'update' : 'create',
        live?.doc ?? doc,
      )
      assertCollectionAccess(
        options.session,
        pending.collection,
        'publish',
        live?.doc ?? doc,
      )
    }
    if (options?.force) {
      const live = await tx.getDocument(pending.collection, pending.docId)
      assertExpectedRevision(
        live?.doc ?? null,
        typeof existingRow?.doc._revision === 'number'
          ? existingRow.doc._revision
          : 0,
      )
    }
    await assertSingletonSlot(tx, collection, pending.docId)
    await checkFieldRules(tx, collection, pending.docId, doc, {
      validators: false,
    })
    const revision =
      (await tx.maxRevision(pending.collection, pending.docId)) + 1
    const final: Doc = { ...doc, _revision: revision, _updatedAt: now }
    await writeDocument(tx, pending.collection, pending.docId, final, now)
    await tx.deletePending(pendingId)
    await recordRevision(tx, {
      collection: pending.collection,
      docId: pending.docId,
      revision,
      doc: final,
      actor: pending.actor,
      summary:
        pending.instruction ?? `Approved ${pending.type} from ${pending.actor}`,
      at: now,
    })
    await recordAudit(tx, {
      id: pending.id,
      collection: pending.collection,
      docId: pending.docId,
      type: pending.type,
      actor: auditActor,
      decision: 'approved',
      at: now,
    })
    await enqueueDocumentChange(tx, {
      collection: pending.collection,
      id: pending.docId,
      actor: pending.actor,
      before: existingRow?.doc ?? null,
      after: final,
      occurredAt: now,
    })
    await enqueueEvent(tx, {
      type: 'review.approved',
      collection: pending.collection,
      documentId: pending.docId,
      actor: auditActor,
      occurredAt: now,
      payload: { pendingId: pending.id, type: pending.type },
    })
    return final
  })
  notifyStorageCommit()
  await runAfterChange(collection, {
    doc: committed,
    id: pending.docId,
    operation,
    actor: pending.actor,
  })
  emitCommit(
    pending.collection,
    pending.docId,
    pending.actor,
    existingRow?.doc ?? null,
    committed,
  )
  return { ...pending, after: committed }
}

/**
 * Save changes to a published document without touching the live version.
 * The draft is a pending change with source `draft`; publish it by
 * committing (`commitDocument`), or throw it away with `discardDraft`.
 */
export async function saveDraft(
  collectionName: string,
  id: string,
  doc: Record<string, unknown>,
  options?: {
    actor?: string
    expectedRevision?: number
    expectedPendingVersion?: number
    summary?: string
  },
): Promise<Pending> {
  const live = await readDocument(collectionName, id)
  assertExpectedRevision(live, options?.expectedRevision)
  return stageWrite({
    collection: collectionName,
    docId: id,
    type: live ? 'update' : 'create',
    doc,
    actor: options?.actor ?? 'human',
    source: 'draft',
    instruction: options?.summary,
    expectedRevision: options?.expectedRevision,
    expectedPendingVersion: options?.expectedPendingVersion,
  })
}

/** Throw away a document's draft. Returns false when there is none. */
export async function discardDraft(
  collectionName: string,
  id: string,
  options?: { actor?: string },
): Promise<boolean> {
  const storage = await getStorage()
  const pending = await storage.getPendingFor(collectionName, id)
  if (!pending || pending.source !== 'draft') return false
  await reject(pending.id, { rejecter: options?.actor })
  return true
}

export async function reject(
  pendingId: string,
  options?: { rejecter?: string; expectedVersion?: number },
): Promise<Pending> {
  const storage = await getStorage()
  const pending = await storage.getPending(pendingId)
  if (!pending) {
    throw new CmsError(`Unknown pending change: ${pendingId}`, 'NOT_FOUND')
  }
  const now = new Date().toISOString()
  if (
    options?.expectedVersion !== undefined &&
    options.expectedVersion !== (pending.version ?? 0)
  )
    throw new CmsError(
      'This proposal changed. Reload the review queue.',
      'CONFLICT',
    )
  await storage.transaction(async (tx) => {
    const current = await tx.getPending(pendingId)
    if (!current || (current.version ?? 0) !== (pending.version ?? 0)) {
      throw new CmsError(
        'This proposal was decided or changed. Reload the review queue.',
        'CONFLICT',
      )
    }
    await tx.deletePending(pendingId)
    const rejectActor = options?.rejecter
      ? `${pending.actor} (rejected by ${options.rejecter})`
      : pending.actor
    await recordAudit(tx, {
      id: pending.id,
      collection: pending.collection,
      docId: pending.docId,
      type: pending.type,
      actor: rejectActor,
      decision: 'rejected',
      at: now,
    })
    await enqueueEvent(tx, {
      type: 'review.rejected',
      collection: pending.collection,
      documentId: pending.docId,
      actor: rejectActor,
      occurredAt: now,
      payload: { pendingId: pending.id, type: pending.type },
    })
  })
  // Rejecting a staged asset *create* means the uploaded blob has no home: its
  // document will never exist. Delete the orphaned bytes. (A reject of an asset
  // *update* keeps the committed asset — and its blob — intact.) A full
  // orphan-sweep for crashed uploads is phase 3 (see server/assets.ts).
  if (
    pending.type === 'create' &&
    pending.collection === assetCollectionName() &&
    typeof pending.after?.blobKey === 'string'
  ) {
    await deleteAssetBlob(pending.after.blobKey)
  }
  return pending
}

export async function listAudit(options?: {
  limit?: number
  offset?: number
}): Promise<Array<AuditEntry>> {
  const storage = await getStorage()
  return storage.listAudit({
    limit: options?.limit ?? 50,
    offset: options?.offset,
  })
}
