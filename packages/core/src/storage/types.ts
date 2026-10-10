/**
 * The storage contract between the CMS engine and a persistence backend.
 *
 * The engine (`@tanstack/cms-core/server`) owns all domain logic — schema
 * validation, the review gate, hooks, scheduling, access control. A
 * `StorageAdapter` only persists and retrieves records, so a new backend
 * implements plain CRUD + one query shape and inherits every CMS feature.
 *
 * SQLite-family backends (node:sqlite, libsql/Turso) share one implementation
 * via `createSqlStorage(driver)`; other backends implement this interface
 * directly and must pass the shared conformance suite
 * (`@tanstack/cms-core/storage/conformance`).
 *
 * Client-safe (types only).
 */
import type { Doc } from '../schema'
import type { WhereClause } from './where'

export type {
  WhereClause,
  WhereOperator,
  WherePredicate,
  WhereScalar,
} from './where'

export type WriteType = 'create' | 'update' | 'delete'

/**
 * Where a staged change came from:
 * - `agent`  — an AI agent (content agent, MCP, WebMCP) proposed it.
 * - `draft`  — a human saved a draft of an already-published document.
 * - `review` — a human without publish rights submitted it for review.
 */
export type PendingSource = 'agent' | 'draft' | 'review'

export interface DocumentRecord {
  collection: string
  id: string
  doc: Doc
  updatedAt: string
}

/**
 * Columns the engine denormalizes out of each document so backends can
 * filter/sort/search without parsing JSON. Computed by the engine on every
 * write; adapters store them verbatim.
 */
export interface DocumentIndex {
  published: boolean
  locale: string
  slug: string | null
  title: string
  publishAt: string | null
  unpublishAt: string | null
}

export interface IndexedDocumentRecord extends DocumentRecord, DocumentIndex {}

export interface PendingRecord {
  id: string
  version?: number
  collection: string
  docId: string
  type: WriteType
  before: Doc | null
  after: Doc
  actor: string
  instruction?: string
  createdAt: string
  source: PendingSource
  /** `_revision` of the committed document when the change was staged. */
  baseRevision?: number
}

export interface AuditRecord {
  id: string
  collection: string
  docId: string
  type: WriteType
  actor: string
  decision: 'approved' | 'rejected'
  at: string
}

export interface RevisionRecord {
  id: string
  collection: string
  docId: string
  revision: number
  doc: Doc
  actor: string
  summary?: string
  createdAt: string
}

export interface MediaRecord {
  id: string
  /** Backend object key (e.g. `<id>.png`). */
  key: string
  filename: string
  ext: string
  mime: string
  sizeBytes: number
  width?: number
  height?: number
  alt?: string
  createdAt: string
}

export interface ApiKeyRecord {
  id: string
  name: string
  /** First characters of the key, safe to display (`tscms_ab12…`). */
  prefix: string
  /** SHA-256 hex digest of the full key. The key itself is never stored. */
  hash: string
  role: string
  /** Optional collection allow-list; empty/undefined = all collections. */
  collections?: Array<string>
  createdAt: string
  lastUsedAt?: string
  revokedAt?: string
}

/** A scalar equality filter. Array-valued fields match when they contain `value`. */
export interface WhereEq {
  field: string
  value: string | number | boolean
  /**
   * The field never holds an array, so the adapter can use a plain equality
   * (and any `index: true` index) instead of also searching array members.
   */
  scalar?: boolean
}

export interface StorageQuery {
  /** Collections to search (at least one). */
  collections: Array<string>
  publishedOnly?: boolean
  locale?: string
  /** Substring search over title + document body. */
  search?: string
  /** Filters, AND-ed (see `WhereClause`). A `WhereEq` is an `eq` predicate. */
  where?: ReadonlyArray<WhereClause>
  /** `id`, `title`, `updatedAt`, `publishAt`, or a document field path (`seo.title`). */
  sort?: { field: string; dir?: 'asc' | 'desc' }
  limit?: number
  offset?: number
}

export interface StorageQueryResult {
  items: Array<IndexedDocumentRecord>
  total: number
}

export type StorageFilter = Omit<
  StorageQuery,
  'collections' | 'sort' | 'limit' | 'offset'
>

export interface StorageGroup {
  value: unknown
  count: number
}

export interface Page {
  limit?: number
  offset?: number
}

