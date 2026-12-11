/**
 * `@tanstack/cms-api/start` — TanStack Start transport adapter.
 *
 * Wraps every CMS operation in a `createServerFn` of the same name.
 * `@tanstack/cms-ui-react` imports these; they run in-process (no HTTP hop)
 * through `invokeOp`, with the access context built from the incoming request
 * (`requestAccessContext(getRequest())`), and enforce the op's declared
 * access. `getCmsAccessContext()` hands the same context to your own server
 * functions.
 *
 * Each server function must be a top-level `createServerFn` call for the
 * Start compiler, so they're spelled out rather than generated; a test keeps
 * this list in sync with `ops`. Agent tools and app ops are reached through
 * `callOp`.
 *
 * ```ts
 * import { get, list, save } from '@tanstack/cms-api/start'
 * ```
 */
import { createServerFn, createServerOnlyFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { z } from 'zod'
import { invokeAnyOp, invokeOp, ops, requestAccessContext } from './ops'
import type { OpOutput } from './ops'
import type {
  JsonValue,
  RegisteredOpInput,
  RegisteredOpName,
  RegisteredOpOutput,
} from '@tanstack/cms-core'
import type { AccessContext, ReadMode } from '@tanstack/cms-core/server'

const req = async () => {
  const request = getRequest()
  return { request, access: await requestAccessContext(request) }
}

/**
 * The access context of the current Start request, for your own server
 * functions: `cmsAs(cms, await getCmsAccessContext())`. It reads as the
 * request's session, in `mode`, else the `x-cms-read-mode` header, else
 * `live` (published only). Pass `{ mode: 'edit' }` to show a signed-in editor
 * the drafts they may read. Other hosts call `requestAccessContext(request)`.
 */
export const getCmsAccessContext = createServerOnlyFn(
  (options?: { mode?: ReadMode }): Promise<AccessContext> =>
    requestAccessContext(getRequest(), {
      defaultMode: 'live',
      ...(options?.mode && { mode: options.mode }),
    }),
)
export const refreshInterfaceComponents = createServerFn({ method: 'POST' })
  .validator(ops.refreshInterfaceComponents.input)
  .handler(async ({ data }) =>
    invokeOp('refreshInterfaceComponents', data, await req()),
  )
export const getInterfaceScheduleStatus = createServerFn({ method: 'GET' })
  .validator(ops.getInterfaceScheduleStatus.input)
  .handler(async ({ data }) =>
    invokeOp('getInterfaceScheduleStatus', data, await req()),
  )
export const setInterfaceSchedulePaused = createServerFn({ method: 'POST' })
  .validator(ops.setInterfaceSchedulePaused.input)
  .handler(async ({ data }) =>
    invokeOp('setInterfaceSchedulePaused', data, await req()),
  )
export const refreshInterfaceSnapshot = createServerFn({ method: 'POST' })
  .validator(ops.refreshInterfaceSnapshot.input)
  .handler(async ({ data }) =>
    invokeOp('refreshInterfaceSnapshot', data, await req()),
  )
export const getInterfaceMetadata = createServerFn({ method: 'GET' })
  .validator(ops.getInterfaceMetadata.input)
  .handler(async ({ data }) =>
    invokeOp('getInterfaceMetadata', data, await req()),
  )

export const listInterfaces = createServerFn({ method: 'GET' })
  .validator(ops.listInterfaces.input)
  .handler(async ({ data }) => invokeOp('listInterfaces', data, await req()))

export const getInterfaceEditor = createServerFn({ method: 'GET' })
  .validator(ops.getInterfaceEditor.input)
  .handler(async ({ data }) =>
    invokeOp('getInterfaceEditor', data, await req()),
  )

export const previewInterface = createServerFn({ method: 'POST' })
  .validator(ops.previewInterface.input)
  .handler(async ({ data }) => invokeOp('previewInterface', data, await req()))

export const previewInterfaceEvent = createServerFn({ method: 'POST' })
  .validator(ops.previewInterfaceEvent.input)
  .handler(async ({ data }) =>
    invokeOp('previewInterfaceEvent', data, await req()),
  )

export const submitInterface = createServerFn({ method: 'POST' })
  .validator(ops.submitInterface.input)
  .handler(async ({ data }) => invokeOp('submitInterface', data, await req()))

export const readInterface = createServerFn({ method: 'POST' })
  .validator(ops.readInterface.input)
  .handler(async ({ data }) => invokeOp('readInterface', data, await req()))

export const dispatchInterfaceEvent = createServerFn({ method: 'POST' })
  .validator(ops.dispatchInterfaceEvent.input)
  .handler(async ({ data }) =>
    invokeOp('dispatchInterfaceEvent', data, await req()),
  )

export const generateInterface = createServerFn({ method: 'POST' })
  .validator(ops.generateInterface.input)
  .handler(async ({ data }) => invokeOp('generateInterface', data, await req()))

export const getAuthSession = createServerFn({ method: 'GET' })
  .validator(ops.getAuthSession.input)
  .handler(async ({ data }) => invokeOp('getAuthSession', data, await req()))

export const get = createServerFn({ method: 'GET' })
  .validator(ops.get.input)
  .handler(async ({ data }) => invokeOp('get', data, await req()))

export const list = createServerFn({ method: 'GET' })
  .validator(ops.list.input)
  .handler(async ({ data }) => invokeOp('list', data, await req()))

export const releasesPending = createServerFn({ method: 'GET' })
  .validator(ops.releasesPending.input)
  .handler(async ({ data }) => invokeOp('releasesPending', data, await req()))

export const releasesList = createServerFn({ method: 'GET' })
  .validator(ops.releasesList.input)
  .handler(async ({ data }): Promise<OpOutput<'releasesList'>> =>
    invokeOp('releasesList', data, await req()),
  )

export const releasesGoLive = createServerFn({ method: 'POST' })
  .validator(ops.releasesGoLive.input)
  .handler(async ({ data }): Promise<OpOutput<'releasesGoLive'>> =>
    invokeOp('releasesGoLive', data, await req()),
  )

export const releasesRollback = createServerFn({ method: 'POST' })
  .validator(ops.releasesRollback.input)
  .handler(async ({ data }): Promise<OpOutput<'releasesRollback'>> =>
    invokeOp('releasesRollback', data, await req()),
  )

export const save = createServerFn({ method: 'POST' })
  .validator(ops.save.input)
  .handler(async ({ data }) => invokeOp('save', data, await req()))

export const act = createServerFn({ method: 'POST' })
  .validator(ops.act.input)
  .handler(async ({ data }) => invokeOp('act', data, await req()))

export const listDocumentSummaries = createServerFn({ method: 'GET' })
  .validator(ops.listDocumentSummaries.input)
  .handler(async ({ data }) =>
    invokeOp('listDocumentSummaries', data, await req()),
  )

export const getDocument = createServerFn({ method: 'GET' })
  .validator(ops.getDocument.input)
  .handler(async ({ data }) => invokeOp('getDocument', data, await req()))

export const getPublicDocument = createServerFn({ method: 'GET' })
  .validator(ops.getPublicDocument.input)
  .handler(async ({ data }) => invokeOp('getPublicDocument', data, await req()))

export const getDocEditorMeta = createServerFn({ method: 'GET' })
  .validator(ops.getDocEditorMeta.input)
  .handler(async ({ data }) => invokeOp('getDocEditorMeta', data, await req()))

export const restoreDocRevision = createServerFn({ method: 'POST' })
  .validator(ops.restoreDocRevision.input)
  .handler(async ({ data }) =>
    invokeOp('restoreDocRevision', data, await req()),
  )

export const discardDraft = createServerFn({ method: 'POST' })
  .validator(ops.discardDraft.input)
  .handler(async ({ data }) => invokeOp('discardDraft', data, await req()))

export const resolveRedirect = createServerFn({ method: 'GET' })
  .validator(ops.resolveRedirect.input)
  .handler(async ({ data }) => invokeOp('resolveRedirect', data, await req()))

export const deleteDoc = createServerFn({ method: 'POST' })
  .validator(ops.deleteDoc.input)
  .handler(async ({ data }) => invokeOp('deleteDoc', data, await req()))

export const restoreDoc = createServerFn({ method: 'POST' })
  .validator(ops.restoreDoc.input)
  .handler(async ({ data }) => invokeOp('restoreDoc', data, await req()))

export const purgeDoc = createServerFn({ method: 'POST' })
  .validator(ops.purgeDoc.input)
  .handler(async ({ data }) => invokeOp('purgeDoc', data, await req()))

export const bulkDocuments = createServerFn({ method: 'POST' })
  .validator(ops.bulkDocuments.input)
  .handler(async ({ data }) => invokeOp('bulkDocuments', data, await req()))

export const proposeEdit = createServerFn({ method: 'POST' })
  .validator(ops.proposeEdit.input)
  .handler(async ({ data }) => invokeOp('proposeEdit', data, await req()))

export const reviewSnapshot = createServerFn({ method: 'GET' })
  .validator(ops.reviewSnapshot.input)
  .handler(async ({ data }) => invokeOp('reviewSnapshot', data, await req()))

export const approveChange = createServerFn({ method: 'POST' })
  .validator(ops.approveChange.input)
  .handler(async ({ data }) => invokeOp('approveChange', data, await req()))

export const rejectChange = createServerFn({ method: 'POST' })
  .validator(ops.rejectChange.input)
  .handler(async ({ data }) => invokeOp('rejectChange', data, await req()))

export const agentChat = createServerFn({ method: 'POST' })
  .validator(ops.agentChat.input)
  .handler(async ({ data }) => invokeOp('agentChat', data, await req()))

export const editPageBlocks = createServerFn({ method: 'POST' })
  .validator(ops.editPageBlocks.input)
  .handler(async ({ data }) => invokeOp('editPageBlocks', data, await req()))

export const editBlockWithAi = createServerFn({ method: 'POST' })
  .validator(ops.editBlockWithAi.input)
  .handler(async ({ data }) => invokeOp('editBlockWithAi', data, await req()))

export const editFieldWithAi = createServerFn({ method: 'POST' })
  .validator(ops.editFieldWithAi.input)
  .handler(async ({ data }) => invokeOp('editFieldWithAi', data, await req()))

export const savePageBlocks = createServerFn({ method: 'POST' })
  .validator(ops.savePageBlocks.input)
  .handler(async ({ data }) => invokeOp('savePageBlocks', data, await req()))

export const listApiKeys = createServerFn({ method: 'GET' })
  .validator(ops.listApiKeys.input)
  .handler(async ({ data }) => invokeOp('listApiKeys', data, await req()))

export const createApiKey = createServerFn({ method: 'POST' })
  .validator(ops.createApiKey.input)
  .handler(async ({ data }) => invokeOp('createApiKey', data, await req()))

export const revokeApiKey = createServerFn({ method: 'POST' })
  .validator(ops.revokeApiKey.input)
  .handler(async ({ data }) => invokeOp('revokeApiKey', data, await req()))

export const createPreviewToken = createServerFn({ method: 'POST' })
  .validator(ops.createPreviewToken.input)
  .handler(async ({ data }) =>
    invokeOp('createPreviewToken', data, await req()),
  )

export const revokePreviewToken = createServerFn({ method: 'POST' })
  .validator(ops.revokePreviewToken.input)
  .handler(async ({ data }) =>
    invokeOp('revokePreviewToken', data, await req()),
  )

export const getPreviewDocument = createServerFn({ method: 'GET' })
  .validator(ops.getPreviewDocument.input)
  .handler(async ({ data }) =>
    invokeOp('getPreviewDocument', data, await req()),
  )

export const listUserRoleMappings = createServerFn({ method: 'GET' })
  .validator(ops.listUserRoleMappings.input)
  .handler(async ({ data }): Promise<OpOutput<'listUserRoleMappings'>> =>
    invokeOp('listUserRoleMappings', data, await req()),
  )

export const setUserRole = createServerFn({ method: 'POST' })
  .validator(ops.setUserRole.input)
  .handler(async ({ data }): Promise<OpOutput<'setUserRole'>> =>
    invokeOp('setUserRole', data, await req()),
  )

export const removeUserRole = createServerFn({ method: 'POST' })
  .validator(ops.removeUserRole.input)
  .handler(async ({ data }) => invokeOp('removeUserRole', data, await req()))

export const listDbUsers = createServerFn({ method: 'GET' })
  .validator(ops.listDbUsers.input)
  .handler(async ({ data }) => invokeOp('listDbUsers', data, await req()))

export const createDbUser = createServerFn({ method: 'POST' })
  .validator(ops.createDbUser.input)
  .handler(async ({ data }) => invokeOp('createDbUser', data, await req()))

export const setDbUserDisabled = createServerFn({ method: 'POST' })
  .validator(ops.setDbUserDisabled.input)
  .handler(async ({ data }) => invokeOp('setDbUserDisabled', data, await req()))

export const listComments = createServerFn({ method: 'GET' })
  .validator(ops.listComments.input)
  .handler(async ({ data }) => invokeOp('listComments', data, await req()))

export const resolveComment = createServerFn({ method: 'POST' })
  .validator(ops.resolveComment.input)
  .handler(async ({ data }) => invokeOp('resolveComment', data, await req()))

export const deleteComment = createServerFn({ method: 'POST' })
  .validator(ops.deleteComment.input)
  .handler(async ({ data }) => invokeOp('deleteComment', data, await req()))
export const listActivityLog = createServerFn({ method: 'GET' })
  .validator(ops.listActivityLog.input)
  .handler(async ({ data }) => invokeOp('listActivityLog', data, await req()))

export const listUploadedMedia = createServerFn({ method: 'GET' })
  .validator(ops.listUploadedMedia.input)
  .handler(async ({ data }) => invokeOp('listUploadedMedia', data, await req()))

export const getUploadedMedia = createServerFn({ method: 'GET' })
  .validator(ops.getUploadedMedia.input)
  .handler(async ({ data }) => invokeOp('getUploadedMedia', data, await req()))

export const getMediaUsage = createServerFn({ method: 'GET' })
  .validator(ops.getMediaUsage.input)
  .handler(async ({ data }) => invokeOp('getMediaUsage', data, await req()))

export const updateUploadedMedia = createServerFn({ method: 'POST' })
  .validator(ops.updateUploadedMedia.input)
  .handler(async ({ data }) =>
    invokeOp('updateUploadedMedia', data, await req()),
  )

export const deleteUploadedMedia = createServerFn({ method: 'POST' })
  .validator(ops.deleteUploadedMedia.input)
  .handler(async ({ data }) =>
    invokeOp('deleteUploadedMedia', data, await req()),
  )

export const uploadImage = createServerFn({ method: 'POST' })
  .validator(ops.uploadImage.input)
  .handler(async ({ data }) => invokeOp('uploadImage', data, await req()))

export const uploadMedia = createServerFn({ method: 'POST' })
  .validator(ops.uploadMedia.input)
  .handler(async ({ data }) => invokeOp('uploadMedia', data, await req()))

export const aiImage = createServerFn({ method: 'POST' })
  .validator(ops.aiImage.input)
  .handler(async ({ data }) => invokeOp('aiImage', data, await req()))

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
    async ({ data }) =>
      invokeAnyOp(data.name, data.input, await req()) as Promise<JsonValue>,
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
