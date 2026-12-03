/**
 * The storage contract between the CMS engine and a persistence backend.
 *
 * The engine (`@tanstack/cms-core/server`) owns all domain logic — schema
 * validation, the review gate, hooks, scheduling, access control. A
 * `StorageAdapter` only persists and retrieves records, so a new backend
 * implements plain CRUD + one query shape and inherits every CMS feature.
 *
 * The supported engine is Postgres (`@tanstack/cms-store-postgres`, server or
 * embedded PGlite); other backends implement this interface directly and must
 * pass the shared conformance suite
 * (`@tanstack/cms-core/storage/conformance`).
 *
 * Client-safe (types only).
 */
import type { Doc, JsonValue } from '../schema'
import type { WhereClause } from './where'

export type {
  WhereClause,
  WhereOperator,
  WherePredicate,
  WhereScalar,
} from './where'

/**
 * A value or a thunk that produces it. Storage/media adapters accept lazy
 * options (`url`, `connectionString`, credentials) so secrets can be read at
 * connect time rather than captured at construction. See also `MaybeLazy` for
 * the common `() => T | undefined` env-lookup shape.
 */
export type MaybeGetter<T> = T | (() => T)

/**
 * A value or a thunk that may produce `undefined` — the shape the built-in SQL
 * adapters use for env-sourced options (`() => process.env.X`).
 */
export type MaybeLazy<T> = T | (() => T | undefined)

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
  /** ISO datetime the document was soft-deleted (in trash); `null` when live. */
  deletedAt: string | null
  /**
   * Released publishing (`defineCms({ publishing: releasedPublishing() })`): a
   * publish waiting for the next `goLive` names the revision it will make live
   * here; `null` when nothing is pending. `undefined` (pre-migration rows) reads
   * as `null`. Never set together with `pendingReleaseUnpublish`.
   */
  pendingReleaseRevision?: number | null
  /**
   * Released publishing: `true` when an unpublish is waiting for the next
   * `goLive`. `undefined`/absent reads as `false`. Never set together with
   * `pendingReleaseRevision`.
   */
  pendingReleaseUnpublish?: boolean
  /**
   * The document's locators, at most one per locale; none while it is in
   * the trash. Adapters with `findDocumentsByLocator` store them uniquely per
   * collection, locale and locator, replacing the document's previous ones;
   * when absent, the stored locators are left as they are.
   */
  locators?: ReadonlyArray<DocumentLocator>
}

/** A document's locator in one locale (see `LocatorStrategy`). */
export interface DocumentLocator {
  locale: string
  /** Normalized: no leading, trailing or doubled `/`; `''` is the collection root. */
  locator: string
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
  /**
   * The document state strategy's state for this change set, with the
   * `id@version` of the strategy that wrote it.
   */
  workflow?: { strategy: string; state: JsonValue }
  /**
   * When the scheduler publishes this change set: a scheduled update of a
   * live document, which stays up until then.
   */
  publishAt?: string
}

/**
 * A durable audit-trail entry. Historically every entry recorded a
 * review-queue decision on a document, so the doc-centric fields
 * (`collection`/`docId`/`type`/`decision`) are the original shape and remain
 * present on those entries. The record is now generalized to also capture
 * non-document admin actions (API-key create/revoke, settings changes, …):
 * such entries set `action` and `target` and omit the doc-centric fields.
 *
 * Document entries are written by the document state strategy executor for
 * every decision that stages, commits, discards, changes the change set's
 * state or is refused: `action` names the strategy action (`edit`, `approve`,
 * `reject`, `discard`, `publish`, `import`, …), `decision` its outcome, and
 * `from` / `to` / `effects` the transition. Older document entries carry only
 * `decision`. An entry without `collection`/`docId` is an admin action. Never
 * store secrets here — log identifiers/prefixes only (e.g. an API-key prefix,
 * never its hash).
 */
export type AuditDecision =
  | 'approved'
  | 'rejected'
  | 'discarded'
  | 'refused'
  | 'transitioned'
  | 'staged'

