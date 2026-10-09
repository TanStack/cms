/**
 * The CMS content engine: documents, the review gate, revisions, scheduling,
 * i18n, and relations — all async, over a pluggable `StorageAdapter`
 * (`defineCms({ storage })`, defaulting to SQLite at `<dataDir>/cms.db`).
 *
 * This module owns the domain rules (validation, hooks, coalescing staged
 * writes, revision numbering); the adapter only persists records.
 *
 * Server-only.
 */
import { randomUUID } from 'node:crypto'
import { getCmsConfig } from '../config'
import type { CmsWebhookEvent } from '../config'
import { CmsError } from '../errors'
import {
  emptyDoc,
  fillDerivedFields,
  isCollectionReadOnly,
  schemaFor,
} from '../schema'
import { defaultSqlitePath } from '../storage/node-sqlite'
import { denormalize } from './indexing'
import { dispatchWebhooks } from './webhooks'
import { closeAllStorage, getStorage, registerScheduledSweep } from './storage'
import type {
  Collection,
  Doc,
  Field,
  FieldValidator,
  JsonValue,
} from '../schema'
import type {
  AuditRecord,
  IndexedDocumentRecord,
  PendingRecord,
  PendingSource,
  RevisionRecord,
  StorageAdapter,
  StorageOps,
  WhereEq,
  WriteType,
} from '../storage/types'

export { CmsError, isCmsError, toCmsError, statusForCode } from '../errors'
export type { CmsErrorCode, CmsErrorJson } from '../errors'
export { getStorage } from './storage'
export type {
  WriteType,
  PendingRecord,
  PendingSource,
  AuditRecord,
  RevisionRecord,
  MediaRecord,
  ApiKeyRecord,
  DocumentRecord,
  DocumentIndex,
  StorageAdapter,
} from '../storage/types'
export type Pending = PendingRecord
export type AuditEntry = AuditRecord
export type Revision = RevisionRecord

export interface TranslationSummary {
  locale: string
  id: string
  title: string
  published: boolean
  isCanonical: boolean
}

function collections(): Record<string, Collection> {
  return getCmsConfig().collections
}

function requireCollection(name: string): Collection {
  const collection = collections()[name]
  if (!collection)
    throw new CmsError(`Unknown collection: ${name}`, 'NOT_FOUND')
  return collection
}

function requireWritableCollection(name: string): Collection {
  const collection = requireCollection(name)
  if (isCollectionReadOnly(collection)) {
    throw new CmsError(
      `Collection "${collection.name}" is read-only.`,
      'FORBIDDEN',
    )
  }
  return collection
}

/** Path of the default SQLite database (`<dataDir>/cms.db`). */
export function dbFile(): string {
  return defaultSqlitePath()
}

/** Close all open storage connections (tests, graceful shutdown). */
export async function closeStore(): Promise<void> {
  await closeAllStorage()
}

async function applyAfterRead(
  collectionName: string,
  id: string,
  doc: Doc,
): Promise<Doc> {
  const result = await collections()[collectionName]?.hooks?.afterRead?.({
    doc,
    id,
  })
  return result && typeof result === 'object' ? (result as Doc) : doc
}

function stripUndefined(obj: Record<string, unknown>): Doc {
  const clean: Doc = {}
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) clean[k] = v as Doc[string]
  }
  return clean
}

async function runBeforeValidate(
  collection: Collection,
  doc: Record<string, unknown>,
  id: string,
  operation: 'create' | 'update',
  actor: string,
): Promise<Record<string, unknown>> {
  const result = await collection.hooks?.beforeValidate?.({
    doc: doc as Doc,
    id,
    operation,
    actor,
  })
  return result && typeof result === 'object' ? { ...doc, ...result } : doc
}

function validate(collection: Collection, doc: Record<string, unknown>): Doc {
  const parsed = schemaFor(collection).safeParse(
    fillDerivedFields(collection, doc),
  )
  if (!parsed.success) {
    throw new CmsError(
      `Invalid ${collection.name} document: ${parsed.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}`,
      'VALIDATION_FAILED',
      parsed.error.issues.map((i) => ({
        path: i.path.map(String),
        message: i.message,
      })),
    )
  }
  return stripUndefined(parsed.data as Record<string, unknown>)
}

interface FieldIssue {
  path: Array<string>
  message: string
}

async function runValidator(
  validator: FieldValidator,
  value: JsonValue | undefined,
  ctx: { doc: Doc; id: string; collection: string },
): Promise<string | null> {
  if (typeof validator === 'function') {
    const result = await validator(value, ctx)
    return typeof result === 'string' && result ? result : null
  }
  const result = await validator['~standard'].validate(value)
  return result.issues?.length
    ? result.issues.map((i) => i.message).join('; ')
    : null
}

const SCALAR_TYPES = new Set([
  'text',
  'textarea',
  'slug',
  'email',
  'url',
  'color',
  'number',
  'boolean',
  'select',
  'date',
  'datetime',
  'image',
])

/** Whether a field always stores one scalar (so equality can use an index). */
export function isScalarField(field: Field | undefined): boolean {
  if (!field) return false
  if (field.type === 'relation') return !field.many
  return SCALAR_TYPES.has(field.type)
}

/**
 * Server-side field rules the Zod schema can't express: custom `validate`
 * functions / Standard Schemas (at any depth) and top-level `unique`.
 */
async function checkFieldRules(
  storage: StorageOps,
  collection: Collection,
  id: string,
  doc: Doc,
): Promise<void> {
  const issues: Array<FieldIssue> = []
  const ctx = { doc, id, collection: collection.name }
  const walk = async (
    fields: ReadonlyArray<Field>,
    value: Record<string, unknown> | undefined,
    path: Array<string>,
  ): Promise<void> => {
    for (const f of fields) {
      const v = value?.[f.name] as JsonValue | undefined
      const at = [...path, f.name]
      if (f.validate) {
        const message = await runValidator(f.validate, v, ctx)
        if (message) issues.push({ path: at, message })
      }
      if (f.type === 'group' && f.fields && v && typeof v === 'object') {
        await walk(f.fields, v as Record<string, unknown>, at)
      }
      if (f.type === 'array' && f.fields && Array.isArray(v)) {
        for (const [i, item] of v.entries()) {
          await walk(f.fields, item as Record<string, unknown>, [
            ...at,
            String(i),
          ])
        }
      }
    }
  }
  await walk(collection.fields, doc, [])

  for (const f of collection.fields) {
    if (!f.unique) continue
    const v = doc[f.name]
    if (v === '' || v === null || v === undefined) continue
    if (
      typeof v !== 'string' &&
      typeof v !== 'number' &&
      typeof v !== 'boolean'
    )
      continue
    const { items } = await storage.queryDocuments({
      collections: [collection.name],
      where: [{ field: f.name, value: v, scalar: isScalarField(f) }],
      limit: 2,
    })
    if (items.some((i) => i.id !== id)) {
      issues.push({
        path: [f.name],
        message: `${f.label} must be unique; "${String(v)}" is already used.`,
      })
    }
  }

  if (issues.length) {
    throw new CmsError(
      `Invalid ${collection.name} document: ${issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}`,
      'VALIDATION_FAILED',
      issues,
    )
  }
}

