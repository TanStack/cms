/**
 * `@tanstack/cms-core/server` — server-only engine runtime.
 *
 * The content engine over the configured `StorageAdapter` (review queue,
 * revisions, scheduling, i18n), the single `runOp` path every agent surface
 * funnels through, the CMS operations as `@tanstack/ai` tools, and the
 * framework-agnostic auth guards. The HTTP/MCP/media handlers and UI
 * operations live in `@tanstack/cms-api`. Do not import this from client code.
 */
// The content engine surface, re-exported explicitly from `./server/store`.
// `CommentRecord` is intentionally omitted here — it is re-exported below from
// `./storage/types` (the same symbol) to avoid a duplicate export declaration.
export {
  CmsError,
  isCmsError,
  toCmsError,
  statusForCode,
  getStorage,
  resolveStorageAdapter,
  isScalarField,
  dbFile,
  closeStore,
  listCollectionsMeta,
  queryDocumentSummaries,
  listDocuments,
  readDocument,
  readTrashedDocument,
  readDocumentWithPending,
  populateRelations,
  readSingleton,
  readDocumentBySlug,
  findDocumentBySlug,
  listPublicDocuments,
  findReferences,
  listTranslations,
  normalizeWhere,
  queryDocuments,
  reindexDocuments,
  groupDocuments,
  stageWrite,
  submitWrite,
  listPending,
  getPending,
  approve,
  saveDraft,
  discardDraft,
  reject,
  listAudit,
  addComment,
  listComments,
  resolveComment,
  deleteComment,
  openCommentCounts,
  assignDocument,
  commitDocument,
  deleteDocument,
  restoreDocument,
  commitDeletion,
  unpublishDocument,
  listRevisions,
  restoreRevision,
  runScheduledPublishing,
  scheduleDocument,
  actOnDocument,
  availableDocumentActions,
  documentStateLabel,
  documentStateStrategy,
  documentWriteState,
  listStrandedChangeSets,
  readChangeSet,
  runAct,
  runSave,
} from './server/store'
// Optional storage-capability narrowing (auth users / api keys / user roles).
export { requireStorageCapability } from './storage/capabilities'
export type { StorageCapability } from './storage/capabilities'
export type {
  CmsErrorCode,
  CmsErrorJson,
  WriteType,
  PendingRecord,
  PendingSource,
  AuditRecord,
  RevisionRecord,
  MediaRecord,
  MediaKind,
  MediaListFilter,
  ApiKeyRecord,
  DocumentRecord,
  DocumentIndex,
  StorageAdapter,
  Pending,
  AuditEntry,
  Revision,
  TranslationSummary,
  DocSummary,
  DocStatus,
  DocumentSummaryQuery,
  DocumentReference,
  QueryDocumentsOptions,
  WhereInput,
  QueryDocumentsResult,
  StageWriteArgs,
  ApproveOptions,
  AddCommentArgs,
  AssignArgs,
  CommitOptions,
  DeleteOptions,
  ScheduledPublishResult,
  IncomingChange,
  RefusalRule,
  StrandedChangeSet,
  StrategyOutcome,
  ActOutcome,
  RunSaveOptions,
  SaveOutcome,
} from './server/store'
export {
  interfaceCollectionName,
  createInterfaceQuery,
  interfaceDriver,
  executeInterface,
  listInterfaces,
  getInterfaceEditor,
  getInterfaceMetadata,
  submitInterface,
  readInterface,
  dispatchInterfaceEvent,
  previewInterfaceEvent,
  refreshInterfaceComponents,
} from './server/interfaces'
export {
  getInterfaceScheduleStatus,
  setInterfaceSchedulePaused,
  refreshInterfaceSnapshot,
  runInterfaceSchedules,
  handleInterfaceScheduleEvent,
} from './server/interface-schedules'
export type { InterfaceScheduleStatus } from './server/interface-schedules'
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
  snapHeight,
  snapQuality,
  focalCropWindow,
  IMAGE_WIDTHS,
  IMAGE_QUALITIES,
  MEDIA_URL_PREFIX,
  DEFAULT_MAX_UPLOAD_BYTES,
} from './server/media'
export type {
  MediaItem,
  MediaRead,
  SaveMediaOptions,
  UpdateMediaPatch,
  ImageFormat,
  ImageTransform,
  ReadMediaOptions,
} from './server/media'
export {
  sweepAssetOrphans,
  ORPHAN_SWEEP_HANDLER_ID,
} from './server/asset-sweep'
export type { OrphanSweepResult } from './server/asset-sweep'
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
  signWebhook,
  verifyWebhookSignature,
} from './server/webhooks'
export type {
  WebhookAttempt,
  WebhookDelivery,
  WebhookPayload,
} from './server/webhooks'
export { queueNotification, flushNotifications } from './server/notifications'
export {
  onCmsEvent,
  cmsEventDocument,
  cmsEventPreviousDocument,
  shareCmsEventScope,
  cmsEventScope,
} from './server/events'
export type { CmsEvent, CmsEventListener, CmsEventName } from './server/events'
// Async event dispatcher (durable, retried, at-least-once delivery).
export {
  runEventDispatch,
  eventHandlers,
  listDeadLetterEvents,
  listEventSchedules,
  isHandlerDisabled,
  enableHandler,
  kickDispatch,
} from './server/dispatcher'
export type { DispatchResult } from './server/dispatcher'
export {
  enqueueEvent,
  runWithCausation,
  currentCausation,
  changedFields,
} from './server/outbox'
export { parseCron, cronMatches, nextCronRun } from './lib/cron'
export type { CronExpr } from './lib/cron'
export type {
  EventRecord,
  EventStatus,
  DeadLetterRecord,
  ScheduleRecord,
  OutboxOps,
  CommentRecord,
  CommentOps,
} from './storage/types'
export {
  CMS_EXPORT_FORMAT,
  CMS_EXPORT_VERSION,
  backupCms,
  exportContent,
  importContent,
  migrateStorage,
  parseCmsExport,
  seedContent,
  storageHealth,
  storageStatus,
} from './server/transfer'
export type {
  BackupResult,
  StorageHealth,
  CmsExport,
  CmsExportDocument,
  ExportOptions,
  ImportMode,
  ImportOptions,
  ImportResult,
  StorageStatus,
} from './server/transfer'
export {
  contentMigrationStatus,
  latestContentVersion,
  migrateContent,
} from './server/content-migrations'
export type {
  ContentMigrationResult,
  ContentMigrationStatus,
  MigrateContentOptions,
} from './server/content-migrations'
// Access contexts: who reads, with which permissions, in which mode.
export {
  publicContext,
  accessContext,
  systemContext,
  previewContext,
  previewTokenContext,
  withMode,
  narrowMode,
  isAccessContext,
  parseReadMode,
  canReadCollection,
  canReadDocument,
  assertReadable,
  redactFor,
} from './server/access-context'
export type {
  AccessActor,
  AccessContext,
  ReadMode,
  TrustedActorKind,
} from './server/access-context'
export { cmsAs } from './server/cms-as'
export type { CmsAs, CmsReads, CmsWrites } from './server/cms-as'
// The read and write verbs' context forms, underneath `cmsAs`.
export {
  actAs,
  getAs,
  listAs,
  saveAs,
  queryDocumentsAs,
  groupDocumentsAs,
  queryDocumentSummariesAs,
  listDocumentsAs,
  readDocumentAs,
  readDocumentWithPendingAs,
  readSingletonAs,
  readDocumentBySlugAs,
  findDocumentBySlugAs,
  populateRelationsAs,
  findReferencesAs,
  listTranslationsAs,
  listRevisionsAs,
} from './server/store'
export type { DocumentWithPending, ListDocumentsOptions } from './server/store'
export { agentOps, runOp } from './server/cms-ops'
export {
  cmsTools,
  listSkills,
  proposeSkillInstall,
  CMS_ACCESS_KEY,
} from './server/cms-tools'
export type { CoreSkillSummary, CmsToolsOptions } from './server/cms-tools'
export { isMissingModule, loadTanstackAi, missingPeer } from './server/optional'
export {
  resolveSession,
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
  recordAdminAudit,
  API_KEY_PREFIX,
} from './server/auth'
export type { CreateApiKeyInput, ApiKeySummary } from './server/auth'
export {
  createPreviewToken,
  verifyPreviewToken,
  revokePreviewToken,
  PREVIEW_TOKEN_PREFIX,
  DEFAULT_PREVIEW_TTL_MS,
  MAX_PREVIEW_TTL_MS,
} from './server/preview-tokens'
export type {
  CreatePreviewTokenInput,
  PreviewTokenRecord,
  PreviewTokenSummary,
  PreviewTokenFailure,
} from './server/preview-tokens'
export {
  resolveUserRole,
  listUserRoleMappings,
  setUserRole,
  removeUserRole,
} from './server/user-roles'
export type {
  SetUserRoleInput,
  ResolvedUserRole,
  UserRoleMappingSummary,
} from './server/user-roles'
export {
  createDbAuth,
  createDbUser,
  acceptInvite,
  listDbUsers,
  setDbUserDisabled,
  verifyCredentials,
  hashPassword,
  verifyPassword,
  issueSessionCookie,
  clearSessionCookie,
} from './server/db-auth'
export type {
  DbAuthOptions,
  CreateUserInput,
  DbAuthUserSummary,
} from './server/db-auth'
export {
  redactDoc,
  protectWrite,
  accessibleCollections,
  assertQueryableFields,
} from './server/access'
export {
  assertTrustedOrigin,
  rateLimit,
  clientKey,
  DEFAULT_RATE_LIMITS,
} from './server/security'
export type { RateLimitBucket } from './server/security'
