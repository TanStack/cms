/**
 * Revision history and restore.
 *
 * Server-only.
 */
import { CmsError } from '../../errors'
import { protectWrite } from '../access'
import { assertCollectionAccess } from '../auth'
import { upgradeStoredDoc } from '../content-migrations'
import { getStorage } from '../storage'
import { readDocumentWithPending } from './read'
import { stageWrite } from './review'
import { commitDocument } from './write'
import type { CmsSession } from '../../lib/auth'
import type { Doc } from '../../schema'
import type { Pending, Revision } from './internal'

/** Revision history, newest first. */
export async function listRevisions(
  collectionName: string,
  docId: string,
): Promise<Array<Revision>> {
  const storage = await getStorage()
  return storage.listRevisions(collectionName, docId)
}

/** Restore a revision (by id or number), staged or as a new revision. */
export async function restoreRevision(
  collectionName: string,
  docId: string,
  revisionIdOrNumber: string | number,
  options?: { actor?: string; stage?: boolean; session?: CmsSession },
): Promise<Doc | Pending> {
  const revisions = await listRevisions(collectionName, docId)
  const numeric =
    typeof revisionIdOrNumber === 'number'
      ? revisionIdOrNumber
      : /^v?\d+$/.test(revisionIdOrNumber)
        ? Number(revisionIdOrNumber.replace(/^v/, ''))
        : null
  const target = revisions.find(
    (r) =>
      r.id === revisionIdOrNumber ||
      (numeric !== null && r.revision === numeric),
  )
  if (!target) {
    throw new CmsError(
      `No revision "${String(revisionIdOrNumber)}" found for ${collectionName}/${docId}.`,
      'NOT_FOUND',
    )
  }
  if (options?.session)
    assertCollectionAccess(
      options.session,
      collectionName,
      'read',
      await upgradeStoredDoc(collectionName, docId, target.doc),
    )
  const { _deleted: _d, _revision: _r, _updatedAt: _u, ...rest } = target.doc
  // Revisions are kept as written; the stamp (0 if absent) lets the write
  // path upgrade an older revision to the current shape.
  let doc: Doc = { ...rest, _contentVersion: rest._contentVersion ?? 0 }
  if (options?.session) {
    const existing = (await readDocumentWithPending(collectionName, docId)).doc
    doc = protectWrite(collectionName, doc, existing, options.session)
  }
  const summary = `Restored from revision #${target.revision}`
  if (options?.stage) {
    return stageWrite({
      collection: collectionName,
      docId,
      type: 'update',
      doc,
      actor: options.actor ?? 'agent',
      instruction: summary,
    })
  }
  return commitDocument(collectionName, docId, doc, {
    actor: options?.actor ?? 'human',
    summary,
    session: options?.session,
  })
}
