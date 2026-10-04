/**
 * Server-side handlers for the CMS operations declared in `@/cms-schemas`.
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
      return store.listDocuments(input?.collection)

    case 'read_document': {
      const doc = store.readDocument(input.collection, input.id)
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
      const pending = store.stageWrite({
        collection: input.collection,
        docId: input.id,
        type: 'update',
        doc: input.doc,
        actor,
        instruction: input.instruction,
      })
      return {
        staged: true,
        pendingId: pending.id,
        status: 'Staged for human approval in the review queue.',
      }
    }

    default:
      throw new store.CmsError(`Unknown operation: ${name}`)
  }
}