async function assertSingletonSlot(
  storage: StorageOps,
  collection: Collection,
  id: string,
): Promise<void> {
  if (!collection.isSingleton) return
  const { items } = await storage.queryDocuments({
    collections: [collection.name],
    limit: 1,
  })
  const existing = items[0]
  if (existing && existing.id !== id) {
    throw new CmsError(
      `Singleton collection "${collection.name}" only allows a single document (existing id: "${existing.id}").`,
      'CONFLICT',
    )
  }
}

async function writeDocument(
  tx: StorageOps,
  collection: string,
  id: string,
  doc: Doc,
  now: string,
): Promise<void> {
  await tx.putDocument(
    { collection, id, doc, updatedAt: now },
    denormalize(collection, id, doc),
  )
}

async function recordRevision(
  tx: StorageOps,
  args: {
    collection: string
    docId: string
    revision: number
    doc: Doc
    actor: string
    summary?: string
    at: string
  },
): Promise<void> {
  await tx.insertRevision({
    id: randomUUID(),
    collection: args.collection,
    docId: args.docId,
    revision: args.revision,
    doc: args.doc,
    actor: args.actor,
    summary: args.summary,
    createdAt: args.at,
  })
}

async function recordAudit(
  tx: StorageOps,
  args: Omit<AuditRecord, 'id'> & { id?: string },
): Promise<void> {
  await tx.insertAudit({ ...args, id: args.id ?? randomUUID() })
}

// --- Scheduled publishing ----------------------------------------------------

export interface ScheduledPublishResult {
  collection: string
  id: string
  publishedAt: string
}

async function publishDue(
  storage: StorageAdapter,
  nowIso: string = new Date().toISOString(),
): Promise<Array<ScheduledPublishResult>> {
  const due = await storage.findDueScheduled(nowIso)
  const out: Array<ScheduledPublishResult> = []
  for (const row of due) {
    const publishAt =
      typeof row.doc.publishAt === 'string' ? row.doc.publishAt : ''
    if (!publishAt || row.doc.published || publishAt > nowIso) continue
    await storage.transaction(async (tx) => {
      const revision = (await tx.maxRevision(row.collection, row.id)) + 1
      const doc: Doc = {
        ...row.doc,
        published: true,
        _revision: revision,
        _updatedAt: nowIso,
      }
      await writeDocument(tx, row.collection, row.id, doc, nowIso)
      await recordRevision(tx, {
        collection: row.collection,
        docId: row.id,
        revision,
        doc,
        actor: 'scheduler',
        summary: `Auto-published on schedule (${publishAt})`,
        at: nowIso,
      })
      await recordAudit(tx, {
        collection: row.collection,
        docId: row.id,
        type: 'update',
        actor: 'scheduler',
        decision: 'approved',
        at: nowIso,
      })
    })
    out.push({ collection: row.collection, id: row.id, publishedAt: nowIso })
    lifecycle.emit('publish', {
      collection: row.collection,
      id: row.id,
      actor: 'scheduler',
    })
  }

  for (const row of await storage.findDueUnpublish(nowIso)) {
    const unpublishAt = row.unpublishAt ?? ''
    if (!unpublishAt || unpublishAt > nowIso) continue
    await storage.transaction(async (tx) => {
      const revision = (await tx.maxRevision(row.collection, row.id)) + 1
      const { unpublishAt: _done, ...rest } = row.doc
      const doc: Doc = {
        ...rest,
        published: false,
        _revision: revision,
        _updatedAt: nowIso,
      }
      await writeDocument(tx, row.collection, row.id, doc, nowIso)
      await recordRevision(tx, {
        collection: row.collection,
        docId: row.id,
        revision,
        doc,
        actor: 'scheduler',
        summary: `Auto-unpublished on schedule (${unpublishAt})`,
        at: nowIso,
      })
      await recordAudit(tx, {
        collection: row.collection,
        docId: row.id,
        type: 'update',
        actor: 'scheduler',
        decision: 'approved',
        at: nowIso,
      })
    })
    lifecycle.emit('unpublish', {
      collection: row.collection,
      id: row.id,
      actor: 'scheduler',
    })
  }
  return out
}

registerScheduledSweep(publishDue)

/**
 * Publish every scheduled draft whose `publishAt <= nowIso`, and unpublish
 * every live document whose `unpublishAt <= nowIso`. Also runs
 * automatically (throttled to once per second) as the store is used; call it
 * from a cron job for exact timing on idle sites.
 */
export async function runScheduledPublishing(
  nowIso?: string,
): Promise<Array<ScheduledPublishResult>> {
  return publishDue(await getStorage(), nowIso)
}

// --- Lifecycle events (webhooks, cache revalidation) ------------------------

export type LifecycleEvent = CmsWebhookEvent

export interface LifecyclePayload {
  collection: string
  id: string
  actor: string
  doc?: Doc
}

type LifecycleListener = (
  event: LifecycleEvent,
  payload: LifecyclePayload,
) => void

const listeners = new Set<LifecycleListener>()

export const lifecycle = {
  on(listener: LifecycleListener): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  emit(event: LifecycleEvent, payload: LifecyclePayload): void {
    for (const listener of listeners) {
      try {
        listener(event, payload)
      } catch {
        // listeners must never break a committed write
      }
    }
    dispatchWebhooks(event, payload)
  },
}

