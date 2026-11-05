/**
 * `@tanstack/cms-api/start` — TanStack Start transport adapter.
 *
 * Wraps every CMS operation in a `createServerFn` of the same name.
 * `@tanstack/cms-ui-react` imports these; they run in-process (no HTTP hop)
 * through `invokeOp`, which resolves the session from the incoming request and
 * enforces the op's declared access.
 *
 * Each server function must be a top-level `createServerFn` call for the
 * Start compiler, so they're spelled out rather than generated; a test keeps
 * this list in sync with `ops`. Agent tools and app ops are reached through
 * `callOp`.
 *
 * ```ts
 * import { listDocumentSummaries, saveDoc } from '@tanstack/cms-api/start'
 * ```
 */
import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { z } from 'zod'
import { invokeAnyOp, invokeOp, ops } from './ops'
import type {
  JsonValue,
  RegisteredOpInput,
  RegisteredOpName,
  RegisteredOpOutput,
} from '@tanstack/cms-core'

const req = () => ({ request: getRequest() })
export const refreshInterfaceComponents = createServerFn({ method: 'POST' })
  .validator(ops.refreshInterfaceComponents.input)
  .handler(({ data }) => invokeOp('refreshInterfaceComponents', data, req()))
export const getInterfaceScheduleStatus = createServerFn({ method: 'GET' })
  .validator(ops.getInterfaceScheduleStatus.input)
  .handler(({ data }) => invokeOp('getInterfaceScheduleStatus', data, req()))
export const setInterfaceSchedulePaused = createServerFn({ method: 'POST' })
  .validator(ops.setInterfaceSchedulePaused.input)
  .handler(({ data }) => invokeOp('setInterfaceSchedulePaused', data, req()))
export const refreshInterfaceSnapshot = createServerFn({ method: 'POST' })
  .validator(ops.refreshInterfaceSnapshot.input)
  .handler(({ data }) => invokeOp('refreshInterfaceSnapshot', data, req()))
export const getInterfaceMetadata = createServerFn({ method: 'GET' })
  .validator(ops.getInterfaceMetadata.input)
  .handler(({ data }) => invokeOp('getInterfaceMetadata', data, req()))

export const listInterfaces = createServerFn({ method: 'GET' })
  .validator(ops.listInterfaces.input)
  .handler(({ data }) => invokeOp('listInterfaces', data, req()))

export const getInterfaceEditor = createServerFn({ method: 'GET' })
  .validator(ops.getInterfaceEditor.input)
  .handler(({ data }) => invokeOp('getInterfaceEditor', data, req()))

export const previewInterface = createServerFn({ method: 'POST' })
  .validator(ops.previewInterface.input)
  .handler(({ data }) => invokeOp('previewInterface', data, req()))

export const previewInterfaceEvent = createServerFn({ method: 'POST' })
  .validator(ops.previewInterfaceEvent.input)
  .handler(({ data }) => invokeOp('previewInterfaceEvent', data, req()))

export const submitInterface = createServerFn({ method: 'POST' })
  .validator(ops.submitInterface.input)
  .handler(({ data }) => invokeOp('submitInterface', data, req()))

export const readInterface = createServerFn({ method: 'POST' })
  .validator(ops.readInterface.input)
  .handler(({ data }) => invokeOp('readInterface', data, req()))

export const dispatchInterfaceEvent = createServerFn({ method: 'POST' })
  .validator(ops.dispatchInterfaceEvent.input)
  .handler(({ data }) => invokeOp('dispatchInterfaceEvent', data, req()))

export const generateInterface = createServerFn({ method: 'POST' })
  .validator(ops.generateInterface.input)
  .handler(({ data }) => invokeOp('generateInterface', data, req()))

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

export const restoreDoc = createServerFn({ method: 'POST' })
  .validator(ops.restoreDoc.input)
  .handler(({ data }) => invokeOp('restoreDoc', data, req()))

export const purgeDoc = createServerFn({ method: 'POST' })
  .validator(ops.purgeDoc.input)
  .handler(({ data }) => invokeOp('purgeDoc', data, req()))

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

export const createPreviewToken = createServerFn({ method: 'POST' })
  .validator(ops.createPreviewToken.input)
  .handler(({ data }) => invokeOp('createPreviewToken', data, req()))

export const revokePreviewToken = createServerFn({ method: 'POST' })
  .validator(ops.revokePreviewToken.input)
  .handler(({ data }) => invokeOp('revokePreviewToken', data, req()))

export const getPreviewDocument = createServerFn({ method: 'GET' })
  .validator(ops.getPreviewDocument.input)
  .handler(({ data }) => invokeOp('getPreviewDocument', data, req()))

export const listUserRoleMappings = createServerFn({ method: 'GET' })
  .validator(ops.listUserRoleMappings.input)
  .handler(({ data }) => invokeOp('listUserRoleMappings', data, req()))

