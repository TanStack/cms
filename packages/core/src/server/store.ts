/**
 * Shared SQLite content store + domain operations for the CMS.
 *
 * Persists to `<dataDir>/cms.db` using Node's built-in `node:sqlite`
 * (`DatabaseSync`) with WAL mode enabled:
 *   - documents: committed content per collection (including scheduling & i18n metadata)
 *   - pending:   agent-proposed writes awaiting human approval (the review gate)
 *   - audit:     immutable log of approved/rejected changes and scheduled publishes
 *   - revisions: full historical revision tree for every committed document change
 *
 * If a legacy `<dataDir>/cms.json` file exists when `<dataDir>/cms.db` is first
 * created, it is automatically imported in a single transaction before falling
 * back to `defineCms({ seed })`.
 *
 * Server-only.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { getCmsConfig } from '../config'
import { emptyDoc, getSlugField, schemaFor } from '../schema'
import type { Doc } from '../schema'

/** Resolve the active data directory, defaulting to `./.data`. */
function resolveDataDir(): string {
  return getCmsConfig().dataDir ?? join(process.cwd(), '.data')
}

/** The SQLite database path: `<dataDir>/cms.db`. */
export function dbFile(): string {
  return join(resolveDataDir(), 'cms.db')
}

/** Legacy JSON store path (`<dataDir>/cms.json`) for one-time auto-import. */
function legacyJsonFile(): string {
  return join(resolveDataDir(), 'cms.json')
}

function collections() {
  return getCmsConfig().collections
}

export type WriteType = 'create' | 'update' | 'delete'

export interface Pending {
  id: string
  collection: string
  docId: string
  type: WriteType
  before: Doc | null
  after: Doc
  actor: string
  instruction?: string
  createdAt: string
}

export interface AuditEntry {
  id: string
  collection: string
  docId: string
  type: WriteType
  actor: string
  decision: 'approved' | 'rejected'
  at: string
}

export interface Revision {
  id: string
  collection: string
  docId: string
  revision: number
  doc: Doc
  actor: string
  summary?: string
  createdAt: string
}

export interface TranslationSummary {
  locale: string
  id: string
  title: string
  published: boolean
  isCanonical: boolean
}

export interface Store {
  documents: Record<string, Record<string, Doc>>
  pending: Record<string, Pending>
  audit: Array<AuditEntry>
}

const dbCache = new Map<string, DatabaseSync>()

/** Close all cached SQLite connections (useful in tests cleaning up temp dirs). */
export function closeStore(): void {
  for (const db of dbCache.values()) {
    try {
      db.close()
    } catch {
      // ignore already-closed handles
    }
  }
  dbCache.clear()
}