function emitCommit(
  collection: string,
  id: string,
  actor: string,
  before: Doc | null,
  after: Doc,
): void {
  lifecycle.emit('change', { collection, id, actor, doc: after })
  const wasPublished = Boolean(before?.published)
  const isPublished = Boolean(after.published)
  if (isPublished) {
    lifecycle.emit('publish', { collection, id, actor, doc: after })
  } else if (wasPublished) {
    lifecycle.emit('unpublish', { collection, id, actor, doc: after })
  }
}

// --- Reads -------------------------------------------------------------------

export interface DocSummary {
  id: string
  collection: string
  title: string
  published: boolean
  pending: boolean
  publishAt?: string
  scheduled?: boolean
  locale?: string
  translationOf?: string
  revision?: number
  updatedAt?: string
  /** Values of the requested list columns (scalars and string lists only). */
  values?: Record<string, JsonValue>
}

function columnValues(
  doc: Record<string, unknown>,
  columns: ReadonlyArray<string> | undefined,
): { values?: Record<string, JsonValue> } {
  if (!columns?.length) return {}
  const values: Record<string, JsonValue> = {}
  for (const name of columns) {
    const v = doc[name]
    if (
      typeof v === 'string' ||
      typeof v === 'number' ||
      typeof v === 'boolean' ||
      (Array.isArray(v) && v.every((x) => typeof x === 'string'))
    ) {
      values[name] = v as JsonValue
    }
  }
  return { values }
}

export function listCollectionsMeta() {
  return Object.values(collections()).map((c) => ({
    name: c.name,
    label: c.label,
    fields: c.fields,
    ...(isCollectionReadOnly(c) ? { readOnly: true } : {}),
  }))
}

function summarize(
  row: IndexedDocumentRecord,
  columns?: ReadonlyArray<string>,
): DocSummary {
  const translationOf = row.doc.translationOf
  const revision = row.doc._revision
  return {
    id: row.id,
    collection: row.collection,
    title: row.title,
    published: row.published,
    pending: false,
    ...(row.publishAt
      ? { publishAt: row.publishAt, scheduled: !row.published }
      : {}),
    locale: row.locale,
    ...(typeof translationOf === 'string' && translationOf
      ? { translationOf }
      : {}),
    ...(typeof revision === 'number' ? { revision } : {}),
    updatedAt: row.updatedAt,
    ...columnValues(row.doc, columns),
  }
}

export type DocStatus = 'published' | 'draft' | 'scheduled'

export interface DocumentSummaryQuery {
  collection: string
  locale?: string
  search?: string
  status?: DocStatus | 'all'
  sort?: { field: string; dir?: 'asc' | 'desc' }
  limit?: number
  offset?: number
  /** Field names whose values to include in each summary's `values`. */
  columns?: Array<string>
}

/**
 * Paginated document summaries for one collection — the admin list view.
 * Pending creates (agent drafts not yet approved) are listed first on page 1.
 */
export async function queryDocumentSummaries(
  q: DocumentSummaryQuery,
): Promise<{ items: Array<DocSummary>; total: number }> {
  const collection = requireCollection(q.collection)
  const storage = await getStorage()
  const where: Array<WhereEq> = []
  if (q.status === 'published') where.push({ field: 'published', value: true })
  if (q.status === 'draft' || q.status === 'scheduled') {
    where.push({ field: 'published', value: false })
  }
  const result = await storage.queryDocuments({
    collections: [collection.name],
    locale: q.locale,
    search: q.search,
    where,
    sort: q.sort,
    limit:
      q.status === 'draft' || q.status === 'scheduled' ? undefined : q.limit,
    offset:
      q.status === 'draft' || q.status === 'scheduled' ? undefined : q.offset,
  })
  const columns = q.columns?.filter((name) =>
    collection.fields.some((f) => f.name === name),
  )
  let items = result.items.map((row) => summarize(row, columns))
  let total = result.total
  if (q.status === 'draft' || q.status === 'scheduled') {
    items = items.filter((s) =>
      q.status === 'scheduled' ? s.scheduled : !s.scheduled,
    )
    total = items.length
    const offset = Math.max(0, q.offset ?? 0)
    items =
      typeof q.limit === 'number'
        ? items.slice(offset, offset + q.limit)
        : items.slice(offset)
  }
  if ((q.offset ?? 0) === 0 && (q.status ?? 'all') !== 'published') {
    const pendingCreates = await pendingCreateSummaries(
      storage,
      collection,
      q.locale,
      q.search,
      columns,
    )
    items = [...pendingCreates, ...items]
    total += pendingCreates.length
  }
  return { items, total }
}

async function pendingCreateSummaries(
  storage: StorageOps,
  collection: Collection,
  locale?: string,
  search?: string,
  columns?: ReadonlyArray<string>,
): Promise<Array<DocSummary>> {
  const rows = await storage.listPendingCreates(collection.name, locale)
  const needle = search?.trim().toLowerCase()
  return rows
    .map((p): DocSummary => {
      const after = p.after as Record<string, unknown>
      return {
        id: p.docId,
        collection: collection.name,
        title: String(after[collection.titleField] ?? p.docId),
        published: Boolean(after.published),
        pending: true,
        ...(typeof after.locale === 'string' ? { locale: after.locale } : {}),
        ...columnValues(after, columns),
      }
    })
    .filter(
      (s) =>
        !needle ||
        s.title.toLowerCase().includes(needle) ||
        s.id.toLowerCase().includes(needle),
    )
}

/** All document summaries (optionally one collection / locale), including pending creates. */
export async function listDocuments(
  collectionName?: string,
  options?: {
    locale?: string
    limit?: number
    offset?: number
    /** Restrict an all-collections listing to these collections. */
    collections?: Array<string>
  },
): Promise<Array<DocSummary>> {
  const names = collectionName
    ? [collectionName]
    : (options?.collections ?? Object.keys(collections()))
  const out: Array<DocSummary> = []
  for (const name of names) {
    if (!collections()[name]) continue
    const { items } = await queryDocumentSummaries({
      collection: name,
      locale: options?.locale,
      limit: options?.limit,
      offset: options?.offset,
    })
    // Committed docs first, then pending creates (historical order).
    out.push(
      ...items.filter((i) => !i.pending),
      ...items.filter((i) => i.pending),
    )
  }
  return out
}