export const setUserRole = createServerFn({ method: 'POST' })
  .validator(ops.setUserRole.input)
  .handler(({ data }) => invokeOp('setUserRole', data, req()))

export const removeUserRole = createServerFn({ method: 'POST' })
  .validator(ops.removeUserRole.input)
  .handler(({ data }) => invokeOp('removeUserRole', data, req()))

export const listDbUsers = createServerFn({ method: 'GET' })
  .validator(ops.listDbUsers.input)
  .handler(({ data }) => invokeOp('listDbUsers', data, req()))

export const createDbUser = createServerFn({ method: 'POST' })
  .validator(ops.createDbUser.input)
  .handler(({ data }) => invokeOp('createDbUser', data, req()))

export const setDbUserDisabled = createServerFn({ method: 'POST' })
  .validator(ops.setDbUserDisabled.input)
  .handler(({ data }) => invokeOp('setDbUserDisabled', data, req()))

export const listComments = createServerFn({ method: 'GET' })
  .validator(ops.listComments.input)
  .handler(({ data }) => invokeOp('listComments', data, req()))

export const resolveComment = createServerFn({ method: 'POST' })
  .validator(ops.resolveComment.input)
  .handler(({ data }) => invokeOp('resolveComment', data, req()))

export const deleteComment = createServerFn({ method: 'POST' })
  .validator(ops.deleteComment.input)
  .handler(({ data }) => invokeOp('deleteComment', data, req()))
export const listActivityLog = createServerFn({ method: 'GET' })
  .validator(ops.listActivityLog.input)
  .handler(({ data }) => invokeOp('listActivityLog', data, req()))

export const listUploadedMedia = createServerFn({ method: 'GET' })
  .validator(ops.listUploadedMedia.input)
  .handler(({ data }) => invokeOp('listUploadedMedia', data, req()))

export const getUploadedMedia = createServerFn({ method: 'GET' })
  .validator(ops.getUploadedMedia.input)
  .handler(({ data }) => invokeOp('getUploadedMedia', data, req()))

export const getMediaUsage = createServerFn({ method: 'GET' })
  .validator(ops.getMediaUsage.input)
  .handler(({ data }) => invokeOp('getMediaUsage', data, req()))

export const updateUploadedMedia = createServerFn({ method: 'POST' })
  .validator(ops.updateUploadedMedia.input)
  .handler(({ data }) => invokeOp('updateUploadedMedia', data, req()))

export const deleteUploadedMedia = createServerFn({ method: 'POST' })
  .validator(ops.deleteUploadedMedia.input)
  .handler(({ data }) => invokeOp('deleteUploadedMedia', data, req()))

export const uploadImage = createServerFn({ method: 'POST' })
  .validator(ops.uploadImage.input)
  .handler(({ data }) => invokeOp('uploadImage', data, req()))

export const uploadMedia = createServerFn({ method: 'POST' })
  .validator(ops.uploadMedia.input)
  .handler(({ data }) => invokeOp('uploadMedia', data, req()))

export const aiImage = createServerFn({ method: 'POST' })
  .validator(ops.aiImage.input)
  .handler(({ data }) => invokeOp('aiImage', data, req()))

/** Extra per-call options the Start fetcher accepts alongside `data`. */
type CallOpFetchOptions = {
  headers?: HeadersInit
  signal?: AbortSignal
}

/**
 * The call surface of `callOp`: a typed overload for app ops registered via the
 * `Register` augmentation (`data.name` narrows `data.input` and the result),
 * plus an untyped fallback so agent tools, built-ins, and dynamic names still
 * compile. Mirrors the client's `call` overloads over the Start transport.
 */
export interface CallOp {
  <N extends RegisteredOpName>(
    opts: CallOpFetchOptions & {
      data: { name: N; input: RegisteredOpInput<N> }
    },
  ): Promise<RegisteredOpOutput<N>>
  <T = JsonValue>(
    opts: CallOpFetchOptions & { data: { name: string; input?: unknown } },
  ): Promise<T>
}

/**
 * Run any operation by name, including agent tools and the app's own ops
 * (`defineCms({ ops })`). The input is validated against the op's schema on the
 * server. When `name` is a registered app op (via `Register`), its input and
 * result are typed; otherwise the result is untyped (`JsonValue`).
 */
export const callOp = createServerFn({ method: 'POST' }) // oxlint-disable-line eslint-js/no-restricted-syntax -- serverFn's inferred type can't structurally match the hand-written CallOp overload; input/output are validated at runtime.
  .validator(z.object({ name: z.string(), input: z.unknown().optional() }))
  .handler(
    ({ data }) =>
      invokeAnyOp(data.name, data.input, req()) as Promise<JsonValue>,
  ) as unknown as CallOp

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
