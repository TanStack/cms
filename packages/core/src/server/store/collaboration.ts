/**
 * Editorial collaboration: comments / annotations and assignment / ownership.
 *
 * Comments are threaded annotations on a document (optionally pinned to a
 * field path), persisted alongside audit and revisions rather than as content
 * documents. Assignment stores a `_assignee` (and optional `_owner`) system
 * field on the document, written through the normal commit path so it is
 * audited and revisioned.
 *
 * Access model:
 *  - comment / list / read: anyone with `content.read` on the document.
 *  - resolve: the comment's author, or a session with `review.decide`.
 *  - delete:  the comment's author, or a session with `review.decide`.
 *  - assign / unassign: `content.write` on the collection (same rule as an edit).
 *
 * The checks apply to the `session` passed in; without one the caller is
 * trusted (server-internal code), as with the write path.
 *
 * Server-only.
 */
import { randomUUID } from 'node:crypto'
import { CmsError } from '../../errors'
import { hasPermission } from '../../lib/access'
import { systemContext } from '../access-context'
import { assertCollectionAccess } from '../auth'
import { getStorage } from '../storage'
import { enqueueEvent } from '../outbox'
import { queueNotification } from '../notifications'
import { commitDocument } from './write'
import { readCommittedAs, readDocumentWithPendingAs } from './read'
import type { CmsSession } from '../../lib/auth'
import type { CommentRecord, StorageOps } from '../../storage/types'
import type { Doc } from '../../schema'

export type { CommentRecord } from '../../storage/types'

const COLLABORATION = systemContext(
  'collaboration: the document a comment or assignment targets',
)

function actorName(session: CmsSession | undefined): string {
  return session?.user?.id ?? session?.user?.name ?? 'human'
}

function requireComments(storage: StorageOps): void {
  if (!storage.insertComment || !storage.listComments) {
    throw new CmsError(
      'Comments are not supported by this storage backend.',
      'BAD_REQUEST',
    )
  }
}

/**
 * Assert the session may read the document a comment is attached to. Comments
 * follow the document's own `content.read` access (and any collection rule).
 */
async function assertCanReadDoc(
  collection: string,
  docId: string,
  session: CmsSession | undefined,
): Promise<void> {
  if (!session) return
  const live =
    (await readCommittedAs(COLLABORATION, collection, docId)) ??
    (await readDocumentWithPendingAs(COLLABORATION, collection, docId)).doc
  assertCollectionAccess(session, collection, 'read', live ?? undefined)
}

export interface AddCommentArgs {
  collection: string
  docId: string
  body: string
  /** Dotted field path the comment annotates, or omit for the whole document. */
  fieldPath?: string | null
  /** The comment this replies to (threading). */
  parentId?: string | null
  /** Overrides the session author (server-internal callers). */
  author?: string
  session?: CmsSession
}

/** Add a comment (or a threaded reply). Requires `content.read` on the document. */
export async function addComment(args: AddCommentArgs): Promise<CommentRecord> {
  const storage = await getStorage()
  requireComments(storage)
  const session = args.session
  await assertCanReadDoc(args.collection, args.docId, session)

  const body = args.body.trim()
  if (!body) {
    throw new CmsError('A comment cannot be empty.', 'BAD_REQUEST')
  }
  let parentId: string | null = args.parentId ?? null
  if (parentId) {
    const parent = await storage.getComment?.(parentId)
    if (
      !parent ||
      parent.collection !== args.collection ||
      parent.docId !== args.docId
    ) {
      throw new CmsError('Unknown parent comment.', 'NOT_FOUND')
    }
    // Keep threads one level deep: a reply to a reply attaches to the root.
    if (parent.parentId) parentId = parent.parentId
  }

  const comment: CommentRecord = {
    id: randomUUID(),
    collection: args.collection,
    docId: args.docId,
    fieldPath: args.fieldPath ?? null,
    parentId,
    author: args.author ?? actorName(session),
    body,
    createdAt: new Date().toISOString(),
    resolved: false,
    resolvedBy: null,
    resolvedAt: null,
  }
  await storage.transaction(async (tx) => {
    await tx.insertComment?.(comment)
    await enqueueEvent(tx, {
      type: 'comment.created',
      collection: comment.collection,
      documentId: comment.docId,
      actor: comment.author,
      occurredAt: comment.createdAt,
      payload: {
        id: comment.id,
        fieldPath: comment.fieldPath,
        parentId: comment.parentId,
        body: comment.body,
      },
    })
  })
  return comment
}

