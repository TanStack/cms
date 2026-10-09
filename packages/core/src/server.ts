/**
 * `@tanstack/cms-core/server` — server-only engine runtime.
 *
 * The content engine over the configured `StorageAdapter` (review queue,
 * revisions, scheduling, i18n), the single `runOp` path every agent surface
 * funnels through, the CMS operations as `@tanstack/ai` tools, and the
 * framework-agnostic auth guards. The HTTP/MCP/media handlers and UI
 * operations live in `@tanstack/cms-api`. Do not import this from client code.
 */
export * from './server/store'
export {
  saveMedia,
  getMediaItem,
  listMediaItems,
  updateMediaItem,
  findMediaUsage,
  deleteMediaItem,
  readMedia,
  mediaResponseHeaders,
  mediaUrl,
  mediaIdFromUrl,
  resolveMediaAdapter,
  snapWidth,
  IMAGE_WIDTHS,
  MEDIA_URL_PREFIX,
  DEFAULT_MAX_UPLOAD_BYTES,
} from './server/media'
export type {
  MediaItem,
  MediaRead,
  SaveMediaOptions,
  ImageFormat,
  ImageTransform,
} from './server/media'
export { sanitizeSvg } from './server/svg'
export {
  buildRobots,
  buildSitemap,
  listSitemapEntries,
  resolveRedirect,
  resolveSiteUrl,
  DEFAULT_ROBOTS_DISALLOW,
} from './server/seo'
export type { RedirectMatch, SitemapEntry } from './server/seo'
export {
  deliverWebhook,
  flushWebhooks,
  signWebhook,
  subscribeCmsEvents,
  verifyWebhookSignature,
} from './server/webhooks'
export type {
  CmsEventListener,
  WebhookDelivery,
  WebhookPayload,
} from './server/webhooks'
export {
  CMS_EXPORT_FORMAT,
  CMS_EXPORT_VERSION,
  backupCms,
  exportContent,
  importContent,
  migrateStorage,
  parseCmsExport,
  seedContent,
  storageStatus,
} from './server/transfer'
export type {
  BackupResult,
  CmsExport,
  CmsExportDocument,
  ExportOptions,
  ImportMode,
  ImportOptions,
  ImportResult,
  StorageStatus,
} from './server/transfer'
export { runOp } from './server/cms-ops'
export { cmsTools } from './server/cms-tools'
export {
  resolveSession,
  runWithSession,
  currentSession,
  requirePermission,
  assertCollectionAccess,
  requireAuthenticated,
  requireAdmin,
  requireEditor,
  verifyMcpAccess,
  isDevAuth,
  createApiKey,
  listApiKeys,
  revokeApiKey,
  API_KEY_PREFIX,
} from './server/auth'
export type { CreateApiKeyInput, ApiKeySummary } from './server/auth'
export { redactDoc, protectWrite, accessibleCollections } from './server/access'
export {
  assertTrustedOrigin,
  rateLimit,
  clientKey,
  DEFAULT_RATE_LIMITS,
} from './server/security'
export type { RateLimitBucket } from './server/security'
