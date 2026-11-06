/**
 * `createSqlStorage(driver)` — a complete `StorageAdapter` for any
 * SQLite-dialect `SqlDriver` (node:sqlite, libsql/Turso).
 *
 * Filtering, search (FTS5 trigram), sorting, and pagination all run in SQL
 * against the denormalized document columns, so read cost scales with the
 * page size rather than the table size.
 */
import { CmsError } from '../errors'
import {
  LATEST_SCHEMA_VERSION,
  currentSchemaVersion,
  runSqlMigrations,
  ensureSqlSearchIndex,
} from './migrations'
import type { Doc, JsonValue } from '../schema'
import type { SqlDriver, SqlExecutor, SqlValue } from './sql-driver'
import type {
  ApiKeyRecord,
  AuthUserRecord,
  AuditDecision,
  AuditRecord,
  CommentRecord,
  DeadLetterRecord,
  DocumentIndex,
  DocumentRecord,
  EventRecord,
  EventStatus,
  IndexedDocumentRecord,
  MediaKind,
  MediaRecord,
  Page,
  PendingRecord,
  PendingSource,
  RevisionRecord,
  ScheduleRecord,
  UserRoleMappingRecord,
  StorageAdapter,
  StorageOps,
  StorageQuery,
  WhereClause,
  WhereScalar,
  WriteType,
} from './types'
import { RECORD_COLUMNS, assertWhereClause, fieldPath } from './where'

/** Identifiers that may be embedded in generated SQL (JSON paths). */
const SAFE_FIELD = /^[A-Za-z_][A-Za-z0-9_]*$/

const DOC_COLUMNS = `d.collection AS collection, d.id AS id, d.doc AS doc,
  d.updated_at AS updated_at, d.published AS published, d.locale AS locale,
  d.slug AS slug, d.title AS title, d.publish_at AS publish_at,
  d.unpublish_at AS unpublish_at, d.deleted_at AS deleted_at`

interface DocRow {
  collection: string
  id: string
  doc: string
  updated_at: string
  published: number
  locale: string | null
  slug: string | null
  title: string | null
  publish_at: string | null
  unpublish_at: string | null
  deleted_at: string | null
}

interface PendingRow {
  id: string
  collection: string
  doc_id: string
  type: WriteType
  before_doc: string | null
  after_doc: string
  actor: string
  instruction: string | null
  created_at: string
  source: PendingSource | null
  base_revision: number | null
  proposal_version: number
  workflow_strategy: string | null
  workflow_state: string | null
  publish_at: string | null
}

interface AuditRow {
  id: string
  collection: string | null
  doc_id: string | null
  type: WriteType | null
  actor: string
  decision: AuditDecision | null
  action: string | null
  target: string | null
  at: string
  change_set: string | null
  from_state: string | null
  to_state: string | null
  effects: string | null
  reason: string | null
}

const jsonOrNull = (value: JsonValue | undefined): string | null =>
  value === undefined ? null : JSON.stringify(value)

interface MediaRow {
  id: string
  key: string
  filename: string
  ext: string
  mime: string
  size_bytes: number
  kind: string | null
  width: number | null
  height: number | null
  alt: string | null
  caption: string | null
  credit: string | null
  description: string | null
  tags: string | null
  created_at: string
}

interface ApiKeyRow {
  id: string
  name: string
  prefix: string
  hash: string
  role: string
  collections: string | null
  created_at: string
  last_used_at: string | null
  revoked_at: string | null
}

function parseDoc(raw: string): Doc {
  return JSON.parse(raw) as Doc
}

function toDocRecord(r: DocRow): IndexedDocumentRecord {
  return {
    collection: r.collection,
    id: r.id,
    doc: parseDoc(r.doc),
    updatedAt: r.updated_at,
    published: Number(r.published) === 1,
    locale: r.locale ?? 'en',
    slug: r.slug,
    title: r.title ?? r.id,
    publishAt: r.publish_at,
    unpublishAt: r.unpublish_at,
    deletedAt: r.deleted_at,
  }
}

function toPending(r: PendingRow): PendingRecord {
  return {
    id: r.id,
    ...(r.proposal_version > 0 ? { version: Number(r.proposal_version) } : {}),
    collection: r.collection,
    docId: r.doc_id,
    type: r.type,
    before: r.before_doc ? parseDoc(r.before_doc) : null,
    after: parseDoc(r.after_doc),
    actor: r.actor,
    ...(r.instruction ? { instruction: r.instruction } : {}),
    createdAt: r.created_at,
    source: r.source ?? 'agent',
    ...(typeof r.base_revision === 'number'
      ? { baseRevision: Number(r.base_revision) }
      : {}),
    ...(r.workflow_strategy
      ? {
          workflow: {
            strategy: r.workflow_strategy,
            state: (r.workflow_state === null
              ? null
              : JSON.parse(r.workflow_state)) as JsonValue,
          },
        }
      : {}),
    ...(r.publish_at ? { publishAt: r.publish_at } : {}),
  }
}

function toAudit(r: AuditRow): AuditRecord {
  const record: AuditRecord = { id: r.id, actor: r.actor, at: r.at }
  if (r.action != null) record.action = r.action
  if (r.target != null) record.target = r.target
  if (r.collection != null) record.collection = r.collection
  if (r.doc_id != null) record.docId = r.doc_id
  if (r.type != null) record.type = r.type
  if (r.decision != null) record.decision = r.decision
  if (r.change_set != null) record.changeSet = r.change_set
  if (r.from_state != null) record.from = JSON.parse(r.from_state) as JsonValue
  if (r.to_state != null) record.to = JSON.parse(r.to_state) as JsonValue
  if (r.effects != null)
    record.effects = JSON.parse(r.effects) as Array<JsonValue>
  if (r.reason != null) record.reason = r.reason
  return record
}

function parseTags(raw: string | null): Array<string> | undefined {
  if (!raw) return undefined
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed) && parsed.length)
      return parsed.map((t) => String(t))
  } catch {
    // not JSON — ignore
  }
  return undefined
}