/** Every comment on a document, oldest first. Requires `content.read`. */
export async function listComments(
  collection: string,
  docId: string,
  session?: CmsSession,
): Promise<Array<CommentRecord>> {
  const storage = await getStorage()
  requireComments(storage)
  await assertCanReadDoc(collection, docId, session)
  return (await storage.listComments?.(collection, docId)) ?? []
}

function canDecide(
  comment: CommentRecord,
  session: CmsSession | undefined,
): boolean {
  if (!session) return true
  if (hasPermission(session, 'review.decide')) return true
  return comment.author === actorName(session)
}

/** Resolve (or reopen) a comment. Author or a `review.decide` session only. */
export async function resolveComment(
  id: string,
  options?: { resolved?: boolean; session?: CmsSession },
): Promise<CommentRecord> {
  const storage = await getStorage()
  requireComments(storage)
  const comment = await storage.getComment?.(id)
  if (!comment) throw new CmsError(`Unknown comment: ${id}`, 'NOT_FOUND')
  const session = options?.session
  await assertCanReadDoc(comment.collection, comment.docId, session)
  if (!canDecide(comment, session)) {
    throw new CmsError(
      'Only the comment author or a reviewer can resolve this comment.',
      'FORBIDDEN',
    )
  }
  const resolved = options?.resolved ?? true
  const resolvedBy = resolved ? actorName(session) : null
  const resolvedAt = resolved ? new Date().toISOString() : null
  await storage.setCommentResolved?.(id, resolved, resolvedBy, resolvedAt)
  return { ...comment, resolved, resolvedBy, resolvedAt }
}

/** Delete a comment (and its direct replies). Author or a reviewer only. */
export async function deleteComment(
  id: string,
  options?: { session?: CmsSession },
): Promise<boolean> {
  const storage = await getStorage()
  requireComments(storage)
  const comment = await storage.getComment?.(id)
  if (!comment) return false
  const session = options?.session
  await assertCanReadDoc(comment.collection, comment.docId, session)
  if (!canDecide(comment, session)) {
    throw new CmsError(
      'Only the comment author or a reviewer can delete this comment.',
      'FORBIDDEN',
    )
  }
  await storage.deleteComment?.(id)
  return true
}

/** Open (unresolved) comment counts for a set of documents, for list badges. */
export async function openCommentCounts(
  collection: string,
  docIds: ReadonlyArray<string>,
): Promise<Record<string, number>> {
  const storage = await getStorage()
  if (!storage.countOpenComments) return {}
  return storage.countOpenComments(collection, docIds)
}

export interface AssignArgs {
  collection: string
  docId: string
  /** The user id to assign to, or null/'' to unassign. */
  assignee: string | null
  actor?: string
  session?: CmsSession
}

/**
 * Assign (or unassign) a document to a user. Writes the `_assignee` system
 * field through the commit path, so the change is audited and revisioned.
 * Requires `content.write` on the collection (the same rule as editing it).
 */
export async function assignDocument(args: AssignArgs): Promise<Doc> {
  const session = args.session
  const existing = await readCommittedAs(
    COLLABORATION,
    args.collection,
    args.docId,
  )
  if (!existing) {
    throw new CmsError(
      `No ${args.collection} document with id "${args.docId}".`,
      'NOT_FOUND',
    )
  }
  if (session) {
    assertCollectionAccess(session, args.collection, 'update', existing)
  }
  const assignee = args.assignee?.trim() ? args.assignee.trim() : undefined
  const actor = args.actor ?? actorName(session)
  // Store '' (not a deleted key) to unassign, so the commit path — which
  // preserves an existing `_assignee` — actually clears it.
  const next: Record<string, unknown> = {
    ...existing,
    _assignee: assignee ?? '',
  }
  const committed = await commitDocument(args.collection, args.docId, next, {
    actor,
    summary: assignee ? `Assigned to ${assignee}` : 'Unassigned',
  })
  // Only an assignment (not an unassignment) notifies the new assignee.
  if (assignee && assignee !== existing._assignee) {
    const now = new Date().toISOString()
    // Durable event for app-defined handlers …
    const storage = await getStorage()
    await storage.transaction((tx) =>
      enqueueEvent(tx, {
        type: 'document.assigned',
        collection: args.collection,
        documentId: args.docId,
        actor,
        occurredAt: now,
        payload: {
          assignee,
          previousAssignee: existing._assignee ?? null,
        },
      }).then(() => undefined),
    )
    // … and the built-in notification seam (email/Slack/console).
    queueNotification({
      type: 'document.assigned',
      collection: args.collection,
      documentId: args.docId,
      actor,
      recipient: assignee,
      title: `${args.collection}/${args.docId} was assigned to ${assignee}`,
      at: now,
    })
  }
  return committed
}
