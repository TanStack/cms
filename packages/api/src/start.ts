/**
 * `@tanstack/cms-api/start` — TanStack Start transport adapter.
 *
 * Wraps every CMS operation in a `createServerFn` with the same name and
 * input/output shapes the CMS UI has always imported. `@tanstack/cms-ui-react`
 * imports these; they run in-process (no HTTP hop) with the incoming request
 * passed through for auth.
 *
 * ```ts
 * import { listDocs, saveDoc } from '@tanstack/cms-api/start'
 * ```
 */
import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { ops } from './ops'

const req = () => ({ request: getRequest() })

export const getAuthSession = createServerFn({ method: 'GET' })
  .validator(ops.getAuthSession.input)
  .handler(({ data }) => ops.getAuthSession.run(data, req()))

export const listDocs = createServerFn({ method: 'GET' })
  .validator(ops.listDocs.input)
  .handler(({ data }) => ops.listDocs.run(data, req()))

export const listPublicDocs = createServerFn({ method: 'GET' })
  .validator(ops.listPublicDocs.input)
  .handler(({ data }) => ops.listPublicDocs.run(data, req()))

export const getDocEditorMeta = createServerFn({ method: 'GET' })
  .validator(ops.getDocEditorMeta.input)
  .handler(({ data }) => ops.getDocEditorMeta.run(data, req()))

export const restoreDocRevision = createServerFn({ method: 'POST' })
  .validator(ops.restoreDocRevision.input)
  .handler(({ data }) => ops.restoreDocRevision.run(data, req()))

export const saveDoc = createServerFn({ method: 'POST' })
  .validator(ops.saveDoc.input)
  .handler(({ data }) => ops.saveDoc.run(data, req()))

export const createDoc = createServerFn({ method: 'POST' })
  .validator(ops.createDoc.input)
  .handler(({ data }) => ops.createDoc.run(data, req()))

export const deleteDoc = createServerFn({ method: 'POST' })
  .validator(ops.deleteDoc.input)
  .handler(({ data }) => ops.deleteDoc.run(data, req()))

export const proposeEdit = createServerFn({ method: 'POST' })
  .validator(ops.proposeEdit.input)
  .handler(({ data }) => ops.proposeEdit.run(data, req()))

export const reviewSnapshot = createServerFn({ method: 'GET' })
  .validator(ops.reviewSnapshot.input)
  .handler(({ data }) => ops.reviewSnapshot.run(data, req()))

export const approveChange = createServerFn({ method: 'POST' })
  .validator(ops.approveChange.input)
  .handler(({ data }) => ops.approveChange.run(data, req()))

export const rejectChange = createServerFn({ method: 'POST' })
  .validator(ops.rejectChange.input)
  .handler(({ data }) => ops.rejectChange.run(data, req()))

export const agentChat = createServerFn({ method: 'POST' })
  .validator(ops.agentChat.input)
  .handler(({ data }) => ops.agentChat.run(data, req()))

export const editPageBlocks = createServerFn({ method: 'POST' })
  .validator(ops.editPageBlocks.input)
  .handler(({ data }) => ops.editPageBlocks.run(data, req()))

export const editBlockWithAi = createServerFn({ method: 'POST' })
  .validator(ops.editBlockWithAi.input)
  .handler(({ data }) => ops.editBlockWithAi.run(data, req()))

export const editFieldWithAi = createServerFn({ method: 'POST' })
  .validator(ops.editFieldWithAi.input)
  .handler(({ data }) => ops.editFieldWithAi.run(data, req()))

export const savePageBlocks = createServerFn({ method: 'POST' })
  .validator(ops.savePageBlocks.input)
  .handler(({ data }) => ops.savePageBlocks.run(data, req()))

/** Also re-export the operation helpers for app-level composition. */
export { hasTextAi, resolveAuthSession, textAdapter, ops } from './ops'
export type { CmsContext, CmsOpName, OpInput, OpOutput } from './ops'