function toMedia(r: MediaRow): MediaRecord {
  const tags = parseTags(r.tags)
  return {
    id: r.id,
    key: r.key,
    filename: r.filename,
    ext: r.ext,
    mime: r.mime,
    sizeBytes: Number(r.size_bytes),
    ...(r.kind ? { kind: r.kind as MediaKind } : {}),
    ...(r.width != null ? { width: Number(r.width) } : {}),
    ...(r.height != null ? { height: Number(r.height) } : {}),
    ...(r.alt ? { alt: r.alt } : {}),
    ...(r.caption ? { caption: r.caption } : {}),
    ...(r.credit ? { credit: r.credit } : {}),
    ...(r.description ? { description: r.description } : {}),
    ...(tags ? { tags } : {}),
    createdAt: r.created_at,
  }
}

interface EventRow {
  id: string
  type: string
  collection: string | null
  doc_id: string | null
  actor: string
  occurred_at: string
  data: string
  status: EventStatus
  attempts: number
  next_attempt_at: string | null
  causation_id: string | null
  causation_depth: number
}

interface DeadLetterRow {
  id: string
  type: string
  collection: string | null
  doc_id: string | null
  actor: string
  occurred_at: string
  data: string
  attempts: number
  causation_id: string | null
  error: string
  failed_at: string
}

interface ScheduleRow {
  id: string
  handler_id: string
  cron: string
  next_run_at: string
  payload: string | null
}

function toEvent(r: EventRow): EventRecord {
  return {
    id: r.id,
    type: r.type,
    collection: r.collection,
    docId: r.doc_id,
    actor: r.actor,
    occurredAt: r.occurred_at,
    data: JSON.parse(r.data) as JsonValue,
    status: r.status,
    attempts: Number(r.attempts),
    nextAttemptAt: r.next_attempt_at,
    causationId: r.causation_id,
    causationDepth: Number(r.causation_depth),
  }
}

function toDeadLetter(r: DeadLetterRow): DeadLetterRecord {
  return {
    id: r.id,
    type: r.type,
    collection: r.collection,
    docId: r.doc_id,
    actor: r.actor,
    occurredAt: r.occurred_at,
    data: JSON.parse(r.data) as JsonValue,
    attempts: Number(r.attempts),
    causationId: r.causation_id,
    error: r.error,
    failedAt: r.failed_at,
  }
}

function toSchedule(r: ScheduleRow): ScheduleRecord {
  return {
    id: r.id,
    handlerId: r.handler_id,
    cron: r.cron,
    nextRunAt: r.next_run_at,
    payload: r.payload ? (JSON.parse(r.payload) as JsonValue) : null,
  }
}

interface CommentRow {
  id: string
  collection: string
  doc_id: string
  field_path: string | null
  parent_id: string | null
  author: string
  body: string
  created_at: string
  resolved: number
  resolved_by: string | null
  resolved_at: string | null
}

function toComment(r: CommentRow): CommentRecord {
  return {
    id: r.id,
    collection: r.collection,
    docId: r.doc_id,
    fieldPath: r.field_path,
    parentId: r.parent_id,
    author: r.author,
    body: r.body,
    createdAt: r.created_at,
    resolved: Number(r.resolved) === 1,
    resolvedBy: r.resolved_by,
    resolvedAt: r.resolved_at,
  }
}

function toApiKey(r: ApiKeyRow): ApiKeyRecord {
  return {
    id: r.id,
    name: r.name,
    prefix: r.prefix,
    hash: r.hash,
    role: r.role,
    ...(r.collections
      ? { collections: JSON.parse(r.collections) as Array<string> }
      : {}),
    createdAt: r.created_at,
    ...(r.last_used_at ? { lastUsedAt: r.last_used_at } : {}),
    ...(r.revoked_at ? { revokedAt: r.revoked_at } : {}),
  }
}

interface UserRoleRow {
  id: string
  user_id: string | null
  email: string | null
  role: string
  collections: string | null
  created_at: string
  updated_at: string
}

function toUserRole(r: UserRoleRow): UserRoleMappingRecord {
  return {
    id: r.id,
    ...(r.user_id ? { userId: r.user_id } : {}),
    ...(r.email ? { email: r.email } : {}),
    role: r.role,
    ...(r.collections
      ? { collections: JSON.parse(r.collections) as Array<string> }
      : {}),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }
}

interface AuthUserRow {
  id: string
  email: string
  name: string | null
  password_hash: string | null
  role: string
  disabled_at: string | null
  invite_token_hash: string | null
  invite_expires_at: string | null
  created_at: string
  updated_at: string
}

function toAuthUser(r: AuthUserRow): AuthUserRecord {
  return {
    id: r.id,
    email: r.email,
    ...(r.name ? { name: r.name } : {}),
    ...(r.password_hash ? { passwordHash: r.password_hash } : {}),
    role: r.role,
    ...(r.disabled_at ? { disabledAt: r.disabled_at } : {}),
    ...(r.invite_token_hash ? { inviteTokenHash: r.invite_token_hash } : {}),
    ...(r.invite_expires_at ? { inviteExpiresAt: r.invite_expires_at } : {}),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }
}

function bind(value: string | number | boolean): SqlValue {
  return typeof value === 'boolean' ? (value ? 1 : 0) : value
}

function pageClause(page: Page | undefined, params: Array<SqlValue>): string {
  if (typeof page?.limit !== 'number' || page.limit < 0) {
    if (page?.offset) {
      params.push(Math.max(0, page.offset))
      return ' LIMIT -1 OFFSET ?'
    }
    return ''
  }
  params.push(page.limit, Math.max(0, page.offset ?? 0))
  return ' LIMIT ? OFFSET ?'
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`)
}

/** `'$."a"."b"'` for a validated field path. */
function jsonPath(field: string): string {
  return `'$${fieldPath(field)
    .map((p) => `."${p}"`)
    .join('')}'`
}

const COLUMN_SQL: Record<string, string> = {
  id: 'd.id',
  published: 'd.published',
  locale: 'd.locale',
  slug: 'd.slug',
  title: 'd.title',
  updatedAt: 'd.updated_at',
  publishAt: 'd.publish_at',
  unpublishAt: 'd.unpublish_at',
  deletedAt: 'd.deleted_at',
}

const TYPE_GUARD: Record<'string' | 'number' | 'boolean', string> = {
  string: `= 'text'`,
  number: `IN ('integer', 'real')`,
  boolean: `IN ('true', 'false')`,
}