export async function readDocument(
  collectionName: string,
  id: string,
): Promise<Doc | null> {
  const storage = await getStorage()
  const row = await storage.getDocument(collectionName, id)
  if (!row) return null
  return applyAfterRead(collectionName, id, row.doc)
}

/**
 * Read a document, overlaying any staged create/update so agents, drafts, and
 * previews see the latest uncommitted version.
 */
export async function readDocumentWithPending(
  collectionName: string,
  id: string,
): Promise<{
  doc: Doc | null
  isPending: boolean
  pendingId?: string
  pendingSource?: PendingSource
  /** Whether the committed (live) version is published. */
  livePublished: boolean
}> {
  const storage = await getStorage()
  const [pending, live] = await Promise.all([
    storage.getPendingFor(collectionName, id),
    storage.getDocument(collectionName, id),
  ])
  const livePublished = live?.published ?? false
  if (pending && (pending.type === 'create' || pending.type === 'update')) {
    const doc = await applyAfterRead(collectionName, id, pending.after)
    return {
      doc,
      isPending: true,
      pendingId: pending.id,
      pendingSource: pending.source,
      livePublished,
    }
  }
  return {
    doc: live ? await applyAfterRead(collectionName, id, live.doc) : null,
    isPending: false,
    livePublished,
  }
}

/**
 * Resolve every `relation` field on a document into its target `Doc` (or
 * `Array<Doc>` for `many: true`), keyed by field name. One query per field.
 */
export async function populateRelations(
  collectionName: string,
  doc: Doc,
  options?: { publishedOnly?: boolean },
): Promise<Record<string, Doc | Array<Doc> | null>> {
  const collection = collections()[collectionName]
  if (!collection) return {}
  const storage = await getStorage()
  const resolved: Record<string, Doc | Array<Doc> | null> = {}
  for (const field of collection.fields) {
    if (field.type !== 'relation' || !field.collection) continue
    const raw = doc[field.name]
    const ids = field.many
      ? (Array.isArray(raw) ? raw.map(String) : []).filter(Boolean)
      : typeof raw === 'string' && raw
        ? [raw]
        : []
    const rows = await storage.getDocuments(field.collection, ids)
    const docs: Array<Doc> = []
    for (const row of rows) {
      if (options?.publishedOnly && !row.published) continue
      docs.push(await applyAfterRead(field.collection, row.id, row.doc))
    }
    resolved[field.name] = field.many ? docs : (docs[0] ?? null)
  }
  return resolved
}

/** The single document of an `isSingleton` collection. */
export async function readSingleton(
  collectionName: string,
  options?: { publishedOnly?: boolean },
): Promise<{ id: string; doc: Doc } | null> {
  if (!collections()[collectionName]) return null
  const storage = await getStorage()
  const direct = await storage.getDocument(collectionName, collectionName)
  const row =
    direct ??
    (
      await storage.queryDocuments({
        collections: [collectionName],
        publishedOnly: options?.publishedOnly,
        limit: 1,
      })
    ).items[0]
  if (!row) return null
  if (options?.publishedOnly && !row.published) return null
  const doc = await applyAfterRead(collectionName, row.id, row.doc)
  if (options?.publishedOnly && !doc.published) return null
  return { id: row.id, doc }
}

/** Read by id, or by the collection's slug field (leading slashes ignored). */
export async function readDocumentBySlug(
  collectionName: string,
  slugOrId: string,
  options?: { publishedOnly?: boolean; populate?: boolean },
): Promise<{
  id: string
  doc: Doc
  relations?: Record<string, Doc | Array<Doc> | null>
} | null> {
  const storage = await getStorage()
  const withRelations = async (id: string, doc: Doc) => ({
    id,
    doc,
    ...(options?.populate
      ? {
          relations: await populateRelations(collectionName, doc, {
            publishedOnly: options.publishedOnly,
          }),
        }
      : {}),
  })
  // An id match wins (and an unpublished id match under publishedOnly
  // returns null rather than falling through to slug matches).
  const direct = await storage.getDocument(collectionName, slugOrId)
  if (direct) {
    if (options?.publishedOnly && !direct.published) return null
    return withRelations(
      slugOrId,
      await applyAfterRead(collectionName, slugOrId, direct.doc),
    )
  }
  for (const row of await storage.findDocumentsBySlug(
    collectionName,
    slugOrId,
  )) {
    if (options?.publishedOnly && !row.published) continue
    const doc = await applyAfterRead(collectionName, row.id, row.doc)
    if (options?.publishedOnly && !doc.published) continue
    return withRelations(row.id, doc)
  }
  return null
}

/**
 * Find a document by id/slug across collections, trying `preferred`
 * collections first. Used by the public `/p/:id` and `/post/:id` routes.
 */
export async function findDocumentBySlug(
  slugOrId: string,
  options?: { preferred?: Array<string>; publishedOnly?: boolean },
): Promise<{ collection: string; id: string; doc: Doc } | null> {
  const preferred = (options?.preferred ?? []).filter((c) => collections()[c])
  const order = [
    ...preferred,
    ...Object.keys(collections()).filter((c) => !preferred.includes(c)),
  ]
  for (const collection of order) {
    const found = await readDocumentBySlug(collection, slugOrId, {
      publishedOnly: options?.publishedOnly,
    })
    if (found) return { collection, ...found }
  }
  return null
}

/** Published documents grouped by collection and id. Prefer `queryDocuments` for large sites. */
export async function listPublicDocuments(
  collectionName?: string,
): Promise<Record<string, Record<string, Doc>>> {
  const storage = await getStorage()
  const names = collectionName ? [collectionName] : Object.keys(collections())
  const out: Record<string, Record<string, Doc>> = {}
  for (const col of names) {
    if (!collections()[col]) continue
    const { items } = await storage.queryDocuments({
      collections: [col],
      publishedOnly: true,
    })
    out[col] = {}
    for (const row of items) {
      out[col][row.id] = await applyAfterRead(col, row.id, row.doc)
    }
  }
  return out
}

export interface QueryDocumentsOptions {
  collection?: string
  /** Restrict a cross-collection query to these collections. */
  collections?: Array<string>
  query?: string
  locale?: string
  publishedOnly?: boolean
  populate?: boolean
  where?: Record<string, unknown>
  sort?: { field: string; dir?: 'asc' | 'desc' }
  limit?: number
  offset?: number
}

