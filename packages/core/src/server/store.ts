/**
 * The CMS content engine: documents, the review gate, revisions, scheduling,
 * i18n, and relations — all async, over a pluggable `StorageAdapter`
 * (`defineCms({ storage })`, defaulting to SQLite at `<dataDir>/cms.db`).
 *
 * The engine owns the domain rules (validation, hooks, coalescing staged
 * writes, revision numbering); the adapter only persists records. It is
 * split by concern under `./store/`; this module is the public surface.
 *
 * Server-only.
 */
export { CmsError, isCmsError, toCmsError, statusForCode } from '../errors'
export type { CmsErrorCode, CmsErrorJson } from '../errors'
export {
  getStorage,
  resolveStorageAdapter,
  setDefaultStorageFactory,
} from './storage'
export type {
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
} from '../storage/types'
export { isScalarField } from './store/internal'
export type { Pending, AuditEntry, Revision } from './store/internal'
export { closeStore } from './store/connection'
export {
  listCollectionsMeta,
  readDocument,
  readTrashedDocument,
  listPublicDocuments,
  queryDocumentSummariesAs,
  listDocumentsAs,
  readDocumentAs,
  readDocumentWithPendingAs,
  populateRelationsAs,
  readSingletonAs,
  findReferencesAs,
  listTranslationsAs,
} from './store/read'
export type {
  TranslationSummary,
  DocSummary,
  DocStatus,
  DocumentSummaryQuery,
  DocumentReference,
  DocumentWithPending,
  ListDocumentsOptions,
} from './store/read'
export {
  normalizeWhere,
  queryDocuments,
  queryDocumentsAs,
  reindexDocuments,
  groupDocumentsAs,
  searchAs,
} from './store/query'
export type {
  QueryDocumentsOptions,
  WhereInput,
  QueryDocumentsResult,
} from './store/query'
export { getAs, listAs } from './store/verbs'
export { actAs, runAct, runSave, saveAs } from './store/write-verbs'
export type {
  ActOutcome,
  RunSaveOptions,
  SaveOutcome,
} from './store/write-verbs'
export {
  stageWrite,
  submitWrite,
  listPending,
  getPending,
  approve,
  saveDraft,
  discardDraft,
  reject,
  listAudit,
} from './store/review'
export type { StageWriteArgs, ApproveOptions } from './store/review'
export {
  actOnDocument,
  availableDocumentActions,
  documentStateLabel,
  documentStateStrategy,
  documentWriteState,
  listStrandedChangeSets,
  readChangeSet,
} from './store/document-state'
export type {
  IncomingChange,
  RefusalRule,
  StrandedChangeSet,
  StrategyOutcome,
} from './store/document-state'
export {
  addComment,
  listComments,
  resolveComment,
  deleteComment,
  openCommentCounts,
  assignDocument,
} from './store/collaboration'
// `CommentRecord` is re-exported from the package entries (`./server`, `./storage`)
// via `./storage/types`, so re-exporting it here too would be a dead path.
export type { AddCommentArgs, AssignArgs } from './store/collaboration'
export {
  commitDocument,
  deleteDocument,
  restoreDocument,
  commitDeletion,
  unpublishDocument,
} from './store/write'
export type { CommitOptions, DeleteOptions } from './store/write'
export { listRevisionsAs, restoreRevision } from './store/revisions'
export { runScheduledPublishing, scheduleDocument } from './store/scheduling'
export type { ScheduledPublishResult } from './store/scheduling'