/** Compile one `WhereClause` to a SQL boolean expression, pushing its params. */
function compileClause(clause: WhereClause, params: Array<SqlValue>): string {
  if ('and' in clause || 'or' in clause) {
    const list = 'and' in clause ? clause.and : clause.or
    if (list.length === 0) return 'and' in clause ? '1' : '0'
    const joiner = 'and' in clause ? ' AND ' : ' OR '
    return `(${list.map((c) => compileClause(c, params)).join(joiner)})`
  }
  if ('not' in clause) {
    return `NOT COALESCE(${compileClause(clause.not, params)}, 0)`
  }
  assertWhereClause(clause)
  const { field, value, scalar } = clause
  const op = clause.op ?? 'eq'
  const column = RECORD_COLUMNS.has(field) ? COLUMN_SQL[field] : undefined
  const path = column ? '' : jsonPath(field)
  const expr = column ?? `json_extract(d.doc, ${path})`
  const typed = (v: WhereScalar) => {
    const kind = typeof v as 'string' | 'number' | 'boolean'
    if (!column) return `json_type(d.doc, ${path}) ${TYPE_GUARD[kind]} AND `
    if (kind === 'boolean') return ''
    return `typeof(${expr}) ${kind === 'string' ? `= 'text'` : `IN ('integer', 'real')`} AND `
  }

  const eqSql = (v: WhereScalar): string => {
    const bound =
      field === 'slug' && typeof v === 'string'
        ? v.replace(/^\/+/, '')
        : bind(v)
    if (column || scalar) {
      params.push(bound)
      return `${expr} = ?`
    }
    params.push(bound, bound)
    return `(${expr} = ? OR (json_type(d.doc, ${path}) = 'array' AND EXISTS (SELECT 1 FROM json_each(d.doc, ${path}) WHERE value = ?)))`
  }
  const inSql = (list: ReadonlyArray<WhereScalar>) =>
    list.length === 0 ? '0' : `(${list.map(eqSql).join(' OR ')})`

  switch (op) {
    case 'eq':
      return eqSql(value as WhereScalar)
    case 'ne':
      return `NOT COALESCE(${eqSql(value as WhereScalar)}, 0)`
    case 'in':
      return inSql(value as ReadonlyArray<WhereScalar>)
    case 'nin':
      return `NOT COALESCE(${inSql(value as ReadonlyArray<WhereScalar>)}, 0)`
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      const v = value as WhereScalar
      const sym = { gt: '>', gte: '>=', lt: '<', lte: '<=' }[op]
      params.push(bind(v))
      return `(${typed(v)}${expr} ${sym} ?)`
    }
    case 'contains':
      params.push(String(value))
      return `(${typed('')}instr(lower(${expr}), lower(?)) > 0)`
    case 'startsWith':
      params.push(String(value), String(value))
      return `(${typed('')}substr(${expr}, 1, length(?)) = ?)`
    case 'exists':
      return value ? `${expr} IS NOT NULL` : `${expr} IS NULL`
  }
}

function buildQuery(
  q: StorageQuery,
  indexedSearch = true,
): {
  where: string
  params: Array<SqlValue>
  orderBy: string
  orderParams: Array<SqlValue>
} {
  const clauses: Array<string> = []
  const params: Array<SqlValue> = []
  const cols = q.collections
  clauses.push(`d.collection IN (${cols.map(() => '?').join(', ')})`)
  params.push(...cols)
  // Soft-deleted (trashed) rows are hidden by default; `trashedOnly` shows only
  // them, `includeDeleted` shows both live and trashed.
  if (q.trashedOnly) clauses.push(`d.deleted_at IS NOT NULL`)
  else if (!q.includeDeleted) clauses.push(`d.deleted_at IS NULL`)
  if (q.publishedOnly) clauses.push(`d.published = 1`)
  if (q.locale) {
    clauses.push(`d.locale = ?`)
    params.push(q.locale)
  }
  const search = q.search?.trim()
  if (search) {
    if (indexedSearch && [...search].length >= 3) {
      clauses.push(
        `d.rowid IN (SELECT rowid FROM documents_fts WHERE documents_fts MATCH ?)`,
      )
      // Pass the term as an FTS5 phrase: wrap in double quotes and escape any
      // embedded quote by doubling it (`"` -> `""`). JSON.stringify uses
      // backslash escapes, which FTS5 cannot parse and would throw on, e.g.
      // searching `he said "hi"`.
      params.push(`"${search.replace(/"/g, '""')}"`)
    } else {
      // Trigram FTS needs 3+ characters; short terms fall back to LIKE.
      clauses.push(
        `(lower(d.title) LIKE ? ESCAPE '\\' OR lower(d.doc) LIKE ? ESCAPE '\\')`,
      )
      const like = `%${escapeLike(search.toLowerCase())}%`
      params.push(like, like)
    }
  }
  if (q.textQuery?.terms.length) {
    const textQuery = q.textQuery
    const indexedTerms = textQuery.terms.filter((term) =>
      /^[a-z0-9]{3,}$/i.test(term),
    )
    if (indexedSearch && indexedTerms.length) {
      clauses.push(
        'd.rowid IN (SELECT rowid FROM documents_fts WHERE documents_fts MATCH ?)',
      )
      params.push(indexedTerms.map((term) => `"${term}"`).join(' AND '))
    }
    for (const term of textQuery.terms)
      clauses.push(
        compileClause(
          {
            or: textQuery.fields.map((field) => ({
              field,
              op: 'contains',
              value: term,
              scalar: true,
            })),
          },
          params,
        ),
      )
  }
  for (const clause of q.where ?? []) {
    clauses.push(compileClause(clause, params))
  }

  const orderParams: Array<SqlValue> = []
  const collectionOrder =
    cols.length > 1
      ? `CASE d.collection ${cols.map(() => 'WHEN ? THEN ?').join(' ')} END, `
      : ''
  if (cols.length > 1) cols.forEach((c, i) => orderParams.push(c, i))
  let orderBy = `${collectionOrder}d.rowid`
  if (!q.sort && q.relevance?.terms.length && q.relevance.fields.length) {
    const relevance = q.relevance
    const scores = relevance.fields.flatMap((field) =>
      relevance.terms.map((term) => {
        const predicate = compileClause(
          { field, op: 'contains', value: term, scalar: true },
          orderParams,
        )
        return `CASE WHEN ${predicate} THEN 1 ELSE 0 END`
      }),
    )
    orderBy = `(${scores.join(' + ')}) DESC, d.rowid`
    // Ranking does not use the collection-order placeholders.
    orderParams.splice(0, cols.length > 1 ? cols.length * 2 : 0)
  }
  if (q.sort?.field) {
    const dir = q.sort.dir === 'desc' ? 'DESC' : 'ASC'
    const f = q.sort.field
    let expr: string
    // NOT NULL columns skip the nulls-last term so their indexes can serve the sort.
    let notNull = false
    if (f === 'id') {
      expr = 'd.id'
      notNull = true
    } else if (f === 'title') expr = 'd.title'
    else if (f === 'updatedAt' || f === '_updatedAt') {
      expr = 'd.updated_at'
      notNull = true
    } else if (f === 'publishAt') expr = 'd.publish_at'
    else expr = `json_extract(d.doc, ${jsonPath(f)})`
    // Missing values always sort last, regardless of direction.
    orderBy = notNull
      ? `${collectionOrder}${expr} ${dir}, d.rowid ${dir}`
      : `(${expr}) IS NULL, ${expr} ${dir}, ${collectionOrder}d.rowid`
    if (cols.length > 1) cols.forEach((c, i) => orderParams.push(c, i))
  }
  return { where: clauses.join(' AND '), params, orderBy, orderParams }
}