function openDb(): DatabaseSync {
  const path = dbFile()
  let db = dbCache.get(path)
  if (!db) {
    mkdirSync(dirname(path), { recursive: true })
    db = new DatabaseSync(path)
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;

      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS documents (
        collection TEXT NOT NULL,
        id TEXT NOT NULL,
        doc TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (collection, id)
      );

      CREATE TABLE IF NOT EXISTS pending (
        id TEXT PRIMARY KEY,
        collection TEXT NOT NULL,
        doc_id TEXT NOT NULL,
        type TEXT NOT NULL,
        before_doc TEXT,
        after_doc TEXT NOT NULL,
        actor TEXT NOT NULL,
        instruction TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit (
        id TEXT PRIMARY KEY,
        collection TEXT NOT NULL,
        doc_id TEXT NOT NULL,
        type TEXT NOT NULL,
        actor TEXT NOT NULL,
        decision TEXT NOT NULL,
        at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS revisions (
        id TEXT PRIMARY KEY,
        collection TEXT NOT NULL,
        doc_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        doc TEXT NOT NULL,
        actor TEXT NOT NULL,
        summary TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_documents_collection
        ON documents (collection);
      CREATE INDEX IF NOT EXISTS idx_pending_lookup
        ON pending (collection, doc_id);
      CREATE INDEX IF NOT EXISTS idx_revisions_lookup
        ON revisions (collection, doc_id, revision DESC);
    `)
    dbCache.set(path, db)
    initializeStoreIfNeeded(db)
  }
  runScheduledPublishingInternal(db)
  return db
}

function initializeStoreIfNeeded(db: DatabaseSync): void {
  const row = db
    .prepare(`SELECT value FROM meta WHERE key = 'seeded'`)
    .get() as { value?: string } | undefined
  if (row?.value === '1') return

  const now = new Date().toISOString()
  let initialDocs: Record<string, Record<string, Doc>> = getCmsConfig().seed
    ?.documents ?? {}
  let initialPending: Record<string, Pending> = {}
  let initialAudit: Array<AuditEntry> = []

  const jsonPath = legacyJsonFile()
  if (existsSync(jsonPath)) {
    try {
      const parsed = JSON.parse(
        readFileSync(jsonPath, 'utf8'),
      ) as Partial<Store>
      if (parsed.documents) initialDocs = parsed.documents
      if (parsed.pending) initialPending = parsed.pending
      if (parsed.audit) initialAudit = parsed.audit
    } catch {
      // Fall back to config seed if legacy JSON is malformed
    }
  }

  db.exec('BEGIN TRANSACTION')
  try {
    const insertDoc = db.prepare(
      `INSERT OR REPLACE INTO documents (collection, id, doc, updated_at) VALUES (?, ?, ?, ?)`,
    )
    const insertRev = db.prepare(
      `INSERT INTO revisions (id, collection, doc_id, revision, doc, actor, summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    for (const [col, docs] of Object.entries(initialDocs)) {
      for (const [id, rawDoc] of Object.entries(docs)) {
        const revNum =
          typeof rawDoc._revision === 'number' ? rawDoc._revision : 1
        const updatedAt =
          typeof rawDoc._updatedAt === 'string' ? rawDoc._updatedAt : now
        const enriched: Doc = {
          ...rawDoc,
          _revision: revNum,
          _updatedAt: updatedAt,
        }
        const serialized = JSON.stringify(enriched)
        insertDoc.run(col, id, serialized, updatedAt)
        insertRev.run(
          randomUUID(),
          col,
          id,
          revNum,
          serialized,
          'seed',
          'Initial revision',
          updatedAt,
        )
      }
    }

    const insertPending = db.prepare(
      `INSERT OR REPLACE INTO pending (id, collection, doc_id, type, before_doc, after_doc, actor, instruction, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    for (const p of Object.values(initialPending)) {
      insertPending.run(
        p.id,
        p.collection,
        p.docId,
        p.type,
        p.before ? JSON.stringify(p.before) : null,
        JSON.stringify(p.after),
        p.actor,
        p.instruction ?? null,
        p.createdAt,
      )
    }

    const insertAudit = db.prepare(
      `INSERT OR REPLACE INTO audit (id, collection, doc_id, type, actor, decision, at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    for (const a of initialAudit) {
      insertAudit.run(
        a.id,
        a.collection,
        a.docId,
        a.type,
        a.actor,
        a.decision,
        a.at,
      )
    }

    db.prepare(
      `INSERT OR REPLACE INTO meta (key, value) VALUES ('seeded', '1')`,
    ).run()
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

/**
 * Check all documents with a `publishAt` timestamp <= `now` that are not yet
 * `published: true`, and automatically publish them with a revision + audit entry.
 */
function runScheduledPublishingInternal(
  db: DatabaseSync,
  nowIso: string = new Date().toISOString(),
): Array<{ collection: string; id: string; publishedAt: string }> {
  const rows = db
    .prepare(
      `SELECT collection, id, doc FROM documents
       WHERE json_extract(doc, '$.publishAt') IS NOT NULL
         AND json_extract(doc, '$.publishAt') != ''
         AND json_extract(doc, '$.publishAt') <= ?
         AND COALESCE(json_extract(doc, '$.published'), 0) = 0`,
    )
    .all(nowIso) as Array<{ collection: string; id: string; doc: string }>

  const published: Array<{
    collection: string
    id: string
    publishedAt: string
  }> = []
  for (const row of rows) {
    const doc = JSON.parse(row.doc) as Doc
    const publishAt = typeof doc.publishAt === 'string' ? doc.publishAt : ''
    if (publishAt && !doc.published && publishAt <= nowIso) {
      const nextRev =
        (typeof doc._revision === 'number' ? doc._revision : 1) + 1
      const updated: Doc = {
        ...doc,
        published: true,
        _revision: nextRev,
        _updatedAt: nowIso,
      }
      const serialized = JSON.stringify(updated)
      db.prepare(
        `UPDATE documents SET doc = ?, updated_at = ? WHERE collection = ? AND id = ?`,
      ).run(serialized, nowIso, row.collection, row.id)
      db.prepare(
        `INSERT INTO revisions (id, collection, doc_id, revision, doc, actor, summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        randomUUID(),
        row.collection,
        row.id,
        nextRev,
        serialized,
        'scheduler',
        `Auto-published on schedule (${publishAt})`,
        nowIso,
      )
      db.prepare(
        `INSERT INTO audit (id, collection, doc_id, type, actor, decision, at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        randomUUID(),
        row.collection,
        row.id,
        'update',
        'scheduler',
        'approved',
        nowIso,
      )
      published.push({
        collection: row.collection,
        id: row.id,
        publishedAt: nowIso,
      })
    }
  }
  return published
}

/**
 * Run scheduled publishing check against `nowIso` (defaults to current time)
 * and return any documents that transitioned from scheduled draft to published.
 */
export function runScheduledPublishing(
  nowIso?: string,
): Array<{ collection: string; id: string; publishedAt: string }> {
  const db = openDb()
  return runScheduledPublishingInternal(db, nowIso)
}

function loadStoreSnapshot(db: DatabaseSync): Store {
  const docRows = db
    .prepare(`SELECT collection, id, doc FROM documents`)
    .all() as Array<{ collection: string; id: string; doc: string }>
  const documents: Record<string, Record<string, Doc>> = {}
  for (const r of docRows) {
    documents[r.collection] ??= {}
    documents[r.collection][r.id] = JSON.parse(r.doc) as Doc
  }

  const pendingRows = db
    .prepare(
      `SELECT id, collection, doc_id, type, before_doc, after_doc, actor, instruction, created_at FROM pending`,
    )
    .all() as Array<{
    id: string
    collection: string
    doc_id: string
    type: WriteType
    before_doc: string | null
    after_doc: string
    actor: string
    instruction: string | null
    created_at: string
  }>
  const pending: Record<string, Pending> = {}
  for (const r of pendingRows) {
    pending[r.id] = {
      id: r.id,
      collection: r.collection,
      docId: r.doc_id,
      type: r.type,
      before: r.before_doc ? (JSON.parse(r.before_doc) as Doc) : null,
      after: JSON.parse(r.after_doc) as Doc,
      actor: r.actor,
      instruction: r.instruction ?? undefined,
      createdAt: r.created_at,
    }
  }

  const auditRows = db
    .prepare(
      `SELECT id, collection, doc_id, type, actor, decision, at FROM audit ORDER BY at DESC, rowid DESC`,
    )
    .all() as Array<{
    id: string
    collection: string
    doc_id: string
    type: WriteType
    actor: string
    decision: 'approved' | 'rejected'
    at: string
  }>
  const audit: Array<AuditEntry> = auditRows.map((r) => ({
    id: r.id,
    collection: r.collection,
    docId: r.doc_id,
    type: r.type,
    actor: r.actor,
    decision: r.decision,
    at: r.at,
  }))

  return { documents, pending, audit }
}

// --- Reads -----------------------------------------------------------------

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
}

export function listCollectionsMeta() {
  return Object.values(collections()).map((c) => ({
    name: c.name,
    label: c.label,
    fields: c.fields,
  }))
}

export function listDocuments(
  collectionName?: string,
  options?: { locale?: string },
): Array<DocSummary> {
  const store = loadStoreSnapshot(openDb())
  const all = collections()
  const names = collectionName ? [collectionName] : Object.keys(all)
  const out: Array<DocSummary> = []
  for (const name of names) {
    const collection = all[name]
    if (!collection) continue
    const docs = store.documents[name] ?? {}
    for (const [id, doc] of Object.entries(docs)) {
      const docLocale = typeof doc.locale === 'string' ? doc.locale : undefined
      if (options?.locale && (docLocale ?? 'en') !== options.locale) continue
      const publishAt =
        typeof doc.publishAt === 'string' && doc.publishAt
          ? doc.publishAt
          : undefined
      out.push({
        id,
        collection: name,
        title: String(doc[collection.titleField] ?? id),
        published: Boolean(doc.published),
        pending: false,
        ...(publishAt ? { publishAt, scheduled: !doc.published } : {}),
        ...(docLocale ? { locale: docLocale } : {}),
        ...(typeof doc.translationOf === 'string' && doc.translationOf
          ? { translationOf: doc.translationOf }
          : {}),
        ...(typeof doc._revision === 'number'
          ? { revision: doc._revision }
          : {}),
      })
    }
    // Surface pending creates so agents and the UI see them as drafts.
    for (const p of Object.values(store.pending)) {
      if (p.collection === name && p.type === 'create' && !docs[p.docId]) {
        const docLocale =
          typeof p.after.locale === 'string' ? p.after.locale : undefined
        if (options?.locale && (docLocale ?? 'en') !== options.locale) continue
        out.push({
          id: p.docId,
          collection: name,
          title: String(p.after[collection.titleField] ?? p.docId),
          published: Boolean(p.after.published),
          pending: true,
          ...(docLocale ? { locale: docLocale } : {}),
        })
      }
    }
  }
  return out
}

export function readDocument(collectionName: string, id: string): Doc | null {
  const db = openDb()
  const row = db
    .prepare(`SELECT doc FROM documents WHERE collection = ? AND id = ?`)
    .get(collectionName, id) as { doc: string } | undefined
  if (!row) return null
  const doc = JSON.parse(row.doc) as Doc
  const collection = collections()[collectionName]
  const hookRes = collection?.hooks?.afterRead?.({ doc, id })
  if (hookRes && typeof hookRes === 'object') {
    return hookRes
  }
  return doc
}

/**
 * Read a document, overlaying any staged create/update in the `pending` table
 * so agents and previews can inspect uncommitted drafts.
 */
export function readDocumentWithPending(
  collectionName: string,
  id: string,
): { doc: Doc | null; isPending: boolean; pendingId?: string } {
  const db = openDb()
  const pendingRow = db
    .prepare(
      `SELECT id, type, after_doc FROM pending WHERE collection = ? AND doc_id = ? ORDER BY created_at DESC LIMIT 1`,
    )
    .get(collectionName, id) as
    | { id: string; type: WriteType; after_doc: string }
    | undefined
  if (
    pendingRow &&
    (pendingRow.type === 'create' || pendingRow.type === 'update')
  ) {
    let doc = JSON.parse(pendingRow.after_doc) as Doc
    const collection = collections()[collectionName]
    const hookRes = collection?.hooks?.afterRead?.({ doc, id })
    if (hookRes && typeof hookRes === 'object') {
      doc = hookRes
    }
    return { doc, isPending: true, pendingId: pendingRow.id }
  }
  const doc = readDocument(collectionName, id)
  return { doc, isPending: false }
}

/**
 * Resolve all `relation` fields on a document into their target `Doc` (or
 * `Array<Doc>` when `many: true`), keyed by the relation field's `name`.
 */
export function populateRelations(
  collectionName: string,
  doc: Doc,
  options?: { publishedOnly?: boolean },
): Record<string, Doc | Array<Doc> | null> {
  const collection = collections()[collectionName]
  if (!collection) return {}
  const resolved: Record<string, Doc | Array<Doc> | null> = {}
  for (const field of collection.fields) {
    if (field.type !== 'relation' || !field.collection) continue
    const targetCol = field.collection
    const rawVal = doc[field.name]
    if (field.many) {
      const ids = Array.isArray(rawVal) ? rawVal.map(String) : []
      const items: Array<Doc> = []
      for (const targetId of ids) {
        if (!targetId) continue
        const targetDoc = readDocument(targetCol, targetId)
        if (!targetDoc) continue
        if (options?.publishedOnly && !targetDoc.published) continue
        items.push(targetDoc)
      }
      resolved[field.name] = items
    } else {
      const targetId = typeof rawVal === 'string' ? rawVal : ''
      if (!targetId) {
        resolved[field.name] = null
        continue
      }
      const targetDoc = readDocument(targetCol, targetId)
      if (!targetDoc || (options?.publishedOnly && !targetDoc.published)) {
        resolved[field.name] = null
      } else {
        resolved[field.name] = targetDoc
      }
    }
  }
  return resolved
}

/**
 * Read the single document of a singleton collection (`isSingleton: true`),
 * looking up by the collection's name first or falling back to its first stored document.
 */
export function readSingleton(
  collectionName: string,
  options?: { publishedOnly?: boolean },
): { id: string; doc: Doc } | null {
  const collection = collections()[collectionName]
  if (!collection) return null
  const direct = readDocument(collectionName, collectionName)
  if (direct) {
    if (options?.publishedOnly && !direct.published) return null
    return { id: collectionName, doc: direct }
  }
  const store = loadStoreSnapshot(openDb())
  const docs = store.documents[collectionName] ?? {}
  const firstEntry = Object.entries(docs)[0]
  if (firstEntry) {
    const [id, rawDoc] = firstEntry
    const doc = readDocument(collectionName, id) ?? rawDoc
    if (options?.publishedOnly && !doc.published) return null
    return { id, doc }
  }
  return null
}

/**
 * Read a document by direct ID or by matching its configured `slugField` (or `slug` field, with or without leading slash).
 */
export function readDocumentBySlug(
  collectionName: string,
  slugOrId: string,
  options?: { publishedOnly?: boolean; populate?: boolean },
): {
  id: string
  doc: Doc
  relations?: Record<string, Doc | Array<Doc> | null>
} | null {
  const collection = collections()[collectionName]
  const slugFieldName =
    (collection ? getSlugField(collection) : undefined) ?? 'slug'
  const direct = readDocument(collectionName, slugOrId)
  if (direct) {
    if (options?.publishedOnly && !direct.published) return null
    return {
      id: slugOrId,
      doc: direct,
      ...(options?.populate
        ? {
            relations: populateRelations(collectionName, direct, {
              publishedOnly: options.publishedOnly,
            }),
          }
        : {}),
    }
  }
  const normalizedTarget = slugOrId.replace(/^\/+/, '')
  const store = loadStoreSnapshot(openDb())
  const docs = store.documents[collectionName] ?? {}
  for (const [id, rawDoc] of Object.entries(docs)) {
    const candidateVal = rawDoc[slugFieldName] ?? rawDoc.slug
    const rawSlug = typeof candidateVal === 'string' ? candidateVal : ''
    if (!rawSlug) continue
    if (
      rawSlug === slugOrId ||
      rawSlug === '/' + slugOrId ||
      rawSlug.replace(/^\/+/, '') === normalizedTarget
    ) {
      const doc = readDocument(collectionName, id) ?? rawDoc
      if (options?.publishedOnly && !doc.published) return null
      return {
        id,
        doc,
        ...(options?.populate
          ? {
              relations: populateRelations(collectionName, doc, {
                publishedOnly: options.publishedOnly,
              }),
            }
          : {}),
      }
    }
  }
  return null
}

/**
 * Return only published documents (`Boolean(doc.published) === true`), grouped by collection and ID.
 */
export function listPublicDocuments(
  collectionName?: string,
): Record<string, Record<string, Doc>> {
  const store = loadStoreSnapshot(openDb())
  const names = collectionName ? [collectionName] : Object.keys(store.documents)
  const out: Record<string, Record<string, Doc>> = {}
  for (const col of names) {
    const docs = store.documents[col] ?? {}
    out[col] = {}
    for (const [id, rawDoc] of Object.entries(docs)) {
      if (Boolean(rawDoc.published) === true) {
        out[col][id] = readDocument(col, id) ?? rawDoc
      }
    }
  }
  return out
}

export interface QueryDocumentsOptions {
  collection?: string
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

/**
 * Query, filter, search, sort, and paginate documents across one or all collections.
 */
export function queryDocuments(
  options?: QueryDocumentsOptions,
): QueryDocumentsResult {
  const store = loadStoreSnapshot(openDb())
  const allCols = collections()
  const colNames = options?.collection
    ? [options.collection]
    : Object.keys(allCols)
  const q = options?.query?.trim().toLowerCase() ?? ''

  const matched: Array<{
    id: string
    collection: string
    title: string
    doc: Doc
    published: boolean
    relations?: Record<string, Doc | Array<Doc> | null>
  }> = []

  for (const colName of colNames) {
    const collection = allCols[colName]
    if (!collection) continue
    const docs = store.documents[colName] ?? {}
    for (const [id, rawDoc] of Object.entries(docs)) {
      const doc = readDocument(colName, id) ?? rawDoc
      const published = Boolean(doc.published)
      if (options?.publishedOnly && !published) continue

      const docLocale =
        typeof doc.locale === 'string' && doc.locale ? doc.locale : 'en'
      if (options?.locale && docLocale !== options.locale) continue

      if (options?.where) {
        let whereOk = true
        for (const [k, expected] of Object.entries(options.where)) {
          const actual = doc[k]
          if (Array.isArray(actual)) {
            if (!actual.includes(expected as any)) {
              whereOk = false
              break
            }
          } else if (actual !== expected) {
            whereOk = false
            break
          }
        }
        if (!whereOk) continue
      }

      const title = String(doc[collection.titleField] ?? id)
      if (q) {
        const haystack = `${id} ${title} ${JSON.stringify(doc)}`.toLowerCase()
        if (!haystack.includes(q)) continue
      }

      matched.push({
        id,
        collection: colName,
        title,
        doc,
        published,
        ...(options?.populate
          ? {
              relations: populateRelations(colName, doc, {
                publishedOnly: options.publishedOnly,
              }),
            }
          : {}),
      })
    }
  }

  if (options?.sort?.field) {
    const field = options.sort.field
    const dir = options.sort.dir === 'desc' ? -1 : 1
    matched.sort((a, b) => {
      const va =
        field === 'id' ? a.id : field === 'title' ? a.title : a.doc[field]
      const vb =
        field === 'id' ? b.id : field === 'title' ? b.title : b.doc[field]
      if (va === vb) return 0
      if (va === undefined || va === null) return 1
      if (vb === undefined || vb === null) return -1
      return (va < vb ? -1 : 1) * dir
    })
  }

  const total = matched.length
  const offset = Math.max(0, options?.offset ?? 0)
  const items =
    typeof options?.limit === 'number' && options.limit >= 0
      ? matched.slice(offset, offset + options.limit)
      : matched.slice(offset)

  return { items, total }
}

export function getStore(): Store {
  return loadStoreSnapshot(openDb())
}

// --- Writes (staged through the review gate) -------------------------------

export class CmsError extends Error {}

function stripUndefined(obj: Record<string, unknown>): Doc {
  const clean: Doc = {}
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) clean[k] = v as Doc[string]
  }
  return clean
}

/**
 * Validate and stage a write. Nothing touches `documents` until a human
 * approves. Returns the pending record (including a before/after for diffing).
 * If a pending write already exists for `(collection, docId)`, coalesces into
 * that existing pending entry rather than creating a conflicting duplicate.
 */
export function stageWrite(args: {
  collection: string
  docId: string
  type: WriteType
  doc: Record<string, unknown>
  actor: string
  instruction?: string
}): Pending {
  const collection = collections()[args.collection]
  if (!collection) throw new CmsError(`Unknown collection: ${args.collection}`)

  const db = openDb()
  const before = readDocument(args.collection, args.docId)
  const existingPending = db
    .prepare(
      `SELECT id, type, before_doc, after_doc FROM pending WHERE collection = ? AND doc_id = ? ORDER BY created_at DESC LIMIT 1`,
    )
    .get(args.collection, args.docId) as
    | {
        id: string
        type: WriteType
        before_doc: string | null
        after_doc: string
      }
    | undefined

  let type: WriteType
  let afterDoc: Doc

  if (args.type === 'delete') {
    if (!before && !existingPending) {
      throw new CmsError(
        `No ${args.collection} document with id "${args.docId}".`,
      )
    }
    type = 'delete'
    afterDoc =
      before ??
      (existingPending ? (JSON.parse(existingPending.after_doc) as Doc) : {})
  } else {
    if (collection.isSingleton && !before) {
      const existingSingleton = db
        .prepare(`SELECT id FROM documents WHERE collection = ? LIMIT 1`)
        .get(args.collection) as { id: string } | undefined
      if (existingSingleton && existingSingleton.id !== args.docId) {
        throw new CmsError(
          `Singleton collection "${args.collection}" only allows a single document (existing id: "${existingSingleton.id}").`,
        )
      }
    }
    const parsed = schemaFor(collection).safeParse({
      ...emptyDoc(collection),
      ...args.doc,
    })
    if (!parsed.success) {
      throw new CmsError(
        `Invalid ${args.collection} document: ${parsed.error.issues
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; ')}`,
      )
    }
    type = before ? 'update' : 'create'
    afterDoc = stripUndefined(parsed.data as Record<string, unknown>)
  }

  const now = new Date().toISOString()

  if (existingPending) {
    const coalescedBefore = existingPending.before_doc
      ? (JSON.parse(existingPending.before_doc) as Doc)
      : before
    const pending: Pending = {
      id: existingPending.id,
      collection: args.collection,
      docId: args.docId,
      type,
      before: coalescedBefore,
      after: afterDoc,
      actor: args.actor,
      instruction: args.instruction,
      createdAt: now,
    }
    db.prepare(
      `UPDATE pending SET type = ?, before_doc = ?, after_doc = ?, actor = ?, instruction = ?, created_at = ? WHERE id = ?`,
    ).run(
      pending.type,
      pending.before ? JSON.stringify(pending.before) : null,
      JSON.stringify(pending.after),
      pending.actor,
      pending.instruction ?? null,
      pending.createdAt,
      pending.id,
    )
    return pending
  }

  const pending: Pending = {
    id: randomUUID(),
    collection: args.collection,
    docId: args.docId,
    type,
    before,
    after: afterDoc,
    actor: args.actor,
    instruction: args.instruction,
    createdAt: now,
  }

  db.prepare(
    `INSERT INTO pending (id, collection, doc_id, type, before_doc, after_doc, actor, instruction, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    pending.id,
    pending.collection,
    pending.docId,
    pending.type,
    pending.before ? JSON.stringify(pending.before) : null,
    JSON.stringify(pending.after),
    pending.actor,
    pending.instruction ?? null,
    pending.createdAt,
  )
  return pending
}

export function listPending(): Array<Pending> {
  const store = loadStoreSnapshot(openDb())
  return Object.values(store.pending).sort((a, b) =>
    a.createdAt < b.createdAt ? 1 : -1,
  )
}

function getNextRevisionNumber(
  db: DatabaseSync,
  collection: string,
  docId: string,
): number {
  const row = db
    .prepare(
      `SELECT MAX(revision) as maxRev FROM revisions WHERE collection = ? AND doc_id = ?`,
    )
    .get(collection, docId) as { maxRev: number | null } | undefined
  return (row?.maxRev ?? 0) + 1
}

export function approve(
  pendingId: string,
  options?: { publish?: boolean },
): Pending {
  const db = openDb()
  const store = loadStoreSnapshot(db)
  const pending = store.pending[pendingId]
  if (!pending) throw new CmsError(`Unknown pending change: ${pendingId}`)

  const collection = collections()[pending.collection]
  const now = new Date().toISOString()
  const nextRev = getNextRevisionNumber(db, pending.collection, pending.docId)

  if (pending.type === 'delete') {
    const deletedDoc: Doc = {
      ...(pending.before ?? pending.after),
      _deleted: true,
      _revision: nextRev,
      _updatedAt: now,
    }
    const serialized = JSON.stringify(deletedDoc)
    db.exec('BEGIN TRANSACTION')
    try {
      collection?.hooks?.beforeDelete?.({
        id: pending.docId,
        actor: pending.actor,
      })
      db.prepare(`DELETE FROM documents WHERE collection = ? AND id = ?`).run(
        pending.collection,
        pending.docId,
      )
      db.prepare(`DELETE FROM pending WHERE id = ?`).run(pendingId)
      db.prepare(
        `INSERT INTO revisions (id, collection, doc_id, revision, doc, actor, summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        randomUUID(),
        pending.collection,
        pending.docId,
        nextRev,
        serialized,
        pending.actor,
        pending.instruction ?? `Approved delete from ${pending.actor}`,
        now,
      )
      db.prepare(
        `INSERT INTO audit (id, collection, doc_id, type, actor, decision, at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        pending.id,
        pending.collection,
        pending.docId,
        'delete',
        pending.actor,
        'approved',
        now,
      )
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
    return pending
  }

  const existing = store.documents[pending.collection]?.[pending.docId]
  const operation: 'create' | 'update' = existing ? 'update' : 'create'
  let committedDoc: Doc = {
    ...pending.after,
    ...(typeof options?.publish === 'boolean'
      ? { published: options.publish }
      : {}),
    _revision: nextRev,
    _updatedAt: now,
  }
  const hookRes = collection?.hooks?.beforeChange?.({
    doc: committedDoc,
    id: pending.docId,
    operation,
    actor: pending.actor,
  })
  if (hookRes && typeof hookRes === 'object') {
    committedDoc = {
      ...committedDoc,
      ...hookRes,
      _revision: nextRev,
      _updatedAt: now,
    }
  }
  const serialized = JSON.stringify(committedDoc)

  db.exec('BEGIN TRANSACTION')
  try {
    db.prepare(
      `INSERT OR REPLACE INTO documents (collection, id, doc, updated_at) VALUES (?, ?, ?, ?)`,
    ).run(pending.collection, pending.docId, serialized, now)

    db.prepare(`DELETE FROM pending WHERE id = ?`).run(pendingId)

    db.prepare(
      `INSERT INTO revisions (id, collection, doc_id, revision, doc, actor, summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      pending.collection,
      pending.docId,
      nextRev,
      serialized,
      pending.actor,
      pending.instruction ?? `Approved ${pending.type} from ${pending.actor}`,
      now,
    )

    db.prepare(
      `INSERT INTO audit (id, collection, doc_id, type, actor, decision, at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      pending.id,
      pending.collection,
      pending.docId,
      pending.type,
      pending.actor,
      'approved',
      now,
    )
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  collection?.hooks?.afterChange?.({
    doc: committedDoc,
    id: pending.docId,
    operation,
    actor: pending.actor,
  })
  return { ...pending, after: committedDoc }
}

export function reject(pendingId: string): Pending {
  const db = openDb()
  const store = loadStoreSnapshot(db)
  const pending = store.pending[pendingId]
  if (!pending) throw new CmsError(`Unknown pending change: ${pendingId}`)

  const now = new Date().toISOString()
  db.exec('BEGIN TRANSACTION')
  try {
    db.prepare(`DELETE FROM pending WHERE id = ?`).run(pendingId)
    db.prepare(
      `INSERT INTO audit (id, collection, doc_id, type, actor, decision, at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      pending.id,
      pending.collection,
      pending.docId,
      pending.type,
      pending.actor,
      'rejected',
      now,
    )
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return pending
}

/** Direct commit, bypassing the queue. Used by the human inline editor and revision restore. */
export function commitDocument(
  collectionName: string,
  id: string,
  doc: Record<string, unknown>,
  options?: { actor?: string; summary?: string },
): Doc {
  const collection = collections()[collectionName]
  if (!collection) throw new CmsError(`Unknown collection: ${collectionName}`)
  const db = openDb()
  const existing = readDocument(collectionName, id)
  if (collection.isSingleton && !existing) {
    const existingSingleton = db
      .prepare(`SELECT id FROM documents WHERE collection = ? LIMIT 1`)
      .get(collectionName) as { id: string } | undefined
    if (existingSingleton && existingSingleton.id !== id) {
      throw new CmsError(
        `Singleton collection "${collectionName}" only allows a single document (existing id: "${existingSingleton.id}").`,
      )
    }
  }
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
  const parsed = stripUndefined(
    schemaFor(collection).parse(merged) as Record<string, unknown>,
  )

  const now = new Date().toISOString()
  const nextRev = getNextRevisionNumber(db, collectionName, id)
  const actor = options?.actor ?? 'human'
  const operation: 'create' | 'update' = existing ? 'update' : 'create'
  let committed: Doc = {
    ...parsed,
    _revision: nextRev,
    _updatedAt: now,
  }
  const hookRes = collection.hooks?.beforeChange?.({
    doc: committed,
    id,
    operation,
    actor,
  })
  if (hookRes && typeof hookRes === 'object') {
    committed = {
      ...committed,
      ...hookRes,
      _revision: nextRev,
      _updatedAt: now,
    }
  }
  const serialized = JSON.stringify(committed)

  db.exec('BEGIN TRANSACTION')
  try {
    db.prepare(
      `INSERT OR REPLACE INTO documents (collection, id, doc, updated_at) VALUES (?, ?, ?, ?)`,
    ).run(collectionName, id, serialized, now)
    db.prepare(
      `INSERT INTO revisions (id, collection, doc_id, revision, doc, actor, summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      collectionName,
      id,
      nextRev,
      serialized,
      actor,
      options?.summary ?? (existing ? 'Edited document' : 'Created document'),
      now,
    )
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  collection.hooks?.afterChange?.({
    doc: committed,
    id,
    operation,
    actor,
  })
  return committed
}

/**
 * Delete a document. When `options.stage` is true, stages a `'delete'` entry in
 * the review queue; otherwise deletes immediately and records a revision + audit entry.
 */
export function deleteDocument(
  collectionName: string,
  id: string,
  options?: { actor?: string; stage?: boolean; instruction?: string },
): boolean | Pending {
  const collection = collections()[collectionName]
  if (!collection) throw new CmsError(`Unknown collection: ${collectionName}`)

  const existing = readDocument(collectionName, id)
  if (options?.stage) {
    return stageWrite({
      collection: collectionName,
      docId: id,
      type: 'delete',
      doc: existing ?? {},
      actor: options.actor ?? 'agent',
      instruction: options.instruction ?? 'Delete document',
    })
  }

  const db = openDb()
  const pendingRow = db
    .prepare(
      `SELECT id, after_doc FROM pending WHERE collection = ? AND doc_id = ? LIMIT 1`,
    )
    .get(collectionName, id) as { id: string; after_doc: string } | undefined
  if (!existing && !pendingRow) {
    return false
  }

  const actor = options?.actor ?? 'human'
  const now = new Date().toISOString()
  const nextRev = getNextRevisionNumber(db, collectionName, id)
  const snapshotDoc: Doc = {
    ...(existing ??
      (pendingRow ? (JSON.parse(pendingRow.after_doc) as Doc) : {})),
    _deleted: true,
    _revision: nextRev,
    _updatedAt: now,
  }
  const serialized = JSON.stringify(snapshotDoc)

  db.exec('BEGIN TRANSACTION')
  try {
    collection.hooks?.beforeDelete?.({ id, actor })
    db.prepare(`DELETE FROM documents WHERE collection = ? AND id = ?`).run(
      collectionName,
      id,
    )
    db.prepare(`DELETE FROM pending WHERE collection = ? AND doc_id = ?`).run(
      collectionName,
      id,
    )
    db.prepare(
      `INSERT INTO revisions (id, collection, doc_id, revision, doc, actor, summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      collectionName,
      id,
      nextRev,
      serialized,
      actor,
      options?.instruction ?? 'Deleted document',
      now,
    )
    db.prepare(
      `INSERT INTO audit (id, collection, doc_id, type, actor, decision, at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(randomUUID(), collectionName, id, 'delete', actor, 'approved', now)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return true
}

/**
 * Unpublish a document (`published: false`, clearing any `publishAt` schedule).
 * When `options.stage` is true, stages the update in the review queue; otherwise commits immediately.
 */
export function unpublishDocument(
  collectionName: string,
  id: string,
  options?: { actor?: string; stage?: boolean; instruction?: string },
): Doc | Pending {
  const existing =
    readDocument(collectionName, id) ??
    readDocumentWithPending(collectionName, id).doc
  if (!existing) {
    throw new CmsError(`No ${collectionName} document with id "${id}".`)
  }
  const nextDoc: Record<string, unknown> = {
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
      doc: nextDoc,
      actor: options.actor ?? 'agent',
      instruction,
    })
  }
  return commitDocument(collectionName, id, nextDoc, {
    actor: options?.actor ?? 'human',
    summary: instruction,
  })
}

export function listAudit(): Array<AuditEntry> {
  return loadStoreSnapshot(openDb()).audit.slice(0, 50)
}

// --- Revisions, Scheduling & Localization ----------------------------------

/** Return the revision history for a document, newest revision first. */
export function listRevisions(
  collectionName: string,
  docId: string,
): Array<Revision> {
  const db = openDb()
  const rows = db
    .prepare(
      `SELECT id, collection, doc_id, revision, doc, actor, summary, created_at
       FROM revisions
       WHERE collection = ? AND doc_id = ?
       ORDER BY revision DESC`,
    )
    .all(collectionName, docId) as Array<{
    id: string
    collection: string
    doc_id: string
    revision: number
    doc: string
    actor: string
    summary: string | null
    created_at: string
  }>
  return rows.map((r) => ({
    id: r.id,
    collection: r.collection,
    docId: r.doc_id,
    revision: r.revision,
    doc: JSON.parse(r.doc) as Doc,
    actor: r.actor,
    summary: r.summary ?? undefined,
    createdAt: r.created_at,
  }))
}

/**
 * Restore a previous revision of a document by revision ID or revision number.
 * When `options.stage` is true (e.g. called by an agent), stages the restore
 * in the review queue; otherwise commits immediately as a new revision.
 */
export function restoreRevision(
  collectionName: string,
  docId: string,
  revisionIdOrNumber: string | number,
  options?: { actor?: string; stage?: boolean },
): Doc | Pending {
  const revisions = listRevisions(collectionName, docId)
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
    )
  }

  const summary = `Restored from revision #${target.revision}`
  if (options?.stage) {
    return stageWrite({
      collection: collectionName,
      docId,
      type: 'update',
      doc: target.doc,
      actor: options.actor ?? 'agent',
      instruction: summary,
    })
  }
  return commitDocument(collectionName, docId, target.doc, {
    actor: options?.actor ?? 'human',
    summary,
  })
}

/**
 * Schedule a document to publish at an ISO datetime (`publishAt`), or clear
 * the schedule by passing `null` / `""`.
 */
export function scheduleDocument(
  collectionName: string,
  docId: string,
  publishAt: string | null,
  options?: { actor?: string; stage?: boolean },
): Doc | Pending {
  const existing = readDocument(collectionName, docId)
  if (!existing) {
    throw new CmsError(`No ${collectionName} document with id "${docId}".`)
  }
  const cleanPublishAt =
    publishAt && publishAt.trim() !== '' ? publishAt.trim() : ''
  const now = new Date().toISOString()
  const isFuture = cleanPublishAt !== '' && cleanPublishAt > now
  const nextDoc: Record<string, unknown> = {
    ...existing,
    publishAt: cleanPublishAt || undefined,
    ...(isFuture ? { published: false } : {}),
  }

  const instruction = cleanPublishAt
    ? `Schedule publish for ${cleanPublishAt}`
    : 'Clear publish schedule'

  if (options?.stage) {
    return stageWrite({
      collection: collectionName,
      docId,
      type: 'update',
      doc: nextDoc,
      actor: options.actor ?? 'agent',
      instruction,
    })
  }
  return commitDocument(collectionName, docId, nextDoc, {
    actor: options?.actor ?? 'human',
    summary: instruction,
  })
}

/**
 * List all locale variants linked to a document (including its canonical source
 * and any sibling translations).
 */
export function listTranslations(
  collectionName: string,
  docId: string,
): Array<TranslationSummary> {
  const collection = collections()[collectionName]
  if (!collection) throw new CmsError(`Unknown collection: ${collectionName}`)
  const store = loadStoreSnapshot(openDb())
  const docs = store.documents[collectionName] ?? {}
  const current = docs[docId]
  if (!current) return []

  const canonicalId =
    typeof current.translationOf === 'string' && current.translationOf
      ? current.translationOf
      : docId
  const canonicalDoc = docs[canonicalId]

  const out = new Map<string, TranslationSummary>()
  if (canonicalDoc) {
    const loc =
      typeof canonicalDoc.locale === 'string' && canonicalDoc.locale
        ? canonicalDoc.locale
        : 'en'
    out.set(canonicalId, {
      locale: loc,
      id: canonicalId,
      title: String(canonicalDoc[collection.titleField] ?? canonicalId),
      published: Boolean(canonicalDoc.published),
      isCanonical: true,
    })
  }

  for (const [id, doc] of Object.entries(docs)) {
    if (id === canonicalId) continue
    const isLinked =
      doc.translationOf === canonicalId ||
      (canonicalDoc?.translations &&
        typeof canonicalDoc.translations === 'object' &&
        !Array.isArray(canonicalDoc.translations) &&
        Object.values(canonicalDoc.translations).includes(id))
    if (isLinked) {
      const loc = typeof doc.locale === 'string' && doc.locale ? doc.locale : id
      out.set(id, {
        locale: loc,
        id,
        title: String(doc[collection.titleField] ?? id),
        published: Boolean(doc.published),
        isCanonical: false,
      })
    }
  }

  return Array.from(out.values())
}
