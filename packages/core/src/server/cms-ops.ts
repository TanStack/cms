/**
 * Server-side handlers for the CMS operations declared in `../ops`.
 *
 * `runOp(name, input, actor)` is the one place every agent surface funnels
 * through — the content agent, the HTTP MCP server, and the `/api/cms` RPC
 * (WebMCP). `actor` is recorded on staged writes so the review queue and audit
 * trail show who proposed each change.
 *
 * Server-only (imports the node:fs-backed store).
 */
import * as store from './store'

export function runOp(name: string, input: any, actor: string): unknown {
  switch (name) {
    case 'list_collections':
      return store.listCollectionsMeta()

    case 'list_documents':
      return store.listDocuments(input?.collection, {
        locale: input?.locale,
      })

    case 'read_document': {
      const doc =
        store.readDocument(input.collection, input.id) ??
        store.readDocumentWithPending(input.collection, input.id).doc
      if (!doc) {
        throw new store.CmsError(
          `No ${input.collection} document with id "${input.id}".`,
        )
      }
      return doc
    }

    case 'create_document': {
      const pending = store.stageWrite({
        collection: input.collection,
        docId: input.id,
        type: 'create',
        doc: input.doc,
        actor,
        instruction: input.instruction,
      })
      return {
        staged: true,
        pendingId: pending.id,
        status: 'Staged for human approval in the review queue.',
        resultingDocument: pending.after,
      }
    }

    case 'update_document': {
      const existing =
        store.readDocument(input.collection, input.id) ??
        store.readDocumentWithPending(input.collection, input.id).doc
      if (!existing) {
        throw new store.CmsError(
          `No ${input.collection} document with id "${input.id}".`,
        )
      }
      const pending = store.stageWrite({
        collection: input.collection,
        docId: input.id,
        type: 'update',
        doc: { ...existing, ...input.doc },
        actor,
        instruction: input.instruction,
      })
      return {
        staged: true,
        pendingId: pending.id,
        status: 'Staged for human approval in the review queue.',
        resultingDocument: pending.after,
      }
    }

    case 'delete_document': {
      const pending = store.deleteDocument(input.collection, input.id, {
        actor,
        stage: true,
        instruction: input.instruction,
      }) as store.Pending
      return {
        staged: true,
        pendingId: pending.id,
        status: 'Deletion staged for human approval in the review queue.',
      }
    }

    case 'unpublish_document': {
      const pending = store.unpublishDocument(input.collection, input.id, {
        actor,
        stage: true,
        instruction: input.instruction,
      }) as store.Pending
      return {
        staged: true,
        pendingId: pending.id,
        status: 'Unpublish staged for human approval in the review queue.',
      }
    }

    case 'search_documents':
      return store.queryDocuments({
        collection: input?.collection,
        query: input?.query,
        locale: input?.locale,
        publishedOnly: input?.publishedOnly,
        limit: input?.limit,
        offset: input?.offset,
      })

    case 'list_revisions':
      return store.listRevisions(input.collection, input.id)

    case 'restore_revision': {
      const pending = store.restoreRevision(
        input.collection,
        input.id,
        input.revision,
        { actor, stage: true },
      ) as store.Pending
      return {
        staged: true,
        pendingId: pending.id,
        status:
          'Revision restore staged for human approval in the review queue.',
      }
    }

    case 'schedule_document': {
      const pending = store.scheduleDocument(
        input.collection,
        input.id,
        input.publishAt ?? '',
        { actor, stage: true },
      ) as store.Pending
      return {
        staged: true,
        pendingId: pending.id,
        status:
          'Schedule change staged for human approval in the review queue.',
      }
    }

    case 'list_translations':
      return store.listTranslations(input.collection, input.id)

    default:
      throw new store.CmsError(`Unknown operation: ${name}`)
  }
}