function opsFor(db: SqlExecutor): StorageOps {
  // The backend is fixed after initialization; share the lookup across facet queries.
  let searchBackend: Promise<boolean> | undefined
  const indexedSearch = () =>
    (searchBackend ??= db
      .get<{ value: string }>(
        `SELECT value FROM meta WHERE key = 'search_backend'`,
      )
      .then((row) => row?.value !== 'scan'))
  return {
    async getDocument(collection, id) {
      const row = await db.get<DocRow>(
        `SELECT ${DOC_COLUMNS} FROM documents d WHERE d.collection = ? AND d.id = ?`,
        [collection, id],
      )
      return row ? toDocRecord(row) : null
    },

    async getDocuments(collection, ids) {
      if (ids.length === 0) return []
      const rows = await db.all<DocRow>(
        `SELECT ${DOC_COLUMNS} FROM documents d
         WHERE d.collection = ? AND d.id IN (${ids.map(() => '?').join(', ')})`,
        [collection, ...ids],
      )
      const byId = new Map(rows.map((r) => [r.id, toDocRecord(r)]))
      return ids
        .map((id) => byId.get(id))
        .filter((r): r is IndexedDocumentRecord => Boolean(r))
    },

    async findDocumentsBySlug(collection, slug) {
      const rows = await db.all<DocRow>(
        `SELECT ${DOC_COLUMNS} FROM documents d WHERE d.collection = ? AND d.slug = ? AND d.deleted_at IS NULL ORDER BY d.rowid`,
        [collection, slug.replace(/^\/+/, '')],
      )
      return rows.map(toDocRecord)
    },

    async findDocumentsByLocator(collection, locator, locale) {
      return db.all<{ id: string; locale: string }>(
        `SELECT doc_id AS id, locale FROM locators
         WHERE collection = ? AND locator = ?${locale === undefined ? '' : ' AND locale = ?'}`,
        locale === undefined
          ? [collection, locator]
          : [collection, locator, locale],
      )
    },

    async queryDocuments(q) {
      if (q.collections.length === 0) return { items: [], total: 0 }
      const indexed =
        q.search || q.textQuery?.terms.length ? await indexedSearch() : true
      const { where, params, orderBy, orderParams } = buildQuery(q, indexed)
      const countRow = await db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM documents d WHERE ${where}`,
        params,
      )
      const pageParams: Array<SqlValue> = []
      const page = pageClause(q, pageParams)
      const rows = await db.all<DocRow>(
        `SELECT ${DOC_COLUMNS} FROM documents d WHERE ${where} ORDER BY ${orderBy}${page}`,
        [...params, ...orderParams, ...pageParams],
      )
      return { items: rows.map(toDocRecord), total: Number(countRow?.n ?? 0) }
    },

    async count(collection, filter = {}) {
      const indexed =
        filter.search || filter.textQuery?.terms.length
          ? await indexedSearch()
          : true
      const { where, params } = buildQuery(
        { ...filter, collections: [collection] },
        indexed,
      )
      const row = await db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM documents d WHERE ${where}`,
        params,
      )
      return Number(row?.n ?? 0)
    },

    async groupBy(collection, field, filter = {}) {
      fieldPath(field)
      const indexed =
        filter.search || filter.textQuery?.terms.length
          ? await indexedSearch()
          : true
      const { where, params } = buildQuery(
        { ...filter, collections: [collection] },
        indexed,
      )
      const expr =
        COLUMN_SQL[field] ?? `json_extract(d.doc, ${jsonPath(field)})`
      const type = COLUMN_SQL[field]
        ? field === 'published'
          ? "'boolean'"
          : "'text'"
        : `COALESCE(json_type(d.doc, ${jsonPath(field)}), 'null')`
      const rows = await db.all<{ value: unknown; kind: string; n: number }>(
        `SELECT ${expr} AS value, ${type} AS kind, COUNT(*) AS n FROM documents d WHERE ${where} GROUP BY ${expr}, ${type}`,
        params,
      )
      return rows.map(({ value, kind, n }) => ({
        value:
          value == null
            ? null
            : kind === 'boolean'
              ? Boolean(value)
              : kind === 'true'
                ? true
                : kind === 'false'
                  ? false
                  : kind === 'array' || kind === 'object'
                    ? (JSON.parse(String(value)) as unknown)
                    : value,
        count: Number(n),
      }))
    },

    async findDueScheduled(nowIso) {
      const rows = await db.all<DocRow>(
        `SELECT ${DOC_COLUMNS} FROM documents d
         WHERE d.publish_at IS NOT NULL AND d.publish_at <= ? AND d.published = 0 AND d.deleted_at IS NULL
         ORDER BY d.publish_at`,
        [nowIso],
      )
      return rows.map(toDocRecord)
    },

    async findDueUnpublish(nowIso) {
      const rows = await db.all<DocRow>(
        `SELECT ${DOC_COLUMNS} FROM documents d
         WHERE d.unpublish_at IS NOT NULL AND d.unpublish_at <= ? AND d.published = 1 AND d.deleted_at IS NULL
         ORDER BY d.unpublish_at`,
        [nowIso],
      )
      return rows.map(toDocRecord)
    },

    async putDocument(record: DocumentRecord, index: DocumentIndex) {
      await db.run(
        `INSERT INTO documents
           (collection, id, doc, updated_at, published, locale, slug, title, publish_at, unpublish_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (collection, id) DO UPDATE SET
           doc = excluded.doc, updated_at = excluded.updated_at,
           published = excluded.published, locale = excluded.locale,
           slug = excluded.slug, title = excluded.title,
           publish_at = excluded.publish_at, unpublish_at = excluded.unpublish_at,
           deleted_at = excluded.deleted_at`,
        [
          record.collection,
          record.id,
          JSON.stringify(record.doc),
          record.updatedAt,
          index.published ? 1 : 0,
          index.locale,
          index.slug,
          index.title,
          index.publishAt,
          index.unpublishAt,
          index.deletedAt,
        ],
      )
      if (!index.locators) return
      await db.run(`DELETE FROM locators WHERE collection = ? AND doc_id = ?`, [
        record.collection,
        record.id,
      ])
      for (const { locale, locator } of index.locators) {
        await db.run(
          `INSERT INTO locators (collection, locale, locator, doc_id) VALUES (?, ?, ?, ?)`,
          [record.collection, locale, locator, record.id],
        )
      }
    },

    async deleteDocument(collection, id) {
      await db.run(`DELETE FROM documents WHERE collection = ? AND id = ?`, [
        collection,
        id,
      ])
      await db.run(`DELETE FROM locators WHERE collection = ? AND doc_id = ?`, [
        collection,
        id,
      ])
    },

    async getPending(id) {
      const row = await db.get<PendingRow>(
        `SELECT * FROM pending WHERE id = ?`,
        [id],
      )
      return row ? toPending(row) : null
    },

    async getPendingFor(collection, docId) {
      const row = await db.get<PendingRow>(
        `SELECT * FROM pending WHERE collection = ? AND doc_id = ?
         ORDER BY created_at DESC, rowid DESC LIMIT 1`,
        [collection, docId],
      )
      return row ? toPending(row) : null
    },

    async listPending(page) {
      const params: Array<SqlValue> = []
      const rows = await db.all<PendingRow>(
        `SELECT * FROM pending ORDER BY created_at DESC, rowid DESC${pageClause(page, params)}`,
        params,
      )
      return rows.map(toPending)
    },

    async listPendingCreates(collection, locale) {
      const params: Array<SqlValue> = [collection]
      let localeClause = ''
      if (locale) {
        localeClause = ` AND COALESCE(NULLIF(json_extract(p.after_doc, '$.locale'), ''), 'en') = ?`
        params.push(locale)
      }
      const rows = await db.all<PendingRow>(
        `SELECT p.* FROM pending p
         WHERE p.collection = ? AND p.type = 'create'
           AND NOT EXISTS (SELECT 1 FROM documents d WHERE d.collection = p.collection AND d.id = p.doc_id)${localeClause}
         ORDER BY p.created_at`,
        params,
      )
      return rows.map(toPending)
    },

    async putPending(p: PendingRecord) {
      await db.run(
        `INSERT INTO pending
           (id, collection, doc_id, type, before_doc, after_doc, actor, instruction, created_at, source, base_revision, proposal_version, workflow_strategy, workflow_state, publish_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           type = excluded.type, before_doc = excluded.before_doc,
           after_doc = excluded.after_doc, actor = excluded.actor,
           instruction = excluded.instruction, created_at = excluded.created_at,
           source = excluded.source, base_revision = excluded.base_revision,
           proposal_version = excluded.proposal_version,
           workflow_strategy = excluded.workflow_strategy,
           workflow_state = excluded.workflow_state,
           publish_at = excluded.publish_at`,
        [
          p.id,
          p.collection,
          p.docId,
          p.type,
          p.before ? JSON.stringify(p.before) : null,
          JSON.stringify(p.after),
          p.actor,
          p.instruction ?? null,
          p.createdAt,
          p.source,
          p.baseRevision ?? null,
          p.version ?? 0,
          p.workflow?.strategy ?? null,
          p.workflow ? jsonOrNull(p.workflow.state) : null,
          p.publishAt ?? null,
        ],
      )
    },

    async findDuePendingPublish(nowIso) {
      const rows = await db.all<PendingRow>(
        `SELECT * FROM pending WHERE publish_at IS NOT NULL AND publish_at <= ?
         ORDER BY publish_at, rowid`,
        [nowIso],
      )
      return rows.map(toPending)
    },

    async deletePending(id) {
      await db.run(`DELETE FROM pending WHERE id = ?`, [id])
    },

    async deletePendingFor(collection, docId) {
      await db.run(`DELETE FROM pending WHERE collection = ? AND doc_id = ?`, [
        collection,
        docId,
      ])
    },

    async listRevisions(collection, docId) {
      const rows = await db.all<{
        id: string
        collection: string
        doc_id: string
        revision: number
        doc: string
        actor: string
        summary: string | null
        created_at: string
      }>(
        `SELECT * FROM revisions WHERE collection = ? AND doc_id = ? ORDER BY revision DESC`,
        [collection, docId],
      )
      return rows.map((r): RevisionRecord => ({
        id: r.id,
        collection: r.collection,
        docId: r.doc_id,
        revision: Number(r.revision),
        doc: parseDoc(r.doc),
        actor: r.actor,
        ...(r.summary ? { summary: r.summary } : {}),
        createdAt: r.created_at,
      }))
    },

    async maxRevision(collection, docId) {
      const row = await db.get<{ m: number | null }>(
        `SELECT MAX(revision) AS m FROM revisions WHERE collection = ? AND doc_id = ?`,
        [collection, docId],
      )
      return Number(row?.m ?? 0)
    },

    async insertRevision(r: RevisionRecord) {
      await db.run(
        `INSERT INTO revisions (id, collection, doc_id, revision, doc, actor, summary, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          r.id,
          r.collection,
          r.docId,
          r.revision,
          JSON.stringify(r.doc),
          r.actor,
          r.summary ?? null,
          r.createdAt,
        ],
      )
    },

    async listAudit(page) {
      const params: Array<SqlValue> = []
      const rows = await db.all<AuditRow>(
        `SELECT * FROM audit ORDER BY at DESC, rowid DESC${pageClause(page, params)}`,
        params,
      )
      return rows.map(toAudit)
    },

    async insertAudit(a: AuditRecord) {
      await db.run(
        `INSERT OR REPLACE INTO audit (id, collection, doc_id, type, actor, decision, action, target, at, change_set, from_state, to_state, effects, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          a.id,
          a.collection ?? null,
          a.docId ?? null,
          a.type ?? null,
          a.actor,
          a.decision ?? null,
          a.action ?? null,
          a.target ?? null,
          a.at,
          a.changeSet ?? null,
          jsonOrNull(a.from),
          jsonOrNull(a.to),
          a.effects ? JSON.stringify(a.effects) : null,
          a.reason ?? null,
        ],
      )
    },

    async getMedia(id) {
      const row = await db.get<MediaRow>(`SELECT * FROM media WHERE id = ?`, [
        id,
      ])
      return row ? toMedia(row) : null
    },

    async listMedia(filter) {
      const where: Array<string> = []
      const whereParams: Array<SqlValue> = []
      if (filter?.kind) {
        // Rows predating the `kind` column are images.
        where.push(
          filter.kind === 'image' ? `(kind = ? OR kind IS NULL)` : `kind = ?`,
        )
        whereParams.push(filter.kind)
      }
      if (filter?.search) {
        const like = `%${escapeLike(filter.search.toLowerCase())}%`
        where.push(
          `(lower(filename) LIKE ? ESCAPE '\\' OR lower(ifnull(alt, '')) LIKE ? ESCAPE '\\' OR lower(ifnull(tags, '')) LIKE ? ESCAPE '\\')`,
        )
        whereParams.push(like, like, like)
      }
      const whereClause = where.length ? ` WHERE ${where.join(' AND ')}` : ''
      const countRow = await db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM media${whereClause}`,
        whereParams,
      )
      const params: Array<SqlValue> = [...whereParams]
      const rows = await db.all<MediaRow>(
        `SELECT * FROM media${whereClause} ORDER BY created_at DESC, rowid DESC${pageClause(filter, params)}`,
        params,
      )
      return { items: rows.map(toMedia), total: Number(countRow?.n ?? 0) }
    },

    async putMedia(m: MediaRecord) {
      await db.run(
        `INSERT INTO media (id, key, filename, ext, mime, size_bytes, kind, width, height, alt, caption, credit, description, tags, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           key = excluded.key, filename = excluded.filename, ext = excluded.ext,
           mime = excluded.mime, size_bytes = excluded.size_bytes, kind = excluded.kind,
           width = excluded.width, height = excluded.height, alt = excluded.alt,
           caption = excluded.caption, credit = excluded.credit,
           description = excluded.description, tags = excluded.tags`,
        [
          m.id,
          m.key,
          m.filename,
          m.ext,
          m.mime,
          m.sizeBytes,
          m.kind ?? null,
          m.width ?? null,
          m.height ?? null,
          m.alt ?? null,
          m.caption ?? null,
          m.credit ?? null,
          m.description ?? null,
          m.tags && m.tags.length ? JSON.stringify(m.tags) : null,
          m.createdAt,
        ],
      )
    },

    async deleteMedia(id) {
      await db.run(`DELETE FROM media WHERE id = ?`, [id])
    },

    async findDocumentsContaining(needle, limit = 50) {
      if (!needle) return []
      return db.all<{ collection: string; id: string }>(
        `SELECT collection, id FROM documents WHERE instr(doc, ?) > 0
         ORDER BY collection, id LIMIT ?`,
        [needle, limit],
      )
    },

    async getApiKeyByHash(hash) {
      const row = await db.get<ApiKeyRow>(
        `SELECT * FROM api_keys WHERE hash = ?`,
        [hash],
      )
      return row ? toApiKey(row) : null
    },

    async listApiKeys() {
      const rows = await db.all<ApiKeyRow>(
        `SELECT * FROM api_keys ORDER BY created_at DESC`,
      )
      return rows.map(toApiKey)
    },

    async putApiKey(k: ApiKeyRecord) {
      await db.run(
        `INSERT INTO api_keys (id, name, prefix, hash, role, collections, created_at, last_used_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           name = excluded.name, role = excluded.role,
           collections = excluded.collections,
           last_used_at = excluded.last_used_at, revoked_at = excluded.revoked_at`,
        [
          k.id,
          k.name,
          k.prefix,
          k.hash,
          k.role,
          k.collections ? JSON.stringify(k.collections) : null,
          k.createdAt,
          k.lastUsedAt ?? null,
          k.revokedAt ?? null,
        ],
      )
    },

    async listUserRoleMappings() {
      const rows = await db.all<UserRoleRow>(
        `SELECT * FROM user_roles ORDER BY created_at DESC, rowid DESC`,
      )
      return rows.map(toUserRole)
    },

    async getUserRoleMappingByUserId(userId) {
      const row = await db.get<UserRoleRow>(
        `SELECT * FROM user_roles WHERE user_id = ?`,
        [userId],
      )
      return row ? toUserRole(row) : null
    },

    async getUserRoleMappingByEmail(email) {
      const row = await db.get<UserRoleRow>(
        `SELECT * FROM user_roles WHERE email = ?`,
        [email],
      )
      return row ? toUserRole(row) : null
    },

    async putUserRoleMapping(m: UserRoleMappingRecord) {
      await db.run(
        `INSERT INTO user_roles (id, user_id, email, role, collections, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           user_id = excluded.user_id, email = excluded.email,
           role = excluded.role, collections = excluded.collections,
           updated_at = excluded.updated_at`,
        [
          m.id,
          m.userId ?? null,
          m.email ?? null,
          m.role,
          m.collections ? JSON.stringify(m.collections) : null,
          m.createdAt,
          m.updatedAt,
        ],
      )
    },

    async deleteUserRoleMapping(id) {
      await db.run(`DELETE FROM user_roles WHERE id = ?`, [id])
    },

    async getAuthUserById(id) {
      const row = await db.get<AuthUserRow>(
        `SELECT * FROM auth_users WHERE id = ?`,
        [id],
      )
      return row ? toAuthUser(row) : null
    },

    async getAuthUserByEmail(email) {
      const row = await db.get<AuthUserRow>(
        `SELECT * FROM auth_users WHERE email = ?`,
        [email],
      )
      return row ? toAuthUser(row) : null
    },

    async getAuthUserByInviteTokenHash(hash) {
      const row = await db.get<AuthUserRow>(
        `SELECT * FROM auth_users WHERE invite_token_hash = ?`,
        [hash],
      )
      return row ? toAuthUser(row) : null
    },

    async listAuthUsers() {
      const rows = await db.all<AuthUserRow>(
        `SELECT * FROM auth_users ORDER BY created_at DESC, rowid DESC`,
      )
      return rows.map(toAuthUser)
    },

    async putAuthUser(u: AuthUserRecord) {
      await db.run(
        `INSERT INTO auth_users
           (id, email, name, password_hash, role, disabled_at, invite_token_hash, invite_expires_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           email = excluded.email, name = excluded.name,
           password_hash = excluded.password_hash, role = excluded.role,
           disabled_at = excluded.disabled_at,
           invite_token_hash = excluded.invite_token_hash,
           invite_expires_at = excluded.invite_expires_at,
           updated_at = excluded.updated_at`,
        [
          u.id,
          u.email,
          u.name ?? null,
          u.passwordHash ?? null,
          u.role,
          u.disabledAt ?? null,
          u.inviteTokenHash ?? null,
          u.inviteExpiresAt ?? null,
          u.createdAt,
          u.updatedAt,
        ],
      )
    },

    async insertEvent(e: EventRecord) {
      await db.run(
        `INSERT INTO events
           (id, type, collection, doc_id, actor, occurred_at, data, status, attempts, next_attempt_at, causation_id, causation_depth)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          e.id,
          e.type,
          e.collection,
          e.docId,
          e.actor,
          e.occurredAt,
          JSON.stringify(e.data),
          e.status,
          e.attempts,
          e.nextAttemptAt,
          e.causationId,
          e.causationDepth,
        ],
      )
    },

    async markEventDone(id) {
      await db.run(
        `UPDATE events SET status = 'done', claimed_at = NULL WHERE id = ?`,
        [id],
      )
    },

    async markEventFailed(id, attempts, nextAttemptAt, _error, data) {
      await db.run(
        `UPDATE events SET status = 'pending', attempts = ?, next_attempt_at = ?, claimed_at = NULL, data = coalesce(?, data) WHERE id = ?`,
        [
          attempts,
          nextAttemptAt,
          data === undefined ? null : JSON.stringify(data),
          id,
        ],
      )
    },

    async listDeadLetters(page) {
      const params: Array<SqlValue> = []
      const rows = await db.all<DeadLetterRow>(
        `SELECT * FROM event_dead_letters ORDER BY failed_at DESC, rowid DESC${pageClause(page, params)}`,
        params,
      )
      return rows.map(toDeadLetter)
    },

    async upsertSchedule(s: ScheduleRecord) {
      await db.run(
        `INSERT INTO event_schedules (id, handler_id, cron, next_run_at, payload)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           handler_id = excluded.handler_id, cron = excluded.cron,
           next_run_at = excluded.next_run_at, payload = excluded.payload`,
        [
          s.id,
          s.handlerId,
          s.cron,
          s.nextRunAt,
          s.payload === null ? null : JSON.stringify(s.payload),
        ],
      )
    },

    async deleteSchedulesExcept(ids) {
      if (ids.length === 0) {
        await db.run(`DELETE FROM event_schedules`)
        return
      }
      await db.run(
        `DELETE FROM event_schedules WHERE id NOT IN (${ids.map(() => '?').join(', ')})`,
        [...ids],
      )
    },

    async dueSchedules(nowIso) {
      const rows = await db.all<ScheduleRow>(
        `SELECT * FROM event_schedules WHERE next_run_at <= ? ORDER BY next_run_at`,
        [nowIso],
      )
      return rows.map(toSchedule)
    },

    async setScheduleNextRun(id, nextRunAt) {
      await db.run(`UPDATE event_schedules SET next_run_at = ? WHERE id = ?`, [
        nextRunAt,
        id,
      ])
    },

    async listSchedules() {
      const rows = await db.all<ScheduleRow>(
        `SELECT * FROM event_schedules ORDER BY next_run_at`,
      )
      return rows.map(toSchedule)
    },

    async insertComment(c: CommentRecord) {
      await db.run(
        `INSERT INTO comments
           (id, collection, doc_id, field_path, parent_id, author, body, created_at, resolved, resolved_by, resolved_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          c.id,
          c.collection,
          c.docId,
          c.fieldPath,
          c.parentId,
          c.author,
          c.body,
          c.createdAt,
          c.resolved ? 1 : 0,
          c.resolvedBy,
          c.resolvedAt,
        ],
      )
    },

    async getComment(id) {
      const row = await db.get<CommentRow>(
        `SELECT * FROM comments WHERE id = ?`,
        [id],
      )
      return row ? toComment(row) : null
    },

    async listComments(collection, docId) {
      const rows = await db.all<CommentRow>(
        `SELECT * FROM comments WHERE collection = ? AND doc_id = ?
         ORDER BY created_at, rowid`,
        [collection, docId],
      )
      return rows.map(toComment)
    },

    async setCommentResolved(id, resolved, resolvedBy, resolvedAt) {
      await db.run(
        `UPDATE comments SET resolved = ?, resolved_by = ?, resolved_at = ? WHERE id = ?`,
        [resolved ? 1 : 0, resolvedBy, resolvedAt, id],
      )
    },

    async deleteComment(id) {
      // Remove the comment and any direct replies to it.
      await db.run(`DELETE FROM comments WHERE id = ? OR parent_id = ?`, [
        id,
        id,
      ])
    },

    async deleteCommentsFor(collection, docId) {
      await db.run(`DELETE FROM comments WHERE collection = ? AND doc_id = ?`, [
        collection,
        docId,
      ])
    },

    async countOpenComments(collection, docIds) {
      if (docIds.length === 0) return {}
      const rows = await db.all<{ doc_id: string; n: number }>(
        `SELECT doc_id, COUNT(*) AS n FROM comments
         WHERE collection = ? AND resolved = 0
           AND doc_id IN (${docIds.map(() => '?').join(', ')})
         GROUP BY doc_id`,
        [collection, ...docIds],
      )
      const out: Record<string, number> = {}
      for (const r of rows) out[r.doc_id] = Number(r.n)
      return out
    },

    async getMeta(key) {
      const row = await db.get<{ value: string }>(
        `SELECT value FROM meta WHERE key = ?`,
        [key],
      )
      return row?.value ?? null
    },

    async setMeta(key, value) {
      await db.run(`INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)`, [
        key,
        value,
      ])
    },
  }
}

const UNIQUE_INDEX_PREFIX = 'uidx_'

function uniqueIndexName(collection: string, field: string): string {
  return `${UNIQUE_INDEX_PREFIX}${collection.replace(/[^A-Za-z0-9_]/g, '_')}__${field}`
}

/**
 * A violated `ensureUniqueIndexes` index, or a taken locator, becomes
 * `VALIDATION_FAILED`.
 */
function mapUniqueViolation(err: unknown, names: Map<string, UniqueSpec>) {
  const message = err instanceof Error ? err.message : ''
  if (/UNIQUE constraint failed: locators\./.test(message)) {
    return new CmsError(
      'Another document already has this locator (its slug, or its id) in this collection and locale.',
      'VALIDATION_FAILED',
      [{ path: ['locator'], message: 'Must be unique.' }],
    )
  }
  const match = /UNIQUE constraint failed: index '([^']+)'/.exec(message)
  const spec = match?.[1] ? names.get(match[1]) : undefined
  if (!spec) return err
  return new CmsError(
    `Invalid ${spec.collection} document: ${spec.field}: must be unique.`,
    'VALIDATION_FAILED',
    [{ path: [spec.field], message: 'Must be unique.' }],
  )
}

interface UniqueSpec {
  collection: string
  field: string
}

/** Build a `StorageAdapter` on any SQLite-dialect driver. */
export function createSqlStorage(driver: SqlDriver): StorageAdapter {
  let initialized: Promise<void> | null = null
  const uniqueIndexes = new Map<string, UniqueSpec>()
  const base = opsFor(driver)
  return {
    version: 1,
    name: driver.name,
    transactionMode: driver.transactionMode ?? 'atomic',
    ...base,
    async putDocument(record, index) {
      try {
        await base.putDocument(record, index)
      } catch (err) {
        throw mapUniqueViolation(err, uniqueIndexes)
      }
    },
    init() {
      initialized ??= runSqlMigrations(driver).then(() =>
        ensureSqlSearchIndex(driver),
      )
      return initialized
    },
    async transaction(fn) {
      try {
        return await driver.transaction((tx) => fn(opsFor(tx)))
      } catch (err) {
        throw mapUniqueViolation(err, uniqueIndexes)
      }
    },
    async claimEvents(nowIso, limit) {
      // Select-then-claim atomically so two dispatchers never take the same
      // rows (the SQLite equivalent of `FOR UPDATE SKIP LOCKED`: the driver
      // serializes transactions, so the window between SELECT and UPDATE is
      // not observable to a concurrent claimer).
      return driver.transaction(async (tx) => {
        const rows = await tx.all<EventRow>(
          `SELECT * FROM events
           WHERE status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
           ORDER BY occurred_at, rowid LIMIT ?`,
          [nowIso, limit],
        )
        if (rows.length === 0) return []
        const ids = rows.map((r) => r.id)
        await tx.run(
          `UPDATE events SET status = 'claimed', claimed_at = ?
           WHERE id IN (${ids.map(() => '?').join(', ')})`,
          [nowIso, ...ids],
        )
        return rows.map(toEvent)
      })
    },
    async deadLetterEvent(record: EventRecord, error: string) {
      await driver.transaction(async (tx) => {
        await tx.run(
          `INSERT OR REPLACE INTO event_dead_letters
             (id, type, collection, doc_id, actor, occurred_at, data, attempts, causation_id, error, failed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            record.id,
            record.type,
            record.collection,
            record.docId,
            record.actor,
            record.occurredAt,
            JSON.stringify(record.data),
            record.attempts,
            record.causationId,
            error,
            new Date().toISOString(),
          ],
        )
        await tx.run(`UPDATE events SET status = 'dead' WHERE id = ?`, [
          record.id,
        ])
      })
    },
    async reclaimStaleEvents(olderThanIso: string) {
      return driver.transaction(async (tx) => {
        const rows = await tx.all<{ id: string }>(
          `SELECT id FROM events WHERE status = 'claimed' AND claimed_at IS NOT NULL AND claimed_at < ?`,
          [olderThanIso],
        )
        if (rows.length === 0) return 0
        await tx.run(
          `UPDATE events SET status = 'pending', claimed_at = NULL
           WHERE id IN (${rows.map(() => '?').join(', ')})`,
          rows.map((r) => r.id),
        )
        return rows.length
      })
    },
    async ensureUniqueIndexes(specs) {
      const wanted = new Map<string, UniqueSpec>()
      for (const spec of specs) {
        if (!SAFE_FIELD.test(spec.field)) {
          throw new Error(`Unsafe field name for an index: ${spec.field}`)
        }
        wanted.set(uniqueIndexName(spec.collection, spec.field), spec)
      }
      const existing = await driver.all<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE ?`,
        [`${UNIQUE_INDEX_PREFIX}%`],
      )
      for (const { name } of existing) {
        if (!wanted.has(name))
          await driver.exec(`DROP INDEX IF EXISTS "${name}"`)
      }
      const failed: Array<UniqueSpec> = []
      uniqueIndexes.clear()
      for (const [name, spec] of wanted) {
        const path = `json_extract(doc, '$."${spec.field}"')`
        const collection = spec.collection.replace(/'/g, "''")
        try {
          await driver.exec(
            `CREATE UNIQUE INDEX IF NOT EXISTS "${name}" ON documents(${path}) WHERE collection = '${collection}' AND ${path} IS NOT NULL AND ${path} <> ''`,
          )
          uniqueIndexes.set(name, spec)
        } catch {
          failed.push(spec)
        }
      }
      if (failed.length > 0) {
        throw new CmsError(
          `Existing documents have duplicate values for unique field(s) ${failed
            .map((f) => `${f.collection}.${f.field}`)
            .join(
              ', ',
            )}; the database cannot enforce them until the duplicates are fixed.`,
          'CONFLICT',
          failed,
        )
      }
    },
    async ensureIndexes(fields) {
      for (const field of new Set(fields)) {
        if (!SAFE_FIELD.test(field)) {
          throw new Error(`Unsafe field name for an index: ${field}`)
        }
        await driver.exec(
          `CREATE INDEX IF NOT EXISTS "idx_field_${field}" ON documents(collection, json_extract(doc, '$."${field}"'))`,
        )
      }
    },
    async schemaStatus() {
      return {
        current: await currentSchemaVersion(driver),
        latest: LATEST_SCHEMA_VERSION,
      }
    },
    async migrate() {
      const applied = await runSqlMigrations(driver)
      await ensureSqlSearchIndex(driver)
      initialized ??= Promise.resolve()
      return applied
    },
    async backup(path) {
      await driver.run('VACUUM INTO ?', [path])
    },
    close() {
      return driver.close()
    },
  }
}