export interface QueryDocumentsResult {
  items: Array<{
    id: string
    collection: string
    title: string
    doc: Doc
    published: boolean
    relations?: Record<string, Doc | Array<Doc> | null>
  }>
  total: number
}

const SAFE_SQL_FIELD = /^[A-Za-z_][A-Za-z0-9_]*$/
const RESERVED_FIELDS = new Set(['id', 'published', 'locale', 'slug'])

function isScalar(value: unknown): value is string | number | boolean {
  const t = typeof value
  return t === 'string' || t === 'number' || t === 'boolean'
}

/**
 * Split a `where` object into storage-pushable equality filters and JS
 * post-filters (unknown fields / non-scalar values keep strict-equality
 * semantics exactly).
 */
function splitWhere(
  collectionNames: Array<string>,
  where: Record<string, unknown> | undefined,
): { pushable: Array<WhereEq>; js: Array<[string, unknown]> } {
  const pushable: Array<WhereEq> = []
  const js: Array<[string, unknown]> = []
  if (!where) return { pushable, js }
  const fieldSets = collectionNames.map(
    (c) => new Set(collections()[c]?.fields.map((f) => f.name) ?? []),
  )
  for (const [field, value] of Object.entries(where)) {
    const known =
      RESERVED_FIELDS.has(field) || fieldSets.every((s) => s.has(field))
    if (SAFE_SQL_FIELD.test(field) && isScalar(value) && known) {
      const scalar = collectionNames.every((c) =>
        isScalarField(collections()[c]?.fields.find((f) => f.name === field)),
      )
      pushable.push({ field, value, ...(scalar ? { scalar } : {}) })
    } else {
      js.push([field, value])
    }
  }
  return { pushable, js }
}

function matchesJs(doc: Doc, filters: Array<[string, unknown]>): boolean {
  for (const [key, expected] of filters) {
    const actual = (doc as Record<string, unknown>)[key]
    if (Array.isArray(actual)) {
      if (!actual.includes(expected as never)) return false
    } else if (actual !== expected) {
      return false
    }
  }
  return true
}

/** Query, filter, search, sort, and paginate documents across one or all collections. */
export async function queryDocuments(
  options?: QueryDocumentsOptions,
): Promise<QueryDocumentsResult> {
  const storage = await getStorage()
  const names = (
    options?.collection
      ? [options.collection]
      : (options?.collections ?? Object.keys(collections()))
  ).filter((c) => collections()[c])
  if (names.length === 0) return { items: [], total: 0 }
  const { pushable, js } = splitWhere(names, options?.where)
  const sortField = options?.sort?.field
  if (sortField && !SAFE_SQL_FIELD.test(sortField)) {
    throw new CmsError(`Invalid sort field: ${sortField}`, 'BAD_REQUEST')
  }
  const paginateInStorage = js.length === 0
  const result = await storage.queryDocuments({
    collections: names,
    publishedOnly: options?.publishedOnly,
    locale: options?.locale,
    search: options?.query,
    where: pushable,
    sort: options?.sort,
    ...(paginateInStorage
      ? { limit: options?.limit, offset: options?.offset }
      : {}),
  })

  const items: QueryDocumentsResult['items'] = []
  for (const row of result.items) {
    const doc = await applyAfterRead(row.collection, row.id, row.doc)
    if (!matchesJs(doc, js)) continue
    items.push({
      id: row.id,
      collection: row.collection,
      title: row.title,
      doc,
      published: row.published,
    })
  }

  let page = items
  let total = result.total
  if (!paginateInStorage) {
    total = items.length
    const offset = Math.max(0, options?.offset ?? 0)
    page =
      typeof options?.limit === 'number' && options.limit >= 0
        ? items.slice(offset, offset + options.limit)
        : items.slice(offset)
  }
  if (options?.populate) {
    for (const item of page) {
      item.relations = await populateRelations(item.collection, item.doc, {
        publishedOnly: options.publishedOnly,
      })
    }
  }
  return { items: page, total }
}

/** Recompute every document's denormalized index columns (after config changes). */
export async function reindexDocuments(): Promise<number> {
  const storage = await getStorage()
  let count = 0
  for (const name of Object.keys(collections())) {
    if (isCollectionReadOnly(name)) continue
    const { items } = await storage.queryDocuments({ collections: [name] })
    await storage.transaction(async (tx) => {
      for (const row of items) {
        await tx.putDocument(
          {
            collection: name,
            id: row.id,
            doc: row.doc,
            updatedAt: row.updatedAt,
          },
          denormalize(name, row.id, row.doc),
        )
        count++
      }
    })
  }
  return count
}

// --- Writes ------------------------------------------------------------------

export interface StageWriteArgs {
  collection: string
  docId: string
  type: WriteType
  doc: Record<string, unknown>
  actor: string
  instruction?: string
  source?: PendingSource
}

/**
 * Validate and stage a write in the review queue. Nothing touches committed
 * documents until someone approves. A second staged write for the same
 * document coalesces into the existing pending entry.
 */
export async function stageWrite(args: StageWriteArgs): Promise<Pending> {
  const collection = requireWritableCollection(args.collection)
  const storage = await getStorage()
  const beforeRow = await storage.getDocument(args.collection, args.docId)
  const before = beforeRow
    ? await applyAfterRead(args.collection, args.docId, beforeRow.doc)
    : null
  const existing = await storage.getPendingFor(args.collection, args.docId)

  let type: WriteType
  let after: Doc
  if (args.type === 'delete') {
    if (!before && !existing) {
      throw new CmsError(
        `No ${args.collection} document with id "${args.docId}".`,
        'NOT_FOUND',
      )
    }
    type = 'delete'
    after = before ?? existing?.after ?? {}
  } else {
    if (!before) await assertSingletonSlot(storage, collection, args.docId)
    type = before ? 'update' : 'create'
    after = validate(
      collection,
      await runBeforeValidate(
        collection,
        { ...emptyDoc(collection), ...args.doc },
        args.docId,
        type,
        args.actor,
      ),
    )
    await checkFieldRules(storage, collection, args.docId, after)
  }

  const baseRevision =
    typeof beforeRow?.doc._revision === 'number'
      ? beforeRow.doc._revision
      : undefined
  const pending: Pending = {
    id: existing?.id ?? randomUUID(),
    collection: args.collection,
    docId: args.docId,
    type,
    before: existing ? (existing.before ?? before) : before,
    after,
    actor: args.actor,
    instruction: args.instruction,
    createdAt: new Date().toISOString(),
    source: args.source ?? existing?.source ?? 'agent',
    baseRevision: existing?.baseRevision ?? baseRevision,
  }
  await storage.putPending(pending)
  return pending
}

