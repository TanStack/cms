/**
 * Direct writes: commit, delete, unpublish.
 *
 * Server-only.
 */
import { emitCmsEvent } from '../events'
import { enqueueDocumentDelete } from '../outbox'
import { deleteAssetBlob } from '../media-store'
import { CmsError } from '../../errors'
import { assetCollectionName, emptyDoc } from '../../schema'
import { upgradeIncomingDoc, upgradeStoredDoc } from '../content-migrations'
import { suffixGeneratedSlug } from '../locators'
import { getStorage, notifyStorageCommit } from '../storage'
import {
  assertBeforeCommitAtomic,
  beforeCommitCollectionNamesForWrite,
  assertExpectedRevision,
  assertSingletonSlot,
  checkFieldRules,
  recordAudit,
  recordRevision,
  requireWritableCollection,
  lockBeforeCommitCollections,
  planDocumentRedirects,
  runAfterDelete,
  runBeforeCommit,
  runPreValidate,
  runPostValidate,
  runPreDelete,
  validate,
  writeDocument,
} from './internal'
import { accessContext, systemContext } from '../access-context'
import {
  findReferencesAs,
  readCommittedAs,
  readDocumentWithPendingAs,
} from './read'
import { stageWrite } from './review'
import { assertCollectionAccess } from '../auth'
import { executeStrategyWrite } from './document-state'
import type { AccessContext } from '../access-context'
import type { CmsSession } from '../../lib/auth'
import type { Doc } from '../../schema'
import type { Pending } from './internal'
import type { AuditRecord, StorageOps } from '../../storage/types'

const WRITE_READ = systemContext('write path')

export interface CommitOptions {
  actor?: string
  summary?: string
  /**
   * Optimistic concurrency: the `_revision` the caller last saw. If the
   * stored document has moved on, the commit fails with a `CONFLICT` error.
   */
  expectedRevision?: number
  expectedPendingVersion?: number
  session?: CmsSession
  /** Who is committing. Defaults to the session's context, else a system one. */
  ctx?: AccessContext
}

/**
 * Commit directly as the strategy's `edit` action (human editor, revision
 * restore). A draft of this document (pending, source `draft`) is folded in:
 * committing it is how a draft gets published.
 */
export async function commitDocument(
  collectionName: string,
  id: string,
  doc: Record<string, unknown>,
  options?: CommitOptions,
): Promise<Doc> {
  const collection = requireWritableCollection(collectionName)
  const storage = await getStorage()
  const existingRow = await storage.getDocument(collectionName, id)
  const existing = existingRow
    ? await upgradeStoredDoc(collectionName, id, existingRow.doc)
    : null
  if (!existing) await assertSingletonSlot(storage, collection, id)
  assertExpectedRevision(existing, options?.expectedRevision)
  doc = await upgradeIncomingDoc(collectionName, id, doc as Doc)

  const merged = {
    ...emptyDoc(collection),
    ...(existing
      ? {
          publishAt: existing.publishAt,
          locale: existing.locale,
          translationOf: existing.translationOf,
          translations: existing.translations,
          _assignee: existing._assignee,
          _owner: existing._owner,
        }
      : {}),
    ...doc,
  }
  const actor = options?.actor ?? 'human'
  const operation: 'create' | 'update' = existing ? 'update' : 'create'
  const input = await runPreValidate(collection, merged, id, operation, actor)
  const parsed = await suffixGeneratedSlug(
    storage,
    collection,
    id,
    input,
    validate(collection, input),
  )
  await checkFieldRules(storage, collection, id, parsed)
  let next: Doc = await runPostValidate(
    collection,
    parsed,
    id,
    operation,
    actor,
  )
  next = { ...next, ...validate(collection, next) }
  await checkFieldRules(storage, collection, id, next)

  const outcome = await executeStrategyWrite({
    ctx:
      options?.ctx ??
      (options?.session
        ? accessContext({ session: options.session, mode: 'edit' })
        : systemContext('commitDocument')),
    by: actor,
    collection: collectionName,
    docId: id,
    action: { type: 'edit' },
    incoming: {
      type: operation,
      doc: next,
      prepared: 'commit',
      before: existing,
    },
    ...(options?.summary ? { summary: options.summary } : {}),
    ...(options?.session ? { session: options.session } : {}),
    async precondition(tx, readLive) {
      const current = await readLive()
      if (options?.expectedRevision !== undefined)
        assertExpectedRevision(current?.doc ?? null, options.expectedRevision)
      if (options?.expectedPendingVersion !== undefined) {
        const draft = await tx.getPendingFor(collectionName, id)
        if (options.expectedPendingVersion !== (draft?.version ?? 0))
          throw new CmsError(
            'The pending document changed. Reload it before saving.',
            'CONFLICT',
          )
      }
    },
  })
  return outcome.committed ?? outcome.pending?.after ?? next
}

