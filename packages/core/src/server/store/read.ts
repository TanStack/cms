/**
 * Document reads: summaries for the admin list, single documents (with
 * staged overlays), slugs, singletons, relations, references, translations.
 *
 * Server-only.
 */
import { CmsError } from '../../errors'
import { canAccessCollection } from '../../lib/access'
import {
  blockTypeMap,
  isCollectionReadOnly,
  relationTarget,
} from '../../schema'
import { fieldPath } from '../../storage/where'
import {
  assertQueryableFields,
  queryReadableDocuments,
  redactDoc,
} from '../access'
import { getStorage } from '../storage'
import { applyAfterRead, collections, requireCollection } from './internal'
import { collectRelations, nestedRelationTargets } from './relations'
import type { CmsSession } from '../../lib/auth'
import type { Collection, Doc, Field, JsonValue } from '../../schema'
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
  /** ISO datetime the document was soft-deleted (trashed); absent when live. */
  deletedAt?: string
  /** User id this document is assigned to (editorial workflow). */
  assignee?: string
  /** Count of open (unresolved) editorial comments. */
  openComments?: number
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
  // System-managed collections (e.g. the built-in `asset` collection) are
  // governed documents but hidden from the normal collection list and the
  // "New document" menu — they are surfaced through dedicated admin views.
  return Object.values(collections())
    .filter((c) => !c.system)
    .map((c) => ({
      name: c.name,
      label: c.label,
      fields: c.fields,
      ...(isCollectionReadOnly(c) ? { readOnly: true } : {}),
    }))
}

async function summarize(
  collection: Collection,
  row: IndexedDocumentRecord,
  columns?: ReadonlyArray<string>,
  session?: CmsSession,
): Promise<DocSummary> {
  const original = await applyAfterRead(collection.name, row.id, row.doc)
  const doc = session ? redactDoc(collection.name, original, session) : original
  const rawTitle = doc[collection.titleField]
  const title = typeof rawTitle === 'string' && rawTitle ? rawTitle : row.id
  const translationOf = doc.translationOf
  const revision = doc._revision
  return {
    id: row.id,
    collection: row.collection,
    title,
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
    ...(typeof doc._assignee === 'string' && doc._assignee
      ? { assignee: doc._assignee }
      : {}),
    updatedAt: row.updatedAt,
    ...(row.deletedAt ? { deletedAt: row.deletedAt } : {}),
    ...columnValues(doc, columns),
  }
}

export type DocStatus = 'published' | 'draft' | 'scheduled' | 'trash'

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
  /** Only documents assigned to this user id ("assigned to me" filter). */
  assignedTo?: string
  /** When set, sorting on fields `session` may not read is `FORBIDDEN`. */
  session?: CmsSession
}

/**
 * Paginated document summaries for one collection — the admin list view.
 * Pending creates (agent drafts not yet approved) are listed first on page 1.
 */
export async function queryDocumentSummaries(
  q: DocumentSummaryQuery,
): Promise<{ items: Array<DocSummary>; total: number }> {
  const collection = requireCollection(q.collection)
  const sortField = q.sort?.field
  if (sortField) {
    try {
      fieldPath(sortField)
    } catch {
      throw new CmsError(`Invalid sort field: ${sortField}`, 'BAD_REQUEST')
    }
  }
  if (q.session) {
    assertQueryableFields([collection.name], undefined, sortField, q.session)
  }
  const storage = await getStorage()
  const trashedOnly = q.status === 'trash'
  const where: Array<WhereClause> = []
  if (q.ids) where.push({ field: 'id', op: 'in', value: q.ids })
  if (q.assignedTo)
    where.push({ field: '_assignee', value: q.assignedTo, scalar: true })
  if (q.status === 'published') where.push({ field: 'published', value: true })
  if (q.status === 'draft' || q.status === 'scheduled') {
    where.push(
      { field: 'published', value: false },
      { field: 'publishAt', op: 'exists', value: q.status === 'scheduled' },
    )
  }
  const columns = q.columns?.filter((name) =>
    collection.fields.some((field) => field.name === name),
  )
  // The trash lists only committed, soft-deleted documents; pending creates
  // (never committed) can't be in the trash.
  const pendingCreates =
    q.status === 'published' || trashedOnly
      ? []
      : await pendingCreateSummaries(
          storage,
          collection,
          q.locale,
          q.search,
          columns,
          q.session,
        )
  const wanted = q.ids && new Set(q.ids)
  const matching = pendingCreates.filter(
    (summary) =>
      (!wanted || wanted.has(summary.id)) &&
      (!q.assignedTo || summary.assignee === q.assignedTo) &&
      (q.status !== 'scheduled' || summary.scheduled) &&
      (q.status !== 'draft' || !summary.scheduled),
  )
  const offset = q.offset ?? 0
  const pendingPage = matching.slice(
    offset,
    q.limit === undefined ? undefined : offset + q.limit,
  )
  const result = await queryReadableDocuments(
    storage,
    {
      collections: [collection.name],
      locale: q.locale,
      search: q.search,
      where,
      sort: q.sort,
      ...(trashedOnly ? { trashedOnly: true } : {}),
      limit:
        q.limit === undefined
          ? undefined
          : Math.max(0, q.limit - pendingPage.length),
      offset: Math.max(0, offset - matching.length),
    },
    q.session,
  )
  const items = await Promise.all(
    result.items.map((row) => summarize(collection, row, columns, q.session)),
  )
  const all = [...pendingPage, ...items]
  // Annotate each row with its open-comment count, for the list badge.
  if (storage.countOpenComments && all.length) {
    const counts = await storage.countOpenComments(
      collection.name,
      all.map((s) => s.id),
    )
    for (const s of all) {
      const n = counts[s.id]
      if (n) s.openComments = n
    }
  }
  return {
    items: all,
    total: result.total + matching.length,
  }
}

