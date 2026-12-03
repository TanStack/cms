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
  agentActorName,
  allOps,
  findOp,
  invokeAnyOp,
  invokeOp,
  ops,
  READ_MODE_HEADER,
  requestAccessContext,
  resolveAuthSession,
  runAgent,
} from './ops'
export {
  aiCapabilities,
  loadTanstackAi,
  resolveImageAdapter,
  resolveTextAdapter,
} from './ai'
export type { CmsAiCapabilityFlags } from './ai'
export type {
  ChangeSetReview,
  CmsContext,
  CmsOpContext,
  CmsOperation,
  CmsOpName,
  OpAccess,
  OpInput,
  OpOutput,
  ResolvedOp,
} from './ops'
// `cmsMcp` (and the MCP server, which pulls `@tanstack/ai-mcp`) lives at the
// `@tanstack/cms-api/mcp` subpath so the main entry stays MCP-free. Mount it via
// `createCmsApiHandler({ mcp: cmsMcp })` or `handleMcpApi(request, cmsMcp)`.
export type { CmsMcpHandler } from './mcp'
export type { MediaItem, MediaKind } from '@tanstack/cms-core/server'
export {
  createCmsApiHandler,
  handleCmsApi,
  handleEventsApi,
  handleHealthApi,
  handleMcpApi,
  handleMediaApi,
  handleMediaUploadApi,
  handleOpApi,
  handleRedirect,
  handleRobotsApi,
  handleSitemapApi,
  requestIdFor,
} from './http'
export type { CmsApiHandlerOptions } from './http'
export { buildOpenApiDocument, CMS_API_BASE, CMS_API_VERSION } from './openapi'
export type { OpenApiOptions } from './openapi'