export interface DeleteOptions {
  actor?: string
  stage?: boolean
  instruction?: string
  /** The access context a staged delete is attributed to (required when staging — D4). */
  ctx?: AccessContext
  /** Delete even when other documents still reference this one. */
  force?: boolean
  /**
   * Permanently remove the document (hard delete / purge) instead of moving it
   * to the trash. Default `false`: a delete is a reversible soft delete.
   */
  purge?: boolean
  session?: CmsSession
}

/**
 * Delete a document. By default this is a reversible **soft delete**: the
 * document gets a `deletedAt` stamp, leaves normal reads/lists/queries, and
 * can be restored. With `purge: true` it is hard-deleted (the old behavior),
 * removing the row permanently. With `stage: true` a `'delete'` change goes to
 * the review queue (approving it soft-deletes). Refuses (CONFLICT) while other
 * documents reference it unless `force`.
 */
export async function deleteDocument(
  collectionName: string,
  id: string,
  options?: DeleteOptions,
): Promise<boolean | Pending> {
  const collection = requireWritableCollection(collectionName)
  if (options?.stage) {
    const existing = await readCommittedAs(WRITE_READ, collectionName, id)
    return stageWrite({
      collection: collectionName,
      docId: id,
      type: 'delete',
      doc: existing ?? {},
      actor: options.actor ?? 'agent',
      instruction: options.instruction ?? 'Delete document',
      ctx: options.ctx,
    })
  }
  const storage = await getStorage()
  const existingRow = await storage.getDocument(collectionName, id)
  const pendingRow = await storage.getPendingFor(collectionName, id)
  if (!existingRow && !pendingRow) return false
  // A purge may unlink translations and generate URL-move redirects.
  assertBeforeCommitAtomic(storage, [collectionName], false)
  const actor = options?.actor ?? 'human'
  const now = new Date().toISOString()
  await runPreDelete(collection, id, actor)
  const deleted = await storage.transaction(async (tx) => {
    await lockBeforeCommitCollections(
      tx,
      [collectionName],
      options?.purge === true && storage.transactionMode !== 'batch',
    )
    return commitDeletion(
      tx,
      collectionName,
      id,
      {
        actor,
        summary:
          options?.instruction ??
          (options?.purge ? 'Purged document' : 'Deleted document'),
        force: options?.force,
        purge: options?.purge,
        transactionMode: storage.transactionMode,
        session: options?.session,
      },
      now,
    )
  })
  notifyStorageCommit()
  await runAfterDelete(collection, {
    id,
    actor,
    ...(options?.session ? { session: options.session } : {}),
  })
  emitCmsEvent('document.deleted', {
    collection: collectionName,
    id,
    actor,
    ...(deleted ? { doc: deleted } : {}),
  })
  return true
}

/**
 * Restore a soft-deleted (trashed) document: clear its `deletedAt` stamp so it
 * returns to normal reads/lists/queries. With `stage: true` the restore is
 * staged for review; otherwise it is committed as a new revision. Throws
 * `NOT_FOUND` when there is no trashed document with that id.
 */
export async function restoreDocument(
  collectionName: string,
  id: string,
  options?: {
    actor?: string
    stage?: boolean
    instruction?: string
    session?: CmsSession
    ctx?: AccessContext
  },
): Promise<Doc | Pending> {
  requireWritableCollection(collectionName)
  const storage = await getStorage()
  const row = await storage.getDocument(collectionName, id)
  if (!row || !row.deletedAt) {
    throw new CmsError(
      `No trashed ${collectionName} document with id "${id}".`,
      'NOT_FOUND',
    )
  }
  const stored = await upgradeStoredDoc(collectionName, id, row.doc)
  const { deletedAt: _gone, ...rest } = stored
  const summary = options?.instruction ?? 'Restored document from trash'
  if (options?.stage) {
    return stageWrite({
      collection: collectionName,
      docId: id,
      type: 'update',
      doc: rest,
      actor: options.actor ?? 'agent',
      instruction: summary,
      ctx: options.ctx,
    })
  }
  return commitDocument(collectionName, id, rest, {
    actor: options?.actor ?? 'human',
    summary,
    session: options?.session,
  })
}