export interface AuditRecord {
  id: string
  actor: string
  at: string
  /**
   * The action: a document state strategy action on document entries
   * (`edit`, `approve`, …), a category on admin entries (`apikey.create`,
   * `apikey.revoke`, `settings.update`). Absent on older document entries.
   */
  action?: string
  /**
   * A human-safe identifier for what the action targeted (an API-key id or
   * prefix, a user id, a setting key). Never a secret.
   */
  target?: string
  // Document-centric fields — present on document entries.
  collection?: string
  docId?: string
  type?: WriteType
  /**
   * `approved`: the change was committed (or the live document published,
   * unpublished or rescheduled). `rejected`: a reviewer rejected it.
   * `discarded`: the change set was dropped. `refused`: core or the strategy
   * refused the action, and nothing changed. `transitioned`: the change set
   * stayed open in a new state (or with a new publish time), including a
   * stage that stores strategy state. `staged`: the change was staged into
   * the change set without strategy state.
   */
  decision?: AuditDecision
  /** The change set the decision acted on. */
  changeSet?: string
  /** The change set's strategy state before the decision (`null`: none). */
  from?: JsonValue
  /**
   * The change set's strategy state after it: the state a closing decision
   * returned (`published`), else `null` once closed or when there is none.
   */
  to?: JsonValue
  /** The effects the decision ran, in order (none when refused). */
  effects?: Array<JsonValue>
  /** Why: a refusal's reason, or `stale` for an invalidated proposal. */
  reason?: string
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

/**
 * One document's change within a Release (released publishing). Captures both
 * the change applied and the live state before it, so a release is a complete,
 * reversible record.
 */
export interface ReleaseManifestEntry {
  collection: string
  id: string
  action: 'publish' | 'unpublish'
  /** The revision made live (publish), or `null` (unpublish). */
  revision: number | null
  /** The live revision before this release, `null` if the document had none. */
  previousRevision: number | null
  /** Whether the document was published before this release. */
  previousPublished: boolean
}

/**
 * An immutable Release: the atomic bundle `goLive` applied, kept for audit and
 * rollback. `manifest` is sorted by `(collection, id)`; `checksum` is the
 * sha256 hex of `JSON.stringify(manifest)` after sorting.
 */
export interface ReleaseRecord {
  id: string
  status: 'live' | 'replaced' | 'rolled-back' | 'failed'
  manifest: Array<ReleaseManifestEntry>
  checksum: string
  createdBy: string
  createdAt: string
  liveAt: string | null
}

/** Broad media class, used for library filtering. */
export type MediaKind = 'image' | 'video' | 'audio' | 'doc'

export interface MediaRecord {
  id: string
  /** Backend object key (e.g. `<id>.png`). */
  key: string
  filename: string
  ext: string
  mime: string
  sizeBytes: number
  /** Broad class for filtering. Older rows without it are treated as `image`. */
  kind?: MediaKind
  width?: number
  height?: number
  /**
   * Normalized focal point (0..1 in each axis) for art-directed crops: when a
   * transform changes the aspect ratio, the crop is centered here instead of
   * the image center. Images only; absent means center (0.5, 0.5).
   */
  focalPoint?: { x: number; y: number }
  /** Alternative text (images). */
  alt?: string
  /** Visible caption shown alongside the asset. */
  caption?: string
  /** Attribution / source credit. */
  credit?: string
  /** Longer free-form description. */
  description?: string
  /** Free-form tags, for organizing and searching the library. */
  tags?: Array<string>
  createdAt: string
}

/** Filters for `listMedia`: free-text search and a media-kind narrow. */
export interface MediaListFilter extends Page {
  /** Case-insensitive substring over filename, alt, and tags. */
  search?: string
  kind?: MediaKind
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

/**
 * A stored mapping from an external identity (a provider's stable user id
 * and/or email) to a CMS role, optionally scoped to collections. Resolved
 * after `auth.getUser` when `auth.roleMapping` is enabled, so identity stays
 * bring-your-own while the CMS owns role assignment. Mirrors `ApiKeyRecord`'s
 * role + collection scoping.
 */
export interface UserRoleMappingRecord {
  id: string
  /** Provider's stable user id (`CmsUser.id`). Matched first. */
  userId?: string
  /** Lower-cased email. Matched when `userId` has no mapping. */
  email?: string
  role: string
  /** Optional collection allow-list; empty/undefined = all collections. */
  collections?: Array<string>
  createdAt: string
  updatedAt: string
}

/**
 * A user owned by the optional DB-driven auth provider (`createDbAuth`). The
 * password is stored only as a salted scrypt hash (`passwordHash`), never in
 * plaintext. Users with no `passwordHash` are invited but not yet activated.
 */
export interface AuthUserRecord {
  id: string
  /** Lower-cased, unique. */
  email: string
  name?: string
  /** scrypt hash, encoded `scrypt$N$r$p$<saltHex>$<keyHex>`. Absent until a password is set. */
  passwordHash?: string
  role: string
  /** When set, the account is disabled and cannot sign in. */
  disabledAt?: string
  /** Single-use invite/reset token hash (sha-256 hex) and its expiry. */
  inviteTokenHash?: string
  inviteExpiresAt?: string
  createdAt: string
  updatedAt: string
}

/** Lifecycle of an outbox event row. */
export type EventStatus = 'pending' | 'claimed' | 'done' | 'failed' | 'dead'

/**
 * A durable async-event row (the transactional outbox). Inserted in the same
 * transaction as the content change that fired it, then claimed and delivered
 * by the dispatcher. `data` holds the event-specific payload plus optional
 * `previous` / `changedFields` (the envelope's non-column fields).
 */
export interface EventRecord {
  id: string
  type: string
  collection: string | null
  docId: string | null
  actor: string
  occurredAt: string
  data: JsonValue
  status: EventStatus
  attempts: number
  nextAttemptAt: string | null
  causationId: string | null
  causationDepth: number
}

/** A dead-lettered event: delivery gave up after the maximum attempts. */
export interface DeadLetterRecord {
  id: string
  type: string
  collection: string | null
  docId: string | null
  actor: string
  occurredAt: string
  data: JsonValue
  attempts: number
  causationId: string | null
  error: string
  failedAt: string
}

/**
 * An editorial comment / annotation attached to a document (and optionally to
 * a specific field path). Threaded via `parentId`; `resolved` tracks the
 * review state. Collaboration metadata, persisted alongside audit/revisions —
 * not a content document.
 */
export interface CommentRecord {
  id: string
  collection: string
  docId: string
  /** Dotted field path the comment annotates (e.g. `seo.title`), or null for the whole document. */
  fieldPath: string | null
  /** The comment this one replies to (a root comment has `null`). */
  parentId: string | null
  /** User id / name of the author. */
  author: string
  body: string
  createdAt: string
  resolved: boolean
  resolvedBy: string | null
  resolvedAt: string | null
}

/**
 * The editorial-comment surface, optional so read-only and bespoke adapters
 * need not implement it (the engine reports `comments are not supported by this
 * storage backend` when it is absent). The Postgres engine implements it.
 */
export interface CommentOps {
  insertComment?: (record: CommentRecord) => Promise<void>
  getComment?: (id: string) => Promise<CommentRecord | null>
  /** Comments on one document, oldest first (thread order). */
  listComments?: (
    collection: string,
    docId: string,
  ) => Promise<Array<CommentRecord>>
  /** Mark a comment resolved/unresolved. */
  setCommentResolved?: (
    id: string,
    resolved: boolean,
    resolvedBy: string | null,
    resolvedAt: string | null,
  ) => Promise<void>
  /** Delete a comment and any direct replies to it. */
  deleteComment?: (id: string) => Promise<void>
  /** Delete every comment on a document (called when the document is deleted). */
  deleteCommentsFor?: (collection: string, docId: string) => Promise<void>
  /** Open comment counts grouped by document, for list badges. */
  countOpenComments?: (
    collection: string,
    docIds: ReadonlyArray<string>,
  ) => Promise<Record<string, number>>
}

/** A persisted cron schedule for a `cron` event handler. */
export interface ScheduleRecord {
  id: string
  handlerId: string
  cron: string
  nextRunAt: string
  payload: JsonValue | null
}

/**
 * The transactional-outbox surface, optional so read-only and bespoke
 * adapters need not implement it (the engine falls back to in-process-only
 * delivery when it is absent). The Postgres engine implements it.
 */
export interface OutboxOps {
  /** Insert a pending event row (called inside the content-change transaction). */
  insertEvent?: (record: EventRecord) => Promise<void>
  /**
   * Atomically claim up to `limit` due pending events (`SELECT … FOR UPDATE
   * SKIP LOCKED` on Postgres, a serialized select+update on SQLite), marking
   * them `claimed` so a concurrent dispatcher cannot take the same rows.
   */
  claimEvents?: (nowIso: string, limit: number) => Promise<Array<EventRecord>>
  /** Mark a delivered event `done`. */
  markEventDone?: (id: string) => Promise<void>
  /** Record a failed attempt and reschedule it for `nextAttemptAt`. */
  markEventFailed?: (
    id: string,
    attempts: number,
    nextAttemptAt: string,
    error: string,
    /** Persist handler delivery progress alongside the immutable event payload. */
    data?: JsonValue,
  ) => Promise<void>
  /** Move an event to the dead-letter table and remove it from the outbox. */
  deadLetterEvent?: (record: EventRecord, error: string) => Promise<void>
  /** Re-queue events stuck in `claimed` (e.g. a dispatcher crashed mid-batch). */
  reclaimStaleEvents?: (olderThanIso: string) => Promise<number>
  listDeadLetters?: (page?: Page) => Promise<Array<DeadLetterRecord>>

