/**
 * `@tanstack/cms-core/storage` — the storage adapter contract plus shared
 * query/parsing utilities. The supported engine is Postgres: a server via
 * `@tanstack/cms-store-postgres`, or embedded (dev default) via the same
 * package's PGlite variant.
 *
 * Isomorphic-safe: these are type/utility exports; the engine itself loads
 * server-side only.
 */
export { evaluateStorageQuery } from './storage/evaluate'
export { parseFrontmatter, parseMarkdownFile } from './storage/frontmatter'
export type { MarkdownDoc } from './storage/frontmatter'
export { resolveDataDir } from './storage/data-dir'
export type {
  MaybeGetter,
  MaybeLazy,
  ApiKeyRecord,
  AuthUserRecord,
  UserRoleMappingRecord,
  AuditDecision,
  AuditRecord,
  CommentOps,
  CommentRecord,
  DeadLetterRecord,
  DocumentIndex,
  DocumentLocator,
  DocumentRecord,
  EventRecord,
  EventStatus,
  IndexedDocumentRecord,
  MediaKind,
  MediaListFilter,
  MediaRecord,
  OutboxOps,
  Page,
  PendingRecord,
  PendingSource,
  ReleaseManifestEntry,
  ReleaseOps,
  ReleaseRecord,
  RevisionRecord,
  ScheduleRecord,
  StorageAdapter,
  StorageFilter,
  StorageGroup,
  StorageOps,
  StorageQuery,
  StorageQueryResult,
  WhereEq,
  WriteType,
} from './storage/types'
export {
  WHERE_OPERATORS,
  assertWhereClause,
  fieldPath,
  isWherePredicate,
  matchesClause,
  matchesWhere,
  recordValue,
} from './storage/where'
export type {
  WhereClause,
  WhereOperator,
  WherePredicate,
  WhereScalar,
} from './storage/where'