export async function commitDeletion(
  tx: StorageOps,
  collectionName: string,
  id: string,
  options: {
    actor: string
    summary: string
    force?: boolean
    /** Hard delete (remove the row) instead of a reversible soft delete. */
    purge?: boolean
    transactionMode?: 'atomic' | 'batch' | 'composite'
    auditId?: string
    auditActor?: string
    /** The strategy action audited with the deletion. */
    auditAction?: string
    /** The decision's change set, from / to state and effects, for the audit row. */
    auditTransition?: Pick<AuditRecord, 'changeSet' | 'from' | 'to' | 'effects'>
    /** The `document.deleted` event's actor (default `actor`). */
    eventActor?: string
    /** Who proposed the deletion, when `eventActor` decided it. */
    eventAuthor?: string
    session?: CmsSession
  },
  now: string,
): Promise<Doc | null> {
  const collection = requireWritableCollection(collectionName)
  const existingRow = await tx.getDocument(collectionName, id)
  const pendingRow = await tx.getPendingFor(collectionName, id)
  const existingDoc =
    existingRow && (!options.purge || collection.hooks?.beforeCommit)
      ? await upgradeStoredDoc(collectionName, id, existingRow.doc)
      : null
  if (options.session)
    assertCollectionAccess(
      options.session,
      collectionName,
      'delete',
      existingRow?.doc ?? pendingRow?.after ?? null,
    )
  if (existingRow && !options.force) {
    const refs = await findReferencesAs(WRITE_READ, collectionName, id, tx)
    if (refs.length) {
      const readable = options.session
        ? await findReferencesAs(
            accessContext({ session: options.session, mode: 'edit' }),
            collectionName,
            id,
            tx,
          )
        : refs
      throw new CmsError(
        `Cannot delete ${collectionName}/${id}: referenced by ${
          readable.length
            ? readable
                .slice(0, 5)
                .map((ref) => `${ref.collection}/${ref.id}`)
                .join(', ')
            : 'other documents'
        }.`,
        'CONFLICT',
        { references: readable },
      )
    }
  }
  if (existingDoc) {
    await runBeforeCommit(collection, {
      before: existingDoc,
      after: null,
      id,
      actor: options.actor,
      tx,
    })
  }
  const actor = options.actor
  const revision = (await tx.maxRevision(collectionName, id)) + 1

  // Soft delete: stamp `deletedAt`, keep the row, record a revision + audit.
  // The document leaves normal reads/queries (the storage layer hides trashed
  // rows) but is retained and restorable. Translations stay linked so a
  // restore brings the document back intact.
  if (!options.purge && existingRow) {
    const stored = existingDoc ?? existingRow.doc
    const trashed: Doc = {
      ...stored,
      deletedAt: now,
      _revision: revision,
      _updatedAt: now,
    }
    await writeDocument(tx, collectionName, id, trashed, now)
    await tx.deletePendingFor(collectionName, id)
    await recordRevision(tx, {
      collection: collectionName,
      docId: id,
      revision,
      doc: trashed,
      actor,
      summary: options.summary,
      at: now,
    })
    await recordAudit(tx, {
      id: options.auditId,
      collection: collectionName,
      docId: id,
      type: 'delete',
      actor: options.auditActor ?? actor,
      ...(options.auditAction ? { action: options.auditAction } : {}),
      decision: 'approved',
      ...options.auditTransition,
      at: now,
    })
    await enqueueDocumentDelete(tx, {
      collection: collectionName,
      id,
      actor: options.eventActor ?? actor,
      ...(options.eventAuthor ? { author: options.eventAuthor } : {}),
      last: stored,
      occurredAt: now,
    })
    return stored
  }
  const unlinked = await unlinkTranslations(tx, collectionName, id)
  const unlinkedRevisions = await Promise.all(
    unlinked.map((u) => tx.maxRevision(collectionName, u.id)),
  )
  // Batch adapters cannot roll back a redirect guard's veto. Plan every
  // generated redirect before writing any unlinked document, and reuse the
  // plans so the guarded write set cannot change during the batch.
  const guardedRedirects = beforeCommitCollectionNamesForWrite(
    collectionName,
  ).filter((name) => name !== collectionName)
  const redirectPlans =
    options.transactionMode === 'batch' && guardedRedirects.length
      ? await Promise.all(
          unlinked.map((u, i) =>
            planDocumentRedirects(
              tx,
              collectionName,
              u.id,
              {
                ...u.after,
                _revision: (unlinkedRevisions[i] ?? 0) + 1,
                _updatedAt: now,
              },
              now,
            ),
          ),
        )
      : undefined
  if (redirectPlans) {
    assertBeforeCommitAtomic(
      { transactionMode: 'batch' },
      redirectPlans.flatMap((plan) => plan.redirects.map((r) => r.collection)),
      false,
    )
  }
  for (const [i, u] of unlinked.entries()) {
    await runBeforeCommit(collection, {
      before: u.before,
      after: u.after,
      id: u.id,
      actor,
      tx,
    })
    const rev = (unlinkedRevisions[i] ?? 0) + 1
    const doc: Doc = { ...u.after, _revision: rev, _updatedAt: now }
    await writeDocument(
      tx,
      collectionName,
      u.id,
      doc,
      now,
      redirectPlans ? { redirectPlan: redirectPlans[i] } : undefined,
    )
    await recordRevision(tx, {
      collection: collectionName,
      docId: u.id,
      revision: rev,
      doc,
      actor,
      summary: `Unlinked deleted translation ${id}`,
      at: now,
    })
  }
  await recordRevision(tx, {
    collection: collectionName,
    docId: id,
    revision,
    doc: {
      ...(existingRow?.doc ?? pendingRow?.after ?? {}),
      _deleted: true,
      _revision: revision,
      _updatedAt: now,
    },
    actor,
    summary: `${options.summary}${options.force ? ' (forced deletion)' : ''}`,
    at: now,
  })
  // Unlink translations and write the deletion revision while the parent still
  // exists. Backends with cascading history can then delete it atomically.
  await tx.deleteDocument(collectionName, id)
  await tx.deletePendingFor(collectionName, id)
  await tx.deleteCommentsFor?.(collectionName, id)
  await recordAudit(tx, {
    id: options.auditId,
    collection: collectionName,
    docId: id,
    type: 'delete',
    actor: options.auditActor ?? actor,
    ...(options.auditAction ? { action: options.auditAction } : {}),
    decision: 'approved',
    ...options.auditTransition,
    at: now,
  })
  await enqueueDocumentDelete(tx, {
    collection: collectionName,
    id,
    actor: options.eventActor ?? actor,
    ...(options.eventAuthor ? { author: options.eventAuthor } : {}),
    last: existingRow?.doc ?? pendingRow?.after ?? null,
    occurredAt: now,
  })
  // Purging an asset document removes its row for good, so its bytes are now
  // orphaned — delete them. (Soft delete keeps the row and the blob, so a
  // restore brings the asset back intact.)
  if (collectionName === assetCollectionName()) {
    const blobKey = (existingRow?.doc ?? pendingRow?.after)?.blobKey
    if (typeof blobKey === 'string') await deleteAssetBlob(blobKey)
  }
  return existingRow?.doc ?? pendingRow?.after ?? null
}

