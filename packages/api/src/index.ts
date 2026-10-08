/**
 * `@tanstack/cms-api` — the CMS API layer.
 *
 * Transport-agnostic operations over the `@tanstack/cms-core` engine, plus
 * the adapters that serve them:
 * - `@tanstack/cms-api/start` — TanStack Start server functions (in-process).
 * - `@tanstack/cms-api/http` — a mountable `(Request) => Response` handler
 *   for any server (Nitro, Hono, Express…), and the framework-agnostic
 *   handlers the Start route files delegate to.
 */
export {
  ops,
  textAdapter,
  hasTextAi,
  resolveAuthSession,
} from './ops'
export type {
  CmsContext,
  CmsOperation,
  CmsOpName,
  OpInput,
  OpOutput,
} from './ops'
export { cmsMcp } from './mcp'
export {
  saveImage,
  readImage,
  listMedia,
  deleteMedia,
  type MediaItem,
} from './media'
export {
  uploadImage,
  aiImage,
  hasImageAi,
  listUploadedMedia,
  deleteUploadedMedia,
} from './images'
export {
  createCmsApiHandler,
  handleCmsApi,
  handleMcpApi,
  handleMediaApi,
  handleOpApi,
} from './http'
export type { CmsApiHandlerOptions } from './http'
