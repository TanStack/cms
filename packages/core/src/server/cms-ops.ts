/**
 * Server-side handlers for the CMS operations declared in `../ops`.
 *
 * `runOp(name, input, actor)` is the one place every agent surface funnels
 * through — the content agent, the HTTP MCP server, and the `/api/cms` RPC
 * (WebMCP). `actor` is recorded on staged writes so the review queue and audit
 * trail show who proposed each change.
 *
 * Server-only.
 */
import { CmsError } from '../errors'
import { opSchemas } from '../ops'
import { accessibleCollections, protectWrite, redactDoc } from './access'
import {
  assertCollectionAccess,
  currentSession,
  requirePermission,
} from './auth'
import * as store from './store'
import type { CmsSession } from '../lib/auth'
import type { Doc } from '../schema'

async function readOrPending(collection: string, id: string) {
  const doc =
    (await store.readDocument(collection, id)) ??
    (await store.readDocumentWithPending(collection, id)).doc
  if (!doc) {
    throw new CmsError(
      `No ${collection} document with id "${id}".`,
      'NOT_FOUND',
    )
  }
  return doc
}

function staged(pending: store.Pending, status: string) {
  return { staged: true, pendingId: pending.id, status }
}

const QUEUED = 'Staged for human approval in the review queue.'

/**
 * Run a CMS operation. When a session is bound (`runWithSession`, which every
 * transport does), the op's permission and collection access are enforced,
 * unwritable fields are preserved, and unreadable fields are redacted.
 */
// oxlint-disable-next-line no-explicit-any -- inputs are validated by the op's zod schema before dispatch
export async function runOp(
  name: string,
  input: any,
  actor: string,
): Promise<unknown> {
  const schema = opSchemas.find((o) => o.name === name)
  if (!schema) throw new CmsError(`Unknown operation: ${name}`, 'NOT_FOUND')
  const session = currentSession()
  if (session) {
    await requirePermission(
      schema.kind === 'write' ? 'content.write' : 'content.read',
      session,
    )
    if (typeof input?.collection === 'string') {
      assertCollectionAccess(
        session,
        input.collection,
        name === 'create_document'
          ? 'create'
          : name === 'update_document'
            ? 'update'
            : schema.kind === 'write'
              ? 'write'
              : 'read',
      )
    }
  }
  return dispatch(name, input, actor, session)
}

function visible(session: CmsSession | undefined) {
  return session ? accessibleCollections(session, 'read') : undefined
}

function redact<T extends Doc | null | undefined>(
  session: CmsSession | undefined,
  collection: string,
  doc: T,
): T {
  return session ? redactDoc(collection, doc, session) : doc
}

async function dispatch(
  name: string,
  // oxlint-disable-next-line no-explicit-any -- see runOp
  input: any,
  actor: string,
  session: CmsSession | undefined,
): Promise<unknown> {
  switch (name) {
    case 'list_collections': {
      const allowed = visible(session)
      const all = store.listCollectionsMeta()
      return allowed ? all.filter((c) => allowed.includes(c.name)) : all
    }

    case 'list_documents':
      return store.listDocuments(input?.collection, {
        locale: input?.locale,
        limit: input?.limit,
        offset: input?.offset,
        collections: visible(session),
      })

    case 'read_document':
      return redact(
        session,
        input.collection,
        await readOrPending(input.collection, input.id),
      )

    case 'create_document': {
      const doc = session
        ? protectWrite(input.collection, input.doc ?? {}, null, session)
        : input.doc
      const pending = await store.stageWrite({
        collection: input.collection,
        docId: input.id,
        type: 'create',
        doc,
        actor,
        instruction: input.instruction,
      })
      return { ...staged(pending, QUEUED), resultingDocument: pending.after }
    }

    case 'update_document': {
      const existing = await readOrPending(input.collection, input.id)
      const merged = { ...existing, ...input.doc }
      const pending = await store.stageWrite({
        collection: input.collection,
        docId: input.id,
        type: 'update',
        doc: session
          ? protectWrite(input.collection, merged, existing, session)
          : merged,
        actor,
        instruction: input.instruction,
      })
      return { ...staged(pending, QUEUED), resultingDocument: pending.after }
    }

    case 'delete_document': {
      const pending = (await store.deleteDocument(input.collection, input.id, {
        actor,
        stage: true,
        instruction: input.instruction,
      })) as store.Pending
      return staged(
        pending,
        'Deletion staged for human approval in the review queue.',
      )
    }

    case 'unpublish_document': {
      const pending = (await store.unpublishDocument(
        input.collection,
        input.id,
        {
          actor,
          stage: true,
          instruction: input.instruction,
        },
      )) as store.Pending
      return staged(
        pending,
        'Unpublish staged for human approval in the review queue.',
      )
    }

    case 'search_documents': {
      const result = await store.queryDocuments({
        collection: input?.collection,
        collections: visible(session),
        query: input?.query,
        locale: input?.locale,
        publishedOnly: input?.publishedOnly,
        limit: input?.limit,
        offset: input?.offset,
      })
      if (!session) return result
      return {
        ...result,
        items: result.items.map((i) => ({
          ...i,
          doc: redactDoc(i.collection, i.doc, session),
        })),
      }
    }

    case 'list_revisions': {
      const revisions = await store.listRevisions(input.collection, input.id)
      return session
        ? revisions.map((r) => ({
            ...r,
            doc: redactDoc(input.collection, r.doc, session),
          }))
        : revisions
    }

    case 'restore_revision': {
      const pending = (await store.restoreRevision(
        input.collection,
        input.id,
        input.revision,
        { actor, stage: true },
      )) as store.Pending
      return staged(
        pending,
        'Revision restore staged for human approval in the review queue.',
      )
    }

    case 'schedule_document': {
      const pending = (await store.scheduleDocument(
        input.collection,
        input.id,
        input.publishAt ?? '',
        { actor, stage: true },
      )) as store.Pending
      return staged(
        pending,
        'Schedule change staged for human approval in the review queue.',
      )
    }

    case 'list_translations':
      return store.listTranslations(input.collection, input.id)

    default:
      throw new CmsError(`Unknown operation: ${name}`, 'NOT_FOUND')
  }
}
