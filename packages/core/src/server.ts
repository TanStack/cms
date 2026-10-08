/**
 * `@tanstack/cms-core/server` — server-only engine runtime.
 *
 * The SQLite content store (`.data/cms.db`) + review queue, the single `runOp`
 * path every agent surface funnels through, the CMS operations as `@tanstack/ai`
 * tools, and the framework-agnostic auth guards. The HTTP/MCP/media handlers
 * and UI operations live in `@tanstack/cms-api`. Do not import this from
 * client code.
 */
export * from './server/store'
export { runOp } from './server/cms-ops'
export { cmsTools } from './server/cms-tools'
export {
  resolveSession,
  requireAuthenticated,
  requireAdmin,
  requireEditor,
  verifyMcpAccess,
} from './server/auth'
