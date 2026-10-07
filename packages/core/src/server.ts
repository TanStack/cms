/**
 * `@tanstack/cms-core/server` — server-only runtime.
 *
 * The SQLite content store (`.data/cms.db`) + review queue, the single `runOp`
 * path every agent surface funnels through, the CMS operations as `@tanstack/ai`
 * tools, the HTTP MCP server, the TanStack Start server functions behind the
 * admin UI, and the media/image handlers. Do not import this from client code.
 */
export * from './server/store'
export { runOp } from './server/cms-ops'
export { cmsTools } from './server/cms-tools'
export { cmsMcp } from './server/mcp'
export * from './server/api'
export {
  uploadImage,
  aiImage,
  hasImageAi,
  listUploadedMedia,
  deleteUploadedMedia,
} from './server/images'
export {
  saveImage,
  readImage,
  listMedia,
  deleteMedia,
  type MediaItem,
} from './server/media'
export {
  resolveSession,
  requireAuthenticated,
  requireAdmin,
  requireEditor,
  verifyMcpAccess,
} from './server/auth'