/** Every read/write available both on the adapter and inside a transaction. */
export interface StorageOps {
  // documents
  getDocument: (
    collection: string,
    id: string,
  ) => Promise<IndexedDocumentRecord | null>
  getDocuments: (
    collection: string,
    ids: Array<string>,
  ) => Promise<Array<IndexedDocumentRecord>>
  findDocumentsBySlug: (
    collection: string,
    slug: string,
  ) => Promise<Array<IndexedDocumentRecord>>
  queryDocuments: (query: StorageQuery) => Promise<StorageQueryResult>
  /** Optional native aggregation capabilities, for faceted search. */
  count?: (collection: string, filter?: StorageFilter) => Promise<number>
  groupBy?: (
    collection: string,
    field: string,
    filter?: StorageFilter,
  ) => Promise<Array<StorageGroup>>
  findDueScheduled: (nowIso: string) => Promise<Array<IndexedDocumentRecord>>
  /** Published documents whose `unpublishAt` has passed. */
  findDueUnpublish: (nowIso: string) => Promise<Array<IndexedDocumentRecord>>
  putDocument: (record: DocumentRecord, index: DocumentIndex) => Promise<void>
  deleteDocument: (collection: string, id: string) => Promise<void>

  // pending (review queue)
  getPending: (id: string) => Promise<PendingRecord | null>
  getPendingFor: (
    collection: string,
    docId: string,
  ) => Promise<PendingRecord | null>
  listPending: (page?: Page) => Promise<Array<PendingRecord>>
  /** Pending creates for documents that don't exist yet. */
  listPendingCreates: (
    collection: string,
    locale?: string,
  ) => Promise<Array<PendingRecord>>
  putPending: (record: PendingRecord) => Promise<void>
  deletePending: (id: string) => Promise<void>
  deletePendingFor: (collection: string, docId: string) => Promise<void>

  // revisions
  listRevisions: (
    collection: string,
    docId: string,
  ) => Promise<Array<RevisionRecord>>
  maxRevision: (collection: string, docId: string) => Promise<number>
  insertRevision: (record: RevisionRecord) => Promise<void>

  // audit
  listAudit: (page?: Page) => Promise<Array<AuditRecord>>
  insertAudit: (record: AuditRecord) => Promise<void>

  // media metadata
  getMedia: (id: string) => Promise<MediaRecord | null>
  listMedia: (
    page?: Page,
  ) => Promise<{ items: Array<MediaRecord>; total: number }>
  putMedia: (record: MediaRecord) => Promise<void>
  deleteMedia: (id: string) => Promise<void>
  /** Documents whose stored JSON contains `needle` (media usage, link checks). */
  findDocumentsContaining: (
    needle: string,
    limit?: number,
  ) => Promise<Array<{ collection: string; id: string }>>

  // agent / integration API keys
  getApiKeyByHash: (hash: string) => Promise<ApiKeyRecord | null>
  listApiKeys: () => Promise<Array<ApiKeyRecord>>
  putApiKey: (record: ApiKeyRecord) => Promise<void>

  // key/value metadata (seeding flags etc.)
  getMeta: (key: string) => Promise<string | null>
  setMeta: (key: string, value: string) => Promise<void>
}

export interface StorageAdapter extends StorageOps {
  /** Human-readable backend name, e.g. `sqlite`, `libsql`, or `markdown`. */
  readonly name: string
  readonly transactionMode?: 'atomic' | 'batch' | 'composite'
  /** If true, this storage adapter only supports read operations (e.g. `markdownStorage`). */
  readonly readOnly?: boolean
  /** Create/upgrade the schema. Idempotent; called once before first use. */
  init: () => Promise<void>
  /**
   * Run `fn` atomically when `transactionMode` is `atomic` (the default).
   * Experimental `batch` adapters commit queued statements in batches;
   * reads can flush writes and a later failure cannot undo earlier batches.
   * Composite adapters coordinate callbacks but cannot commit independent
   * databases atomically; a commit failure can leave another database committed.
   * Each transaction must have an isolated executor. Concurrent read/modify/write
   * operations on the same record must serialize; independent records may run
   * concurrently on backends with multiple connections.
   */
  transaction: <T>(fn: (tx: StorageOps) => Promise<T>) => Promise<T>
  close: () => Promise<void>
  /**
   * Create indexes for top-level document fields (from `index: true` and
   * `unique: true`). Idempotent; optional for adapters that index differently.
   */
  ensureIndexes?: (fields: ReadonlyArray<string>) => Promise<void>
  /**
   * Enforce `unique: true` fields in the database, per collection, ignoring
   * empty values. Optional: the engine always checks uniqueness inside the
   * write transaction; this closes the gap for concurrent writers in other
   * processes. A violation must reject the write with a `VALIDATION_FAILED`
   * `CmsError`. Idempotent.
   */
  ensureUniqueIndexes?: (
    fields: ReadonlyArray<{ collection: string; field: string }>,
  ) => Promise<void>
  /** Applied and latest schema version. Optional (`tanstack-cms migrate --status`). */
  schemaStatus?: () => Promise<{ current: number; latest: number }>
  /** Apply pending schema migrations; returns the versions applied. Optional. */
  migrate?: () => Promise<Array<number>>
  /**
   * Write a consistent snapshot of the whole database to a new file at
   * `path`. Optional; backends without it are backed up as a JSON export.
   */
  backup?: (path: string) => Promise<void>
}
