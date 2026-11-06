/**
 * Revision history and restore.
 *
 * Server-only.
 */
import { CmsError } from '../../errors'
import { protectWrite } from '../access'
import {
  bypassesRules,
  canReadDocument,
  publicContext,
  redactFor,
  systemContext,
  withoutPublicRead,
} from '../access-context'
import { assertCollectionAccess } from '../auth'
import { upgradeStoredDoc } from '../content-migrations'
import { getStorage } from '../storage'
import { readDocumentWithPendingAs } from './read'
import { stageWrite } from './review'
import { commitDocument } from './write'
import type { AccessContext } from '../access-context'
import type { CmsSession } from '../../lib/auth'
import type { Doc } from '../../schema'
import type { Pending, Revision } from './internal'

const RESTORE = systemContext('revision restore')

/**
 * `listRevisionsAs` as `publicContext()`.
 *
 * @deprecated Use `listRevisionsAs(ctx, collectionName, docId)`.
 */
export function listRevisions(
  collectionName: string,
  docId: string,
): Promise<Array<Revision>> {
  return listRevisionsAs(publicContext(), collectionName, docId)
}

/**
 * Revision history, newest first: the revisions `ctx` may read, redacted.
 * The read mode doesn't apply; history includes unpublished versions.
 */
export async function listRevisionsAs(
  ctx: AccessContext,
  collectionName: string,
  docId: string,
): Promise<Array<Revision>> {
  const revisions = await (
    await getStorage()
  ).listRevisions(collectionName, docId)
  if (bypassesRules(ctx) && !ctx.scope) return revisions
  const scoped = withoutPublicRead(ctx)
  return revisions
    .filter((r) =>
      canReadDocument(scoped, collectionName, {
        id: docId,
        published: false,
        doc: r.doc,
      }),
    )
    .map((r) => ({ ...r, doc: redactFor(scoped, collectionName, r.doc) }))
}

/** Restore a revision (by id or number), staged or as a new revision. */
export async function restoreRevision(
  collectionName: string,
  docId: string,
  revisionIdOrNumber: string | number,
  options?: { actor?: string; stage?: boolean; session?: CmsSession },
): Promise<Doc | Pending> {
  const revisions = await listRevisionsAs(RESTORE, collectionName, docId)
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
    const existing = (
      await readDocumentWithPendingAs(RESTORE, collectionName, docId)
    ).doc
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
