/**
 * The review gate: staging writes, drafts, approving and rejecting
 * pending changes, and the audit log.
 *
 * Server-only.
 */
import { randomUUID } from 'node:crypto'
import { emitCmsEvent } from '../events'
import { CmsError } from '../../errors'
import { emptyDoc } from '../../schema'
import {
  stampContentVersion,
  upgradeIncomingDoc,
  upgradeStoredDoc,
} from '../content-migrations'
import { getStorage } from '../storage'
import {
  applyAfterRead,
  assertExpectedRevision,
  assertSingletonSlot,
  assertUnique,
  checkFieldRules,
  collections,
  emitCommit,
  recordAudit,
  recordRevision,
  requireWritableCollection,
  runBeforeValidate,
  validate,
  writeDocument,
} from './internal'
import { readDocument } from './read'
import type { Doc } from '../../schema'
import type {
  PendingSource,
  StorageOps,
  WriteType,
} from '../../storage/types'
import type { AuditEntry, Pending } from './internal'

export interface StageWriteArgs {
  collection: string
  docId: string
  type: WriteType
  doc: Record<string, unknown>
  actor: string
  instruction?: string
  source?: PendingSource
}

/**
 * Validate and stage a write in the review queue. Nothing touches committed
 * documents until someone approves. A second staged write for the same
 * document coalesces into the existing pending entry.
 */
export async function stageWrite(args: StageWriteArgs): Promise<Pending> {
  const collection = requireWritableCollection(args.collection)
  const storage = await getStorage()
  const beforeRow = await storage.getDocument(args.collection, args.docId)
  const before = beforeRow
    ? await applyAfterRead(args.collection, args.docId, beforeRow.doc)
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
      await runBeforeValidate(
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
  const pending: Pending = {
    id: existing?.id ?? randomUUID(),
    collection: args.collection,
    docId: args.docId,
    type,
    before: existing ? (existing.before ?? before) : before,
    after,
    actor: args.actor,
    instruction: args.instruction,
    createdAt: new Date().toISOString(),
    source: args.source ?? existing?.source ?? 'agent',
    baseRevision: existing?.baseRevision ?? baseRevision,
  }
  await storage.putPending(pending)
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
}

async function assertPendingCurrent(
  tx: StorageOps,
  pending: Pending,
  force: boolean | undefined,
): Promise<void> {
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
  await assertPendingCurrent(storage, pending, options?.force)
  const collection = collections()[pending.collection]
  const now = new Date().toISOString()
  const auditActor = options?.approver
    ? `${pending.actor} (approved by ${options.approver})`
    : pending.actor

  if (pending.type === 'delete') {
    await collection?.hooks?.beforeDelete?.({
      id: pending.docId,
      actor: pending.actor,
    })
    await storage.transaction(async (tx) => {
      await assertPendingCurrent(tx, pending, options?.force)
      const revision =
        (await tx.maxRevision(pending.collection, pending.docId)) + 1
      await tx.deleteDocument(pending.collection, pending.docId)
      await tx.deletePending(pendingId)
      await recordRevision(tx, {
        collection: pending.collection,
        docId: pending.docId,
        revision,
        doc: {
          ...(pending.before ?? pending.after),
          _deleted: true,
          _revision: revision,
          _updatedAt: now,
        },
        actor: pending.actor,
        summary: pending.instruction ?? `Approved delete from ${pending.actor}`,
        at: now,
      })
      await recordAudit(tx, {
        id: pending.id,
        collection: pending.collection,
        docId: pending.docId,
        type: 'delete',
        actor: auditActor,
        decision: 'approved',
        at: now,
      })
    })
    await collection?.hooks?.afterDelete?.({
      id: pending.docId,
      actor: pending.actor,
    })
    emitCmsEvent('delete', {
      collection: pending.collection,
      id: pending.docId,
      actor: pending.actor,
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
  const hooked = await collection?.hooks?.beforeChange?.({
    doc,
    id: pending.docId,
    operation,
    actor: pending.actor,
  })
  if (hooked && typeof hooked === 'object') doc = { ...doc, ...hooked }
  if (collection) {
    await checkFieldRules(storage, collection, pending.docId, doc)
  }

  const committed = await storage.transaction(async (tx) => {
    await assertPendingCurrent(tx, pending, options?.force)
    if (collection) await assertUnique(tx, collection, pending.docId, doc)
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
    return final
  })
  await collection?.hooks?.afterChange?.({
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
  options?: { actor?: string; expectedRevision?: number; summary?: string },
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
  options?: { rejecter?: string },
): Promise<Pending> {
  const storage = await getStorage()
  const pending = await storage.getPending(pendingId)
  if (!pending) {
    throw new CmsError(`Unknown pending change: ${pendingId}`, 'NOT_FOUND')
  }
  const now = new Date().toISOString()
  await storage.transaction(async (tx) => {
    await tx.deletePending(pendingId)
    await recordAudit(tx, {
      id: pending.id,
      collection: pending.collection,
      docId: pending.docId,
      type: pending.type,
      actor: options?.rejecter
        ? `${pending.actor} (rejected by ${options.rejecter})`
        : pending.actor,
      decision: 'rejected',
      at: now,
    })
  })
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