export async function listPending(options?: {
  limit?: number
  offset?: number
}): Promise<Array<Pending>> {
  const storage = await getStorage()
  return storage.listPending(options)
}

export async function getPending(pendingId: string): Promise<Pending | null> {
  const storage = await getStorage()
  return storage.getPending(pendingId)
}

export interface ApproveOptions {
  publish?: boolean
  /** Who approved (recorded on the audit entry). Defaults to the proposer. */
  approver?: string
}

/** Commit a staged change: writes the document, a revision, and an audit entry. */
export async function approve(
  pendingId: string,
  options?: ApproveOptions,
): Promise<Pending> {
  const storage = await getStorage()
  const pending = await storage.getPending(pendingId)
  if (!pending) {
    throw new CmsError(`Unknown pending change: ${pendingId}`, 'NOT_FOUND')
  }
  const collection = collections()[pending.collection]
  const now = new Date().toISOString()
  const auditActor = options?.approver
    ? `${pending.actor} (approved by ${options.approver})`
    : pending.actor

  if (pending.type === 'delete') {
    await collection?.hooks?.beforeDelete?.({
      id: pending.docId,
      actor: pending.actor,
    })
    await storage.transaction(async (tx) => {
      const revision =
        (await tx.maxRevision(pending.collection, pending.docId)) + 1
      await tx.deleteDocument(pending.collection, pending.docId)
      await tx.deletePending(pendingId)
      await recordRevision(tx, {
        collection: pending.collection,
        docId: pending.docId,
        revision,
        doc: {
          ...(pending.before ?? pending.after),
          _deleted: true,
          _revision: revision,
          _updatedAt: now,
        },
        actor: pending.actor,
        summary: pending.instruction ?? `Approved delete from ${pending.actor}`,
        at: now,
      })
      await recordAudit(tx, {
        id: pending.id,
        collection: pending.collection,
        docId: pending.docId,
        type: 'delete',
        actor: auditActor,
        decision: 'approved',
        at: now,
      })
    })
    await collection?.hooks?.afterDelete?.({
      id: pending.docId,
      actor: pending.actor,
    })
    lifecycle.emit('delete', {
      collection: pending.collection,
      id: pending.docId,
      actor: pending.actor,
    })
    return pending
  }

  const existingRow = await storage.getDocument(
    pending.collection,
    pending.docId,
  )
  const operation: 'create' | 'update' = existingRow ? 'update' : 'create'
  let doc: Doc = {
    ...pending.after,
    ...(typeof options?.publish === 'boolean'
      ? { published: options.publish }
      : {}),
  }
  const hooked = await collection?.hooks?.beforeChange?.({
    doc,
    id: pending.docId,
    operation,
    actor: pending.actor,
  })
  if (hooked && typeof hooked === 'object') doc = { ...doc, ...hooked }
  if (collection) {
    await checkFieldRules(storage, collection, pending.docId, doc)
  }

  const committed = await storage.transaction(async (tx) => {
    const revision =
      (await tx.maxRevision(pending.collection, pending.docId)) + 1
    const final: Doc = { ...doc, _revision: revision, _updatedAt: now }
    await writeDocument(tx, pending.collection, pending.docId, final, now)
    await tx.deletePending(pendingId)
    await recordRevision(tx, {
      collection: pending.collection,
      docId: pending.docId,
      revision,
      doc: final,
      actor: pending.actor,
      summary:
        pending.instruction ?? `Approved ${pending.type} from ${pending.actor}`,
      at: now,
    })
    await recordAudit(tx, {
      id: pending.id,
      collection: pending.collection,
      docId: pending.docId,
      type: pending.type,
      actor: auditActor,
      decision: 'approved',
      at: now,
    })
    return final
  })
  await collection?.hooks?.afterChange?.({
    doc: committed,
    id: pending.docId,
    operation,
    actor: pending.actor,
  })
  emitCommit(
    pending.collection,
    pending.docId,
    pending.actor,
    existingRow?.doc ?? null,
    committed,
  )
  return { ...pending, after: committed }
}

/**
 * Save changes to a published document without touching the live version.
 * The draft is a pending change with source `draft`; publish it by
 * committing (`commitDocument`), or throw it away with `discardDraft`.
 */
export async function saveDraft(
  collectionName: string,
  id: string,
  doc: Record<string, unknown>,
  options?: { actor?: string; expectedRevision?: number; summary?: string },
): Promise<Pending> {
  const live = await readDocument(collectionName, id)
  assertExpectedRevision(live, options?.expectedRevision)
  return stageWrite({
    collection: collectionName,
    docId: id,
    type: live ? 'update' : 'create',
    doc,
    actor: options?.actor ?? 'human',
    source: 'draft',
    instruction: options?.summary,
  })
}

/** Throw away a document's draft. Returns false when there is none. */
export async function discardDraft(
  collectionName: string,
  id: string,
  options?: { actor?: string },
): Promise<boolean> {
  const storage = await getStorage()
  const pending = await storage.getPendingFor(collectionName, id)
  if (!pending || pending.source !== 'draft') return false
  await reject(pending.id, { rejecter: options?.actor })
  return true
}

export async function reject(
  pendingId: string,
  options?: { rejecter?: string },
): Promise<Pending> {
  const storage = await getStorage()
  const pending = await storage.getPending(pendingId)
  if (!pending) {
    throw new CmsError(`Unknown pending change: ${pendingId}`, 'NOT_FOUND')
  }
  const now = new Date().toISOString()
  await storage.transaction(async (tx) => {
    await tx.deletePending(pendingId)
    await recordAudit(tx, {
      id: pending.id,
      collection: pending.collection,
      docId: pending.docId,
      type: pending.type,
      actor: options?.rejecter
        ? `${pending.actor} (rejected by ${options.rejecter})`
        : pending.actor,
      decision: 'rejected',
      at: now,
    })
  })
  return pending
}