  // cron schedules (survive restarts)
  upsertSchedule?: (record: ScheduleRecord) => Promise<void>
  deleteSchedulesExcept?: (ids: ReadonlyArray<string>) => Promise<void>
  dueSchedules?: (nowIso: string) => Promise<Array<ScheduleRecord>>
  setScheduleNextRun?: (id: string, nextRunAt: string) => Promise<void>
  listSchedules?: () => Promise<Array<ScheduleRecord>>
}

/**
 * Media-metadata persistence. Grouped for clarity but REQUIRED (composed into
 * `StorageOps` like `OutboxOps`/`CommentOps`): the media pipeline depends on
 * it unconditionally, so every adapter must provide it.
 */
export interface MediaMetadataOps {
  getMedia: (id: string) => Promise<MediaRecord | null>
  listMedia: (
    filter?: MediaListFilter,
  ) => Promise<{ items: Array<MediaRecord>; total: number }>
  putMedia: (record: MediaRecord) => Promise<void>
  deleteMedia: (id: string) => Promise<void>
}

/**
 * Agent / integration API-key persistence. OPTIONAL capability (like
 * `OutboxOps`): only meaningful when API keys are issued. The engine
 * feature-detects it via `requireStorageCapability(storage, 'apiKeys')` and
 * throws a clear `STORAGE_CAPABILITY_MISSING`-ish error (`NOT_CONFIGURED`) when
 * a configured feature needs a capability the adapter does not provide.
 * Built-in SQL adapters provide it, so configured setups are unaffected.
 */
export interface ApiKeyOps {
  getApiKeyByHash?: (hash: string) => Promise<ApiKeyRecord | null>
  listApiKeys?: () => Promise<Array<ApiKeyRecord>>
  putApiKey?: (record: ApiKeyRecord) => Promise<void>
}

/**
 * Provider-agnostic user→role mapping persistence. OPTIONAL capability (like
 * `OutboxOps`): only meaningful when `auth.roleMapping` is enabled. Feature-
 * detected via `requireStorageCapability(storage, 'userRoles')`.
 */
export interface UserRoleOps {
  /** All stored mappings; order is backend-defined (newest first where cheap). */
  listUserRoleMappings?: () => Promise<Array<UserRoleMappingRecord>>
  /** The mapping whose `userId` matches, or `null`. */
  getUserRoleMappingByUserId?: (
    userId: string,
  ) => Promise<UserRoleMappingRecord | null>
  /** The mapping whose `email` matches (pass a lower-cased email), or `null`. */
  getUserRoleMappingByEmail?: (
    email: string,
  ) => Promise<UserRoleMappingRecord | null>
  putUserRoleMapping?: (record: UserRoleMappingRecord) => Promise<void>
  deleteUserRoleMapping?: (id: string) => Promise<void>
}

/**
 * DB-driven auth-provider users (optional `createDbAuth`). OPTIONAL capability
 * (like `OutboxOps`): only meaningful when `createDbAuth` is configured.
 * Feature-detected via `requireStorageCapability(storage, 'authUsers')`.
 */
export interface AuthUserOps {
  getAuthUserById?: (id: string) => Promise<AuthUserRecord | null>
  getAuthUserByEmail?: (email: string) => Promise<AuthUserRecord | null>
  /** Look a user up by invite/reset token hash (sha-256 hex). */
  getAuthUserByInviteTokenHash?: (
    hash: string,
  ) => Promise<AuthUserRecord | null>
  listAuthUsers?: () => Promise<Array<AuthUserRecord>>
  putAuthUser?: (record: AuthUserRecord) => Promise<void>
}

/**
 * Released publishing (`defineCms({ publishing: releasedPublishing() })`): the
 * pending-release flags on documents and the immutable Release records. Never
 * touched in live mode. Required (the single engine adapter implements them);
 * see §4 of the publishing spec.
 */
export interface ReleaseOps {
  /**
   * Set or clear the pending-release state of one document. `{ revision }`
   * marks a pending publish, `{ unpublish: true }` a pending unpublish, `null`
   * clears both. The two flags are mutually exclusive.
   */
  setPendingRelease: (
    collection: string,
    id: string,
    pending: { revision: number } | { unpublish: true } | null,
  ) => Promise<void>
  /** Every document across all collections with a pending-release change. */
  listPendingReleaseChanges: () => Promise<
    Array<{
      collection: string
      id: string
      pendingReleaseRevision: number | null
      pendingReleaseUnpublish: boolean
    }>
  >
  createRelease: (record: ReleaseRecord) => Promise<void>
  /** Releases, newest first. */
  listReleases: (limit: number) => Promise<Array<ReleaseRecord>>
  getRelease: (id: string) => Promise<ReleaseRecord | null>
  /**
   * The currently-`live` release (at most one), or `null`. Not in the §4.3
   * list: `goLive` needs it to mark the prior live release `replaced`.
   */
  getLiveRelease: () => Promise<ReleaseRecord | null>
  updateReleaseStatus: (
    id: string,
    status: ReleaseRecord['status'],
  ) => Promise<void>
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
  /**
   * Soft-deleted (trashed) documents are excluded by default. Set
   * `includeDeleted` to return them alongside live ones, or `trashedOnly` to
   * return only trashed documents (the trash listing). `trashedOnly` implies
   * `includeDeleted`.
   */
  includeDeleted?: boolean
  trashedOnly?: boolean
  locale?: string
  /** Substring search over title + document body. */
  search?: string
  /** Case-insensitive terms, AND across terms, OR across declared text fields. */
  textQuery?: { fields: ReadonlyArray<string>; terms: ReadonlyArray<string> }
  /** Filters, AND-ed (see `WhereClause`). A `WhereEq` is an `eq` predicate. */
  where?: ReadonlyArray<WhereClause>
  /** `id`, `title`, `updatedAt`, `publishAt`, or a document field path (`seo.title`). */
  sort?: { field: string; dir?: 'asc' | 'desc' }
  /** Descending count of matching (text field, term) pairs; stable backend tie order. */
  relevance?: { fields: ReadonlyArray<string>; terms: ReadonlyArray<string> }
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

/**
 * Every read/write available both on the adapter and inside a transaction.
 *
 * `MediaMetadataOps` is REQUIRED (the media pipeline depends on it). The
 * db-auth-specific groups — `AuthUserOps`, `ApiKeyOps`, `UserRoleOps` — are
 * OPTIONAL capabilities (their methods are optional); the engine feature-
 * detects them via `requireStorageCapability` at the entry of the matching
 * server code path and throws a clear error when a configured feature needs a
 * capability the adapter does not provide.
 */
export interface StorageOps
  extends
    OutboxOps,
    CommentOps,
    MediaMetadataOps,
    ApiKeyOps,
    UserRoleOps,
    AuthUserOps,
    ReleaseOps {
  /**
   * Claim a collection-wide invariant until the transaction ends (singletons).
   * Multi-writer adapters implement this; serialized-writer adapters already
   * exclude competing transactions and may omit it. No effect outside a transaction.
   */
  lockCollection?: (collection: string) => Promise<void>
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
  /**
   * The documents holding `locator` in `collection`: in `locale` only when
   * given, otherwise in any locale. Optional; without it the engine falls
   * back to slug and id lookups, which only see the default locale of a
   * localized slug. A second document taking a held (collection, locale,
   * locator) must fail the write with `VALIDATION_FAILED`.
   */
  findDocumentsByLocator?: (
    collection: string,
    locator: string,
    locale?: string,
  ) => Promise<Array<{ id: string; locale: string }>>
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
  /**
   * Change sets whose `publishAt` has passed, oldest first. Optional: the
   * scheduler falls back to scanning `listPending`.
   */
  findDuePendingPublish?: (nowIso: string) => Promise<Array<PendingRecord>>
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

  // media metadata (MediaMetadataOps, required) is composed in above.
  /** Documents whose stored JSON contains `needle` (media usage, link checks). */
  findDocumentsContaining: (
    needle: string,
    limit?: number,
  ) => Promise<Array<{ collection: string; id: string }>>

  // API keys (ApiKeyOps), user->role mappings (UserRoleOps), and DB-auth users
  // (AuthUserOps) are OPTIONAL capabilities composed in above.

  // key/value metadata (seeding flags etc.)
  getMeta: (key: string) => Promise<string | null>
  setMeta: (key: string, value: string) => Promise<void>
}

export interface StorageAdapter extends StorageOps {
  /**
   * The storage-contract version this adapter implements. A distinct
   * discriminant from any schema-migration `version`/`schemaStatus` member:
   * it versions the adapter contract itself so the engine can detect and
   * reject adapters built against an incompatible contract. Always `1` today.
   */
  readonly version: 1
  /** Human-readable backend name, e.g. `sqlite`, `libsql`, or `markdown`. */
  readonly name: string
  readonly transactionMode?: 'atomic' | 'batch' | 'composite'
  /** If true, this storage adapter only supports read operations. */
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

/** What a {@link StorageFactory} receives when the engine resolves it. */
export interface StorageFactoryContext {
  /**
   * The resolved data directory the embedded engine should persist in:
   * `<defineCms({ dataDir })>/pglite`, else `<$CMS_DATA_DIR>/pglite`, else
   * `<cwd>/.data/pglite`. A factory is free to ignore it (e.g. a server pool).
   */
  dataDir: string
}

/**
 * A lazy `StorageAdapter`: `defineCms({ storage })` accepts this so the engine
 * injects the resolved {@link StorageFactoryContext} (notably `dataDir`) at
 * registration. `createPgliteStorage` has this exact shape, so the common dev
 * config is `defineCms({ storage: createPgliteStorage })`. Resolved once.
 */
export type StorageFactory = (ctx: StorageFactoryContext) => StorageAdapter