async function pendingCreateSummaries(
  storage: StorageOps,
  collection: Collection,
  locale?: string,
  search?: string,
  columns?: ReadonlyArray<string>,
  session?: CmsSession,
): Promise<Array<DocSummary>> {
  const rows = await storage.listPendingCreates(collection.name, locale)
  const needle = search?.trim().toLowerCase()
  const summaries: Array<DocSummary> = []
  for (const p of rows) {
    const original = await applyAfterRead(collection.name, p.docId, p.after)
    if (session && !canAccessCollection(session, collection, 'read', original))
      continue
    const after = session
      ? redactDoc(collection.name, original, session)
      : original
    summaries.push({
      id: p.docId,
      collection: collection.name,
      title: String(after[collection.titleField] ?? p.docId),
      published: Boolean(after.published),
      pending: true,
      ...(typeof after.publishAt === 'string' && after.publishAt
        ? { publishAt: after.publishAt, scheduled: !after.published }
        : {}),
      ...(typeof after.locale === 'string' ? { locale: after.locale } : {}),
      ...(typeof after._assignee === 'string' && after._assignee
        ? { assignee: after._assignee }
        : {}),
      ...columnValues(after, columns),
    })
  }
  return summaries.filter(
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
    session?: CmsSession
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
      session: options?.session,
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
  options?: { includeDeleted?: boolean },
): Promise<Doc | null> {
  const storage = await getStorage()
  const row = await storage.getDocument(collectionName, id)
  if (!row) return null
  // A soft-deleted (trashed) document is hidden from normal reads. Pass
  // `includeDeleted` (restore / trash tooling) to see it anyway.
  if (row.deletedAt && !options?.includeDeleted) return null
  return applyAfterRead(collectionName, id, row.doc)
}

/**
 * Read a trashed document (one with a `deletedAt` stamp), or `null` if it is
 * not in the trash. Used by restore and trash tooling.
 */
export async function readTrashedDocument(
  collectionName: string,
  id: string,
): Promise<Doc | null> {
  const storage = await getStorage()
  const row = await storage.getDocument(collectionName, id)
  if (!row || !row.deletedAt) return null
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
  pendingVersion?: number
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
      pendingVersion: pending.version ?? 0,
      livePublished,
    }
  }
  // A trashed live document (no restoring pending overlay) is hidden, matching
  // `readDocument`. Restore reads it directly via `readTrashedDocument`.
  return {
    doc:
      live && !live.deletedAt
        ? await applyAfterRead(collectionName, id, live.doc)
        : null,
    isPending: false,
    livePublished,
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * Resolve every `relation` field on a document (including inside `group`,
 * `array`, and `blocks`) into its target `Doc` (or `Array<Doc>` for
 * `many: true`), keyed by field name or dotted path.
 */
export async function populateRelations(
  collectionName: string,
  doc: Doc,
  options?: { publishedOnly?: boolean; session?: CmsSession } | CmsSession,
): Promise<Record<string, Doc | Array<Doc> | null>> {
  const collection = collections()[collectionName]
  if (!collection) return {}
  const opts: { publishedOnly?: boolean; session?: CmsSession } =
    options && 'isAuthenticated' in options
      ? { session: options }
      : (options ?? {})
  const session = opts.session
  const sourceDoc = session ? redactDoc(collectionName, doc, session) : doc
  const storage = await getStorage()
  const resolved: Record<string, Doc | Array<Doc> | null> = {}

  const resolveField = async (
    field: Field,
    raw: unknown,
    path: string,
    isNested: boolean,
  ) => {
    const targetName = relationTarget(field)
    if (!targetName) return
    const targetCol = collections()[targetName]
    if (
      session &&
      !canAccessCollection(session, targetCol ?? { name: targetName }, 'read')
    ) {
      return
    }
    const ids = field.many
      ? (Array.isArray(raw) ? raw.map(String) : []).filter(Boolean)
      : typeof raw === 'string' && raw
        ? [raw]
        : []
    if (isNested && ids.length === 0) return
    const rows = await storage.getDocuments(targetName, ids)
    const docs: Array<Doc> = []
    for (const row of rows) {
      if (opts.publishedOnly && !row.published) continue
      let targetDoc = await applyAfterRead(targetName, row.id, row.doc)
      if (opts.publishedOnly && !targetDoc.published) continue
      if (session) {
        if (!canAccessCollection(session, targetCol, 'read', row.doc)) continue
        targetDoc = redactDoc(targetName, targetDoc, session)
      }
      docs.push(targetDoc)
    }
    resolved[path] = field.many ? docs : (docs[0] ?? null)
  }

  const walk = async (
    fields: ReadonlyArray<Field>,
    value: Record<string, unknown> | undefined,
    prefix: Array<string>,
  ): Promise<void> => {
    if (!value) return
    for (const f of fields) {
      if (!(f.name in value) && prefix.length > 0) continue
      const v = value[f.name]
      const at = [...prefix, f.name]
      const path = at.join('.')
      if (relationTarget(f)) {
        await resolveField(f, v, path, prefix.length > 0)
      } else if (f.type === 'group' && f.fields && isRecord(v)) {
        await walk(f.fields, v, at)
      } else if (f.type === 'array' && f.fields && Array.isArray(v)) {
        for (const [i, item] of v.entries()) {
          if (isRecord(item)) {
            await walk(f.fields, item, [...at, String(i)])
          }
        }
      } else if (f.type === 'blocks' && Array.isArray(v)) {
        const types = blockTypeMap()
        for (const [i, block] of v.entries()) {
          if (!isRecord(block)) continue
          const typeName =
            typeof block._type === 'string'
              ? block._type
              : typeof block.type === 'string'
                ? block.type
                : undefined
          const bt = typeName ? types[typeName] : undefined
          if (bt) {
            await walk(bt.fields, block, [...at, String(i)])
          }
        }
      }
    }
  }

  await walk(collection.fields, sourceDoc, [])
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
    (direct && !direct.deletedAt ? direct : undefined) ??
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
  options?: {
    publishedOnly?: boolean
    populate?: boolean
    session?: CmsSession
  },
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
            session: options.session,
          }),
        }
      : {}),
  })
  // An id match wins (and an unpublished id match under publishedOnly
  // returns null rather than falling through to slug matches). Trashed
  // documents are hidden, same as `findDocumentsBySlug`.
  const direct = await storage.getDocument(collectionName, slugOrId)
  if (direct && !direct.deletedAt) {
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
  options?: {
    preferred?: Array<string>
    publishedOnly?: boolean
    populate?: boolean
    session?: CmsSession
  },
): Promise<{
  collection: string
  id: string
  doc: Doc
  relations?: Record<string, Doc | Array<Doc> | null>
} | null> {
  const preferred = (options?.preferred ?? []).filter((c) => collections()[c])
  const order = [
    ...preferred,
    ...Object.keys(collections()).filter((c) => !preferred.includes(c)),
  ]
  for (const collection of order) {
    const found = await readDocumentBySlug(collection, slugOrId, {
      publishedOnly: options?.publishedOnly,
      populate: options?.populate,
      session: options?.session,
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

/** Max substring candidates checked for nested (group / array / block) references. */
const NESTED_REFERENCE_SCAN = 1000

async function scanCollection(
  storage: StorageOps,
  collection: string,
): Promise<Array<IndexedDocumentRecord>> {
  const PAGE = 500
  const out: Array<IndexedDocumentRecord> = []
  for (let offset = 0; ; offset += PAGE) {
    const { items } = await storage.queryDocuments({
      collections: [collection],
      sort: { field: 'id' },
      limit: PAGE,
      offset,
    })
    out.push(...items)
    if (items.length < PAGE) return out
  }
}

/**
 * Documents whose `relation` fields point at `collection/id`, including
 * relations inside groups, arrays, and blocks. `field` is the dotted path.
 */
export async function findReferences(
  collectionName: string,
  id: string,
  adapter?: StorageOps,
  session?: CmsSession,
): Promise<Array<DocumentReference>> {
  const storage = adapter ?? (await getStorage())
  const out: Array<DocumentReference> = []
  const seen = new Set<string>()
  const add = (ref: DocumentReference) => {
    if (ref.collection === collectionName && ref.id === id) return
    const key = `${ref.collection}/${ref.id}/${ref.field}`
    if (seen.has(key)) return
    seen.add(key)
    out.push(ref)
  }
  const visibleReferences = async (): Promise<Array<DocumentReference>> => {
    if (!session) return out
    const visible: Array<DocumentReference> = []
    for (const reference of out) {
      const live = await storage.getDocument(reference.collection, reference.id)
      const pending = await storage.getPendingFor(
        reference.collection,
        reference.id,
      )
      const candidates = [
        live?.doc,
        pending?.type !== 'delete' ? pending?.after : undefined,
      ]
      for (const doc of candidates) {
        if (
          !doc ||
          !canAccessCollection(
            session,
            collections()[reference.collection],
            'read',
            doc,
          )
        )
          continue
        const safe = redactDoc(reference.collection, doc, session)
        const value = reference.field
          .split('.')
          .reduce<unknown>(
            (parent, segment) =>
              parent !== null &&
              typeof parent === 'object' &&
              Object.hasOwn(parent, segment)
                ? (parent as Record<string, unknown>)[segment]
                : undefined,
            safe,
          )
        if (value !== id && !(Array.isArray(value) && value.includes(id)))
          continue
        visible.push({
          ...reference,
          title: String(
            safe[collections()[reference.collection]?.titleField ?? 'title'] ??
              reference.id,
          ),
        })
        break
      }
    }
    return visible
  }
  const nestedSources: Array<Collection> = []
  for (const pending of await storage.listPending()) {
    if (pending.type === 'delete') continue
    const source = collections()[pending.collection]
    if (!source) continue
    for (const relation of collectRelations(source.fields, pending.after)) {
      if (relation.target !== collectionName || relation.id !== id) continue
      add({
        collection: source.name,
        id: pending.docId,
        title: String(pending.after[source.titleField] ?? pending.docId),
        field: relation.path,
      })
    }
  }
  for (const source of Object.values(collections())) {
    for (const field of source.fields) {
      if (relationTarget(field) !== collectionName) {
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
  if (nestedSources.length === 0) return visibleReferences()

  const candidates = await storage.findDocumentsContaining(
    JSON.stringify(id),
    NESTED_REFERENCE_SCAN,
  )
  // A full candidate list may be truncated: scan the sources instead, so a
  // reference past the cap can't let a delete through.
  const truncated = candidates.length >= NESTED_REFERENCE_SCAN
  for (const source of nestedSources) {
    const rows = truncated
      ? await scanCollection(storage, source.name)
      : await storage.getDocuments(
          source.name,
          candidates
            .filter((c) => c.collection === source.name)
            .map((c) => c.id),
        )
    for (const row of rows) {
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
  return visibleReferences()
}

/** All locale variants linked to a document (canonical source + translations). */
export async function listTranslations(
  collectionName: string,
  docId: string,
  session?: CmsSession,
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
  if (!session) return Array.from(out.values())
  const visible: Array<TranslationSummary> = []
  for (const variant of out.values()) {
    const doc = await readDocument(collectionName, variant.id)
    if (!doc || !canAccessCollection(session, collection, 'read', doc)) continue
    const safe = redactDoc(collectionName, doc, session)
    visible.push({
      ...variant,
      title: String(safe[collection.titleField] ?? variant.id),
    })
  }
  return visible
}
