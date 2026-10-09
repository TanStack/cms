/**
 * `@tanstack/cms-api/start` — TanStack Start transport adapter.
 *
 * Wraps every CMS operation in a `createServerFn` of the same name.
 * `@tanstack/cms-ui-react` imports these; they run in-process (no HTTP hop)
 * through `invokeOp`, which resolves the session from the incoming request and
 * enforces the op's declared access.
 *
 * (Each server function must be a top-level `createServerFn` call for the
 * Start compiler, so they're spelled out rather than generated.)
 *
 * ```ts
 * import { listDocumentSummaries, saveDoc } from '@tanstack/cms-api/start'
 * ```
 */
import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { invokeOp, ops } from './ops'

const req = () => ({ request: getRequest() })

export const getAuthSession = createServerFn({ method: 'GET' })
  .validator(ops.getAuthSession.input)
  .handler(({ data }) => invokeOp('getAuthSession', data, req()))

export const listDocumentSummaries = createServerFn({ method: 'GET' })
  .validator(ops.listDocumentSummaries.input)
  .handler(({ data }) => invokeOp('listDocumentSummaries', data, req()))

export const getDocument = createServerFn({ method: 'GET' })
  .validator(ops.getDocument.input)
  .handler(({ data }) => invokeOp('getDocument', data, req()))

export const getPublicDocument = createServerFn({ method: 'GET' })
  .validator(ops.getPublicDocument.input)
  .handler(({ data }) => invokeOp('getPublicDocument', data, req()))

export const listPublishedDocuments = createServerFn({ method: 'GET' })
  .validator(ops.listPublishedDocuments.input)
  .handler(({ data }) => invokeOp('listPublishedDocuments', data, req()))

export const getDocEditorMeta = createServerFn({ method: 'GET' })
  .validator(ops.getDocEditorMeta.input)
  .handler(({ data }) => invokeOp('getDocEditorMeta', data, req()))

export const restoreDocRevision = createServerFn({ method: 'POST' })
  .validator(ops.restoreDocRevision.input)
  .handler(({ data }) => invokeOp('restoreDocRevision', data, req()))

export const saveDoc = createServerFn({ method: 'POST' })
  .validator(ops.saveDoc.input)
  .handler(({ data }) => invokeOp('saveDoc', data, req()))

export const discardDraft = createServerFn({ method: 'POST' })
  .validator(ops.discardDraft.input)
  .handler(({ data }) => invokeOp('discardDraft', data, req()))

export const resolveRedirect = createServerFn({ method: 'GET' })
  .validator(ops.resolveRedirect.input)
  .handler(({ data }) => invokeOp('resolveRedirect', data, req()))

export const createDoc = createServerFn({ method: 'POST' })
  .validator(ops.createDoc.input)
  .handler(({ data }) => invokeOp('createDoc', data, req()))

export const deleteDoc = createServerFn({ method: 'POST' })
  .validator(ops.deleteDoc.input)
  .handler(({ data }) => invokeOp('deleteDoc', data, req()))

export const bulkDocuments = createServerFn({ method: 'POST' })
  .validator(ops.bulkDocuments.input)
  .handler(({ data }) => invokeOp('bulkDocuments', data, req()))

export const proposeEdit = createServerFn({ method: 'POST' })
  .validator(ops.proposeEdit.input)
  .handler(({ data }) => invokeOp('proposeEdit', data, req()))

export const reviewSnapshot = createServerFn({ method: 'GET' })
  .validator(ops.reviewSnapshot.input)
  .handler(({ data }) => invokeOp('reviewSnapshot', data, req()))

export const approveChange = createServerFn({ method: 'POST' })
  .validator(ops.approveChange.input)
  .handler(({ data }) => invokeOp('approveChange', data, req()))

export const rejectChange = createServerFn({ method: 'POST' })
  .validator(ops.rejectChange.input)
  .handler(({ data }) => invokeOp('rejectChange', data, req()))

export const agentChat = createServerFn({ method: 'POST' })
  .validator(ops.agentChat.input)
  .handler(({ data }) => invokeOp('agentChat', data, req()))

export const editPageBlocks = createServerFn({ method: 'POST' })
  .validator(ops.editPageBlocks.input)
  .handler(({ data }) => invokeOp('editPageBlocks', data, req()))

export const editBlockWithAi = createServerFn({ method: 'POST' })
  .validator(ops.editBlockWithAi.input)
  .handler(({ data }) => invokeOp('editBlockWithAi', data, req()))

export const editFieldWithAi = createServerFn({ method: 'POST' })
  .validator(ops.editFieldWithAi.input)
  .handler(({ data }) => invokeOp('editFieldWithAi', data, req()))

export const savePageBlocks = createServerFn({ method: 'POST' })
  .validator(ops.savePageBlocks.input)
  .handler(({ data }) => invokeOp('savePageBlocks', data, req()))

export const listApiKeys = createServerFn({ method: 'GET' })
  .validator(ops.listApiKeys.input)
  .handler(({ data }) => invokeOp('listApiKeys', data, req()))

export const createApiKey = createServerFn({ method: 'POST' })
  .validator(ops.createApiKey.input)
  .handler(({ data }) => invokeOp('createApiKey', data, req()))

export const revokeApiKey = createServerFn({ method: 'POST' })
  .validator(ops.revokeApiKey.input)
  .handler(({ data }) => invokeOp('revokeApiKey', data, req()))

export {
  aiImage,
  deleteUploadedMedia,
  getMediaUsage,
  listUploadedMedia,
  updateUploadedMedia,
  uploadImage,
} from './images'

// Runtime helpers (`ops`, `invokeOp`, …) come from `@tanstack/cms-api`. This
// module is imported by client code, so it must not re-export the server graph.
export type {
  CmsContext,
  CmsOpContext,
  CmsOperation,
  CmsOpName,
  OpAccess,
  OpInput,
  OpOutput,
} from './ops'
