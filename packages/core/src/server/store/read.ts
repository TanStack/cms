/**
 * Document reads: summaries for the admin list, single documents (with
 * staged overlays), slugs, singletons, relations, references, translations.
 *
 * Server-only.
 */
import { isCollectionReadOnly } from '../../schema'
import { getStorage } from '../storage'
import { applyAfterRead, collections, requireCollection } from './internal'
import { collectRelations, nestedRelationTargets } from './relations'
import type { Collection, Doc, JsonValue } from '../../schema'
import type {
  IndexedDocumentRecord,
  PendingSource,
  StorageOps,
  WhereClause,
} from '../../storage/types'

export interface TranslationSummary {
  locale: string
  id: string
  title: string
  published: boolean
  isCanonical: boolean
}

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

/** Structured column values (custom field types) larger than this are omitted from lists. */
const MAX_COLUMN_JSON = 512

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
    } else if (
      v !== null &&
      typeof v === 'object' &&
      JSON.stringify(v).length <= MAX_COLUMN_JSON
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
  /** Only these document ids (e.g. resolving titles for selected relations). */
  ids?: ReadonlyArray<string>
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
  const where: Array<WhereClause> = []
  if (q.ids) where.push({ field: 'id', op: 'in', value: q.ids })
  if (q.status === 'published') where.push({ field: 'published', value: true })
  if (q.status === 'draft' || q.status === 'scheduled') {
    where.push(
      { field: 'published', value: false },
      { field: 'publishAt', op: 'exists', value: q.status === 'scheduled' },
    )
  }
  const result = await storage.queryDocuments({
    collections: [collection.name],
    locale: q.locale,
    search: q.search,
    where,
    sort: q.sort,
    limit: q.limit,
    offset: q.offset,
  })
  const columns = q.columns?.filter((name) =>
    collection.fields.some((f) => f.name === name),
  )
  let items = result.items.map((row) => summarize(row, columns))
  let total = result.total
  if ((q.offset ?? 0) === 0 && (q.status ?? 'all') !== 'published') {
    const pendingCreates = await pendingCreateSummaries(
      storage,
      collection,
      q.locale,
      q.search,
      columns,
    )
    const wanted = q.ids && new Set(q.ids)
    const matching = wanted
      ? pendingCreates.filter((s) => wanted.has(s.id))
      : pendingCreates
    items = [...matching, ...items]
    total += matching.length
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

export interface DocumentReference {
  collection: string
  id: string
  title: string
  field: string
}

/** Max documents scanned for references from nested (group / array / block) fields. */
const NESTED_REFERENCE_SCAN = 1000

/**
 * Documents whose `relation` fields point at `collection/id`, including
 * relations inside groups, arrays, and blocks. `field` is the dotted path.
 */
export async function findReferences(
  collectionName: string,
  id: string,
): Promise<Array<DocumentReference>> {
  const storage = await getStorage()
  const out: Array<DocumentReference> = []
  const seen = new Set<string>()
  const add = (ref: DocumentReference) => {
    if (ref.collection === collectionName && ref.id === id) return
    const key = `${ref.collection}/${ref.id}/${ref.field}`
    if (seen.has(key)) return
    seen.add(key)
    out.push(ref)
  }
  const nestedSources: Array<Collection> = []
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
        add({
          collection: source.name,
          id: row.id,
          title: row.title,
          field: field.name,
        })
      }
    }
    if (nestedRelationTargets(source.fields).has(collectionName)) {
      nestedSources.push(source)
    }
  }
  if (nestedSources.length === 0) return out

  const candidates = await storage.findDocumentsContaining(
    JSON.stringify(id),
    NESTED_REFERENCE_SCAN,
  )
  for (const source of nestedSources) {
    const ids = candidates
      .filter((c) => c.collection === source.name)
      .map((c) => c.id)
    for (const row of await storage.getDocuments(source.name, ids)) {
      for (const rel of collectRelations(source.fields, row.doc)) {
        if (rel.target !== collectionName || rel.id !== id) continue
        if (!rel.path.includes('.')) continue
        add({
          collection: source.name,
          id: row.id,
          title: row.title,
          field: rel.path,
        })
      }
    }
  }
  return out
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