/**
 * Siblings whose `translations` / `translationOf` point at `id`, with those
 * links removed. Nothing is written.
 */
async function unlinkTranslations(
  tx: StorageOps,
  collectionName: string,
  id: string,
): Promise<Array<{ id: string; before: Doc; after: Doc }>> {
  const out: Array<{ id: string; before: Doc; after: Doc }> = []
  const self = await tx.getDocument(collectionName, id)
  const canonicalId = self?.doc.translationOf
  if (typeof canonicalId === 'string' && canonicalId && canonicalId !== id) {
    const row = await tx.getDocument(collectionName, canonicalId)
    if (row) {
      const before = await upgradeStoredDoc(collectionName, row.id, row.doc)
      const map = before.translations
      if (map && typeof map === 'object' && !Array.isArray(map)) {
        const entries = Object.entries(map as Record<string, string>)
        const kept = entries.filter(([, v]) => v !== id)
        if (kept.length !== entries.length) {
          out.push({
            id: row.id,
            before,
            after: { ...before, translations: Object.fromEntries(kept) },
          })
        }
      }
    }
  }
  const linked = await tx.queryDocuments({
    collections: [collectionName],
    where: [{ field: 'translationOf', value: id }],
    limit: 1000,
  })
  for (const row of linked.items) {
    if (row.id === id) continue
    const before = await upgradeStoredDoc(collectionName, row.id, row.doc)
    const { translationOf: _gone, ...after } = before
    out.push({ id: row.id, before, after: after as Doc })
  }
  return out
}

/** Unpublish (`published: false`, schedule cleared), staged or immediate. */
export async function unpublishDocument(
  collectionName: string,
  id: string,
  options?: {
    actor?: string
    stage?: boolean
    instruction?: string
    ctx?: AccessContext
  },
): Promise<Doc | Pending> {
  const existing =
    (await readCommittedAs(WRITE_READ, collectionName, id)) ??
    (await readDocumentWithPendingAs(WRITE_READ, collectionName, id)).doc
  if (!existing) {
    throw new CmsError(
      `No ${collectionName} document with id "${id}".`,
      'NOT_FOUND',
    )
  }
  const next: Record<string, unknown> = {
    ...existing,
    published: false,
    publishAt: undefined,
  }
  const instruction = options?.instruction ?? 'Unpublish document'
  if (options?.stage) {
    return stageWrite({
      collection: collectionName,
      docId: id,
      type: 'update',
      doc: next,
      actor: options.actor ?? 'agent',
      instruction,
      ctx: options.ctx,
    })
  }
  return commitDocument(collectionName, id, next, {
    actor: options?.actor ?? 'human',
    summary: instruction,
  })
}
