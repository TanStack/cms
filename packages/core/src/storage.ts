/**
 * `@tanstack/cms-core/storage` — the storage adapter contract plus the
 * built-in SQLite implementation.
 *
 * Isomorphic-safe: adapters can be constructed in `cms.config.ts`; Node
 * built-ins load lazily on first use (server-side only).
 */
export {
  createSqliteStorage,
  createNodeSqliteDriver,
  sqliteStorage,
  nodeSqliteDriver,
} from './storage/node-sqlite'
export type { SqliteStorageOptions } from './storage/node-sqlite'
export {
  createD1Storage,
  createD1Driver,
  d1Storage,
  d1Driver,
} from './storage/d1'
export type {
  D1BindingSource,
  D1DatabaseLike,
  D1PreparedStatementLike,
  D1StorageOptions,
} from './storage/d1'
export {
  createMarkdownStorage,
  markdownStorage,
  parseFrontmatter,
  parseMarkdownFile,
  evaluateStorageQuery,
} from './storage/markdown'
export type { MarkdownDoc, MarkdownStorageOptions } from './storage/markdown'
export { createSqlStorage } from './storage/sql-storage'
export { createMutex } from './storage/sql-driver'
export type { SqlDriver, SqlExecutor, SqlValue } from './storage/sql-driver'
export {
  SQL_MIGRATIONS,
  LATEST_SCHEMA_VERSION,
  runSqlMigrations,
  currentSchemaVersion,
} from './storage/migrations'
export type { SqlMigration } from './storage/migrations'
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
