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
export { invokeOp, ops, resolveAuthSession } from './ops'
export { aiCapabilities, resolveImageAdapter, resolveTextAdapter } from './ai'
export type { CmsAiCapabilityFlags } from './ai'
export type {
  CmsContext,
  CmsOpContext,
  CmsOperation,
  CmsOpName,
  OpAccess,
  OpInput,
  OpOutput,
} from './ops'
export { cmsMcp } from './mcp'
export type { MediaItem } from '@tanstack/cms-core/server'
export {
  uploadImage,
  aiImage,
  listUploadedMedia,
  getMediaUsage,
  updateUploadedMedia,
  deleteUploadedMedia,
} from './images'
export {
  createCmsApiHandler,
  handleCmsApi,
  handleEventsApi,
  handleMcpApi,
  handleMediaApi,
  handleMediaUploadApi,
  handleOpApi,
  handleRedirect,
  handleRobotsApi,
  handleSitemapApi,
} from './http'
export type { CmsApiHandlerOptions } from './http'
export { buildOpenApiDocument, CMS_API_BASE, CMS_API_VERSION } from './openapi'
export type { OpenApiOptions } from './openapi'
