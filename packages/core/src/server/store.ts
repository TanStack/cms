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
export { getStorage, resolveStorageAdapter } from './storage'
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
export * from './store/connection'
export * from './store/read'
export * from './store/query'
export * from './store/review'
export * from './store/collaboration'
export * from './store/write'
export * from './store/revisions'
export * from './store/scheduling'