export interface CommitOptions {
  actor?: string
  summary?: string
  /**
   * Optimistic concurrency: the `_revision` the caller last saw. If the
   * stored document has moved on, the commit fails with a `CONFLICT` error.
   */
  expectedRevision?: number
}

/**
 * Commit directly, bypassing the review queue (human editor, revision
 * restore). A draft of this document (pending, source `draft`) is folded in:
 * committing it is how a draft gets published.
 */
export async function commitDocument(
  collectionName: string,
  id: string,
  doc: Record<string, unknown>,
  options?: CommitOptions,
): Promise<Doc> {
  const collection = requireWritableCollection(collectionName)
  const storage = await getStorage()
  const existingRow = await storage.getDocument(collectionName, id)
  const existing = existingRow?.doc ?? null
  if (!existing) await assertSingletonSlot(storage, collection, id)
  assertExpectedRevision(existing, options?.expectedRevision)

  const merged = {
    ...emptyDoc(collection),
    ...(existing
      ? {
          publishAt: existing.publishAt,
          locale: existing.locale,
          translationOf: existing.translationOf,
          translations: existing.translations,
        }
      : {}),
    ...doc,
  }
  const actor = options?.actor ?? 'human'
  const operation: 'create' | 'update' = existing ? 'update' : 'create'
  const parsed = validate(
    collection,
    await runBeforeValidate(collection, merged, id, operation, actor),
  )
  await checkFieldRules(storage, collection, id, parsed)
  let next: Doc = parsed
  const hooked = await collection.hooks?.beforeChange?.({
    doc: next,
    id,
    operation,
    actor,
  })
  if (hooked && typeof hooked === 'object') next = { ...next, ...hooked }

  const now = new Date().toISOString()
  const committed = await storage.transaction(async (tx) => {
    if (options?.expectedRevision !== undefined) {
      const current = await tx.getDocument(collectionName, id)
      assertExpectedRevision(current?.doc ?? null, options.expectedRevision)
    }
    const revision = (await tx.maxRevision(collectionName, id)) + 1
    const final: Doc = { ...next, _revision: revision, _updatedAt: now }
    await writeDocument(tx, collectionName, id, final, now)
    const draft = await tx.getPendingFor(collectionName, id)
    if (draft?.source === 'draft') await tx.deletePending(draft.id)
    await recordRevision(tx, {
      collection: collectionName,
      docId: id,
      revision,
      doc: final,
      actor,
      summary:
        options?.summary ?? (existing ? 'Edited document' : 'Created document'),
      at: now,
    })
    return final
  })
  await collection.hooks?.afterChange?.({
    doc: committed,
    id,
    operation,
    actor,
  })
  emitCommit(collectionName, id, actor, existing, committed)
  return committed
}

function assertExpectedRevision(
  current: Doc | null,
  expected: number | undefined,
): void {
  if (expected === undefined) return
  const actual = typeof current?._revision === 'number' ? current._revision : 0
  if (actual !== expected) {
    throw new CmsError(
      `This document was changed by someone else (now at revision ${actual}, you edited revision ${expected}). Reload to see the latest version.`,
      'CONFLICT',
      { expectedRevision: expected, actualRevision: actual },
    )
  }
}

export interface DeleteOptions {
  actor?: string
  stage?: boolean
  instruction?: string
  /** Delete even when other documents still reference this one. */
  force?: boolean
}

/**
 * Delete a document. With `stage: true` a `'delete'` change goes to the
 * review queue; otherwise it is deleted now with a revision + audit entry.
 * Refuses (CONFLICT) while other documents reference it unless `force`.
 */
export async function deleteDocument(
  collectionName: string,
  id: string,
  options?: DeleteOptions,
): Promise<boolean | Pending> {
  const collection = requireWritableCollection(collectionName)
  if (options?.stage) {
    const existing = await readDocument(collectionName, id)
    return stageWrite({
      collection: collectionName,
      docId: id,
      type: 'delete',
      doc: existing ?? {},
      actor: options.actor ?? 'agent',
      instruction: options.instruction ?? 'Delete document',
    })
  }
  const storage = await getStorage()
  const existingRow = await storage.getDocument(collectionName, id)
  const pendingRow = await storage.getPendingFor(collectionName, id)
  if (!existingRow && !pendingRow) return false
  if (existingRow && !options?.force) {
    const refs = await findReferences(collectionName, id)
    if (refs.length > 0) {
      throw new CmsError(
        `Cannot delete ${collectionName}/${id}: referenced by ${refs
          .slice(0, 5)
          .map((r) => `${r.collection}/${r.id}`)
          .join(
            ', ',
          )}${refs.length > 5 ? ` and ${refs.length - 5} more` : ''}.`,
        'CONFLICT',
        { references: refs },
      )
    }
  }

  const actor = options?.actor ?? 'human'
  const now = new Date().toISOString()
  await collection.hooks?.beforeDelete?.({ id, actor })
  await storage.transaction(async (tx) => {
    const revision = (await tx.maxRevision(collectionName, id)) + 1
    await tx.deleteDocument(collectionName, id)
    await tx.deletePendingFor(collectionName, id)
    await recordRevision(tx, {
      collection: collectionName,
      docId: id,
      revision,
      doc: {
        ...(existingRow?.doc ?? pendingRow?.after ?? {}),
        _deleted: true,
        _revision: revision,
        _updatedAt: now,
      },
      actor,
      summary: options?.instruction ?? 'Deleted document',
      at: now,
    })
    await recordAudit(tx, {
      collection: collectionName,
      docId: id,
      type: 'delete',
      actor,
      decision: 'approved',
      at: now,
    })
  })
  await collection.hooks?.afterDelete?.({ id, actor })
  lifecycle.emit('delete', { collection: collectionName, id, actor })
  return true
}

export interface DocumentReference {
  collection: string
  id: string
  title: string
  field: string
}

/** Documents whose `relation` fields point at `collection/id`. */
export async function findReferences(
  collectionName: string,
  id: string,
): Promise<Array<DocumentReference>> {
  const storage = await getStorage()
  const out: Array<DocumentReference> = []
  for (const source of Object.values(collections())) {
    for (const field of source.fields) {
      if (field.type !== 'relation' || field.collection !== collectionName) {
        continue
      }
      const { items } = await storage.queryDocuments({
        collections: [source.name],
        where: [{ field: field.name, value: id }],
      })
      for (const row of items) {
        if (source.name === collectionName && row.id === id) continue
        out.push({
          collection: source.name,
          id: row.id,
          title: row.title,
          field: field.name,
        })
      }
    }
  }
  return out
}

/** Unpublish (`published: false`, schedule cleared), staged or immediate. */
export async function unpublishDocument(
  collectionName: string,
  id: string,
  options?: { actor?: string; stage?: boolean; instruction?: string },
): Promise<Doc | Pending> {
  const existing =
    (await readDocument(collectionName, id)) ??
    (await readDocumentWithPending(collectionName, id)).doc
  if (!existing) {
    throw new CmsError(
      `No ${collectionName} document with id "${id}".`,
      'NOT_FOUND',
    )
  }
  const next: Record<string, unknown> = {
    ...existing,
    published: false,
    publishAt: undefined,
  }
  const instruction = options?.instruction ?? 'Unpublish document'
  if (options?.stage) {
    return stageWrite({
      collection: collectionName,
      docId: id,
      type: 'update',
      doc: next,
      actor: options.actor ?? 'agent',
      instruction,
    })
  }
  return commitDocument(collectionName, id, next, {
    actor: options?.actor ?? 'human',
    summary: instruction,
  })
}

export async function listAudit(options?: {
  limit?: number
  offset?: number
}): Promise<Array<AuditEntry>> {
  const storage = await getStorage()
  return storage.listAudit({
    limit: options?.limit ?? 50,
    offset: options?.offset,
  })
}

// --- Revisions, scheduling & localization ------------------------------------

/** Revision history, newest first. */
export async function listRevisions(
  collectionName: string,
  docId: string,
): Promise<Array<Revision>> {
  const storage = await getStorage()
  return storage.listRevisions(collectionName, docId)
}

/** Restore a revision (by id or number), staged or as a new revision. */
export async function restoreRevision(
  collectionName: string,
  docId: string,
  revisionIdOrNumber: string | number,
  options?: { actor?: string; stage?: boolean },
): Promise<Doc | Pending> {
  const revisions = await listRevisions(collectionName, docId)
  const numeric =
    typeof revisionIdOrNumber === 'number'
      ? revisionIdOrNumber
      : /^v?\d+$/.test(revisionIdOrNumber)
        ? Number(revisionIdOrNumber.replace(/^v/, ''))
        : null
  const target = revisions.find(
    (r) =>
      r.id === revisionIdOrNumber ||
      (numeric !== null && r.revision === numeric),
  )
  if (!target) {
    throw new CmsError(
      `No revision "${String(revisionIdOrNumber)}" found for ${collectionName}/${docId}.`,
      'NOT_FOUND',
    )
  }
  const { _deleted: _d, _revision: _r, _updatedAt: _u, ...doc } = target.doc
  const summary = `Restored from revision #${target.revision}`
  if (options?.stage) {
    return stageWrite({
      collection: collectionName,
      docId,
      type: 'update',
      doc,
      actor: options.actor ?? 'agent',
      instruction: summary,
    })
  }
  return commitDocument(collectionName, docId, doc, {
    actor: options?.actor ?? 'human',
    summary,
  })
}

/** Set (or clear with `null`/`""`) a document's `publishAt` schedule. */
export async function scheduleDocument(
  collectionName: string,
  docId: string,
  publishAt: string | null,
  options?: { actor?: string; stage?: boolean },
): Promise<Doc | Pending> {
  const existing = await readDocument(collectionName, docId)
  if (!existing) {
    throw new CmsError(
      `No ${collectionName} document with id "${docId}".`,
      'NOT_FOUND',
    )
  }
  const clean = publishAt && publishAt.trim() !== '' ? publishAt.trim() : ''
  if (clean && Number.isNaN(Date.parse(clean))) {
    throw new CmsError(`Invalid publishAt datetime: "${clean}"`, 'BAD_REQUEST')
  }
  const isFuture = clean !== '' && clean > new Date().toISOString()
  const next: Record<string, unknown> = {
    ...existing,
    publishAt: clean || undefined,
    ...(isFuture ? { published: false } : {}),
  }
  const instruction = clean
    ? `Schedule publish for ${clean}`
    : 'Clear publish schedule'
  if (options?.stage) {
    return stageWrite({
      collection: collectionName,
      docId,
      type: 'update',
      doc: next,
      actor: options.actor ?? 'agent',
      instruction,
    })
  }
  return commitDocument(collectionName, docId, next, {
    actor: options?.actor ?? 'human',
    summary: instruction,
  })
}

/** All locale variants linked to a document (canonical source + translations). */
export async function listTranslations(
  collectionName: string,
  docId: string,
): Promise<Array<TranslationSummary>> {
  const collection = requireCollection(collectionName)
  const storage = await getStorage()
  const current = await readDocument(collectionName, docId)
  if (!current) return []
  const canonicalId =
    typeof current.translationOf === 'string' && current.translationOf
      ? current.translationOf
      : docId
  const canonical = await readDocument(collectionName, canonicalId)

  const summarizeVariant = (
    id: string,
    doc: Doc,
    isCanonical: boolean,
    localeFallback: string,
  ): TranslationSummary => ({
    locale:
      typeof doc.locale === 'string' && doc.locale
        ? doc.locale
        : localeFallback,
    id,
    title: String(doc[collection.titleField] ?? id),
    published: Boolean(doc.published),
    isCanonical,
  })

  const out = new Map<string, TranslationSummary>()
  if (canonical) {
    out.set(canonicalId, summarizeVariant(canonicalId, canonical, true, 'en'))
  }
  const linked = await storage.queryDocuments({
    collections: [collectionName],
    where: [{ field: 'translationOf', value: canonicalId }],
  })
  const mappedIds =
    canonical?.translations &&
    typeof canonical.translations === 'object' &&
    !Array.isArray(canonical.translations)
      ? Object.values(canonical.translations as Record<string, unknown>).filter(
          (v): v is string => typeof v === 'string',
        )
      : []
  const mapped = await storage.getDocuments(collectionName, mappedIds)
  for (const row of [...linked.items, ...mapped]) {
    if (row.id === canonicalId || out.has(row.id)) continue
    const doc = await applyAfterRead(collectionName, row.id, row.doc)
    out.set(row.id, summarizeVariant(row.id, doc, false, row.id))
  }
  return Array.from(out.values())
}
