/**
 * Document reads: summaries for the admin list, single documents (with
 * staged overlays), slugs, singletons, relations, references, translations.
 *
 * Server-only.
 */
import { CmsError } from '../../errors'
import {
  blockTypeMap,
  isCollectionReadOnly,
  relationTarget,
} from '../../schema'
import { fieldPath } from '../../storage/where'
import { assertQueryableFields } from '../access'
import {
  bypassesRules,
  canReadCollection,
  canReadDocument,
  isLiveRead,
  publicContext,
  queryReadableDocuments,
  redactFor,
  systemContext,
  withoutPublicRead,
} from '../access-context'
import { getStorage } from '../storage'
import { applyPostRead, collections, requireCollection } from './internal'
import { collectRelations, nestedRelationTargets } from './relations'
import type { AccessContext } from '../access-context'
import type { PopulateSelection, Relations } from '../../ops'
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
  columns: ReadonlyArray<string> | undefined,
  ctx: AccessContext,
): Promise<DocSummary> {
  const original = await applyPostRead(collection.name, row.id, row.doc, ctx)
  const doc = redactFor(ctx, collection.name, original)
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
}

/**
 * Paginated document summaries for one collection, read as
 * `publicContext()`.
 *
 * @deprecated Use `queryDocumentSummariesAs(ctx, q)`.
 */
export function queryDocumentSummaries(
  q: DocumentSummaryQuery,
): Promise<{ items: Array<DocSummary>; total: number }> {
  return queryDocumentSummariesAs(publicContext(), q)
}

/**
 * Paginated document summaries for one collection as `ctx`: the admin list
 * view. Pending creates (agent drafts not yet approved) are listed first on
 * page 1; a `live` context lists published documents only, without them.
 * Sorting on a field `ctx` may not read is `FORBIDDEN`.
 */
export async function queryDocumentSummariesAs(
  ctx: AccessContext,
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
  if (ctx.session) {
    assertQueryableFields([collection.name], undefined, sortField, ctx.session)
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
    q.status === 'published' || trashedOnly || isLiveRead(ctx)
      ? []
      : await pendingCreateSummaries(
          ctx,
          storage,
          collection,
          q.locale,
          q.search,
          columns,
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
    ctx,
  )
  const items = await Promise.all(
    result.items.map((row) => summarize(collection, row, columns, ctx)),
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
  ctx: AccessContext,
  storage: StorageOps,
  collection: Collection,
  locale?: string,
  search?: string,
  columns?: ReadonlyArray<string>,
): Promise<Array<DocSummary>> {
  const rows = await storage.listPendingCreates(collection.name, locale)
  const needle = search?.trim().toLowerCase()
  const summaries: Array<DocSummary> = []
  for (const p of rows) {
    const original = await applyPostRead(collection.name, p.docId, p.after, ctx)
    if (
      !canReadDocument(ctx, collection.name, {
        id: p.docId,
        published: false,
        doc: original,
      })
    )
      continue
    const after = redactFor(ctx, collection.name, original)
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

/**
 * All document summaries (optionally one collection / locale), read as
 * `publicContext()`.
 *
 * @deprecated Use `listDocumentsAs(ctx, collectionName, options)`.
 */
export function listDocuments(
  collectionName?: string,
  options?: ListDocumentsOptions,
): Promise<Array<DocSummary>> {
  return listDocumentsAs(publicContext(), collectionName, options)
}

/** Options for `listDocuments`. */
export interface ListDocumentsOptions {
  locale?: string
  limit?: number
  offset?: number
  /** Restrict an all-collections listing to these collections. */
  collections?: Array<string>
}

/**
 * All document summaries (optionally one collection / locale) `ctx` may
 * read, including pending creates outside `live` mode.
 */
export async function listDocumentsAs(
  ctx: AccessContext,
  collectionName?: string,
  options?: ListDocumentsOptions,
): Promise<Array<DocSummary>> {
  const names = collectionName
    ? [collectionName]
    : (options?.collections ?? Object.keys(collections()))
  const out: Array<DocSummary> = []
  for (const name of names) {
    if (!collections()[name]) continue
    const { items } = await queryDocumentSummariesAs(ctx, {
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

const TRASH_READ = systemContext('trash read')
const TRANSLATION_LINKS = systemContext('translation links')

/**
 * One published document, read as `publicContext()`.
 *
 * @deprecated Use `readDocumentAs(ctx, collectionName, id, options)`.
 */
export function readDocument(
  collectionName: string,
  id: string,
  options?: { includeDeleted?: boolean },
): Promise<Doc | null> {
  return readDocumentAs(publicContext(), collectionName, id, options)
}

/**
 * `readDocument` as `ctx`: `null` when the document is missing or `ctx`
 * can't see it.
 */
export async function readDocumentAs(
  ctx: AccessContext,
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
  const live = isLiveRead(ctx)
  if (live && !row.published) return null
  if (!canReadDocument(ctx, collectionName, row)) return null
  const doc = await applyPostRead(collectionName, id, row.doc, ctx)
  if (live && !doc.published) return null
  return redactFor(ctx, collectionName, doc)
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
  return applyPostRead(collectionName, id, row.doc, TRASH_READ)
}

/** What `readDocumentWithPending` returns. */
export interface DocumentWithPending {
  doc: Doc | null
  isPending: boolean
  pendingId?: string
  pendingSource?: PendingSource
  pendingVersion?: number
  /** Whether the committed (live) version is published. */
  livePublished: boolean
}

/**
 * `readDocumentWithPendingAs` as `publicContext()`, which reads the published
 * version only.
 *
 * @deprecated Use `readDocumentWithPendingAs(ctx, collectionName, id)`.
 */
export function readDocumentWithPending(
  collectionName: string,
  id: string,
): Promise<DocumentWithPending> {
  return readDocumentWithPendingAs(publicContext(), collectionName, id)
}

/**
 * Read a document as `ctx`, overlaying any staged create/update so agents,
 * drafts, and previews see the latest uncommitted version. The overlay
 * applies in `preview` and `edit` modes; a `live` context reads the
 * published version only. A document `ctx` can't see reads as missing.
 */
export async function readDocumentWithPendingAs(
  ctx: AccessContext,
  collectionName: string,
  id: string,
): Promise<DocumentWithPending> {
  const hidden: DocumentWithPending = {
    doc: null,
    isPending: false,
    livePublished: false,
  }
  if (!canReadCollection(ctx, collectionName)) return hidden
  const storage = await getStorage()
  const [pending, live] = await Promise.all([
    storage.getPendingFor(collectionName, id),
    storage.getDocument(collectionName, id),
  ])
  const livePublished = live?.published ?? false
  const committed = live && !live.deletedAt ? live : undefined
  if (
    !isLiveRead(ctx) &&
    pending &&
    (pending.type === 'create' || pending.type === 'update')
  ) {
    if (
      !canReadDocument(ctx, collectionName, {
        id,
        published: false,
        doc: committed?.doc ?? pending.after,
      })
    )
      return hidden
    const doc = await applyPostRead(collectionName, id, pending.after, ctx)
    return {
      doc: redactFor(ctx, collectionName, doc),
      isPending: true,
      pendingId: pending.id,
      pendingSource: pending.source,
      pendingVersion: pending.version ?? 0,
      livePublished,
    }
  }
  // A trashed live document (no restoring pending overlay) is hidden, matching
  // `readDocument`. Restore reads it directly via `readTrashedDocument`.
  if (committed && !canReadDocument(ctx, collectionName, committed))
    return hidden
  if (isLiveRead(ctx) && !committed?.published) return hidden
  const doc = committed
    ? await applyPostRead(collectionName, id, committed.doc, ctx)
    : null
  if (isLiveRead(ctx) && !doc?.published) return hidden
  return {
    doc: redactFor(ctx, collectionName, doc),
    isPending: false,
    livePublished,
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * `populateRelationsAs` as `publicContext()`.
 *
 * @deprecated Use `populateRelationsAs(ctx, collectionName, doc)`.
 */
export function populateRelations(
  collectionName: string,
  doc: Doc,
): Promise<Record<string, Doc | Array<Doc> | null>> {
  return populateRelationsAs(publicContext(), collectionName, doc)
}

/** Whether `select` asks for any relations at all. @internal */
export function wantsRelations(
  select: PopulateSelection | undefined,
): select is true | ReadonlyArray<string> {
  return select === true || (Array.isArray(select) && select.length > 0)
}

interface RelationSlot {
  path: string
  target: string
  ids: Array<string>
  many: boolean
}

function relationSlots(
  fields: ReadonlyArray<Field>,
  value: Record<string, unknown> | undefined,
  prefix: Array<string>,
  out: Array<RelationSlot>,
): void {
  if (!value) return
  for (const f of fields) {
    if (!(f.name in value) && prefix.length > 0) continue
    const v = value[f.name]
    const at = [...prefix, f.name]
    const target = relationTarget(f)
    if (target) {
      const ids = f.many
        ? (Array.isArray(v) ? v.map(String) : []).filter(Boolean)
        : typeof v === 'string' && v
          ? [v]
          : []
      if (prefix.length > 0 && ids.length === 0) continue
      out.push({ path: at.join('.'), target, ids, many: Boolean(f.many) })
    } else if (f.type === 'group' && f.fields && isRecord(v)) {
      relationSlots(f.fields, v, at, out)
    } else if (f.type === 'array' && f.fields && Array.isArray(v)) {
      for (const [i, item] of v.entries()) {
        if (isRecord(item))
          relationSlots(f.fields, item, [...at, String(i)], out)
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
        if (bt) relationSlots(bt.fields, block, [...at, String(i)], out)
      }
    }
  }
}

function isSelected(path: string, select: PopulateSelection): boolean {
  if (typeof select === 'boolean') return select
  return select.some((s) => path === s || path.startsWith(`${s}.`))
}

/** Ids per storage read, well under SQLite's bound-parameter limit. */
const RELATION_BATCH = 500

/**
 * The related documents of many documents at once, one `Relations` map per
 * item. Ids are batched per target collection across every item, so a list
 * costs one storage read per target collection, not one per row and field.
 * Depth 1: related documents come back as stored, their own relation fields
 * left as ids, so cycles can't recurse. A target that is missing, trashed,
 * or not visible to `ctx` (its collection included) is `null`, dropped from
 * a `many` array, so a reader can't tell hidden from missing. Every related
 * document is redacted for `ctx`.
 *
 * @internal
 */
export async function resolveRelationsAs(
  ctx: AccessContext,
  items: ReadonlyArray<{ collection: string; doc: Doc }>,
  select: PopulateSelection = true,
): Promise<Array<Relations>> {
  const live = isLiveRead(ctx)
  const slotsPerItem = items.map(({ collection, doc }) => {
    const schema = collections()[collection]
    if (!schema) return []
    const slots: Array<RelationSlot> = []
    relationSlots(schema.fields, redactFor(ctx, collection, doc), [], slots)
    return slots.filter((slot) => isSelected(slot.path, select))
  })
  const wanted = new Map<string, Set<string>>()
  for (const slot of slotsPerItem.flat()) {
    if (!canReadCollection(ctx, slot.target)) continue
    const ids = wanted.get(slot.target) ?? new Set<string>()
    for (const id of slot.ids) ids.add(id)
    wanted.set(slot.target, ids)
  }
  const storage = await getStorage()
  const found = new Map<string, Map<string, Doc>>()
  await Promise.all(
    [...wanted].map(async ([target, idSet]) => {
      const visible = new Map<string, Doc>()
      found.set(target, visible)
      const ids = [...idSet]
      for (let i = 0; i < ids.length; i += RELATION_BATCH) {
        const rows = await storage.getDocuments(
          target,
          ids.slice(i, i + RELATION_BATCH),
        )
        for (const row of rows) {
          if (row.deletedAt) continue
          if (live && !row.published) continue
          const doc = await applyPostRead(target, row.id, row.doc, ctx)
          if (live && !doc.published) continue
          if (!canReadDocument(ctx, target, row)) continue
          visible.set(row.id, redactFor(ctx, target, doc))
        }
      }
    }),
  )
  return slotsPerItem.map((slots) => {
    const out: Relations = {}
    for (const slot of slots) {
      const visible = found.get(slot.target)
      const docs = slot.ids.flatMap((id) => {
        const doc = visible?.get(id)
        return doc ? [doc] : []
      })
      out[slot.path] = slot.many ? docs : (docs[0] ?? null)
    }
    return out
  })
}

/**
 * Resolve every `relation` field on a document (including inside `group`,
 * `array`, and `blocks`) into the target `Doc`s `ctx` may read (an
 * `Array<Doc>` for `many: true`), keyed by field name or dotted path. A
 * missing, trashed or hidden target is `null` (dropped from an array), and a
 * `publicRead` context sees published targets the way it sees the source.
 */
export async function populateRelationsAs(
  ctx: AccessContext,
  collectionName: string,
  doc: Doc,
): Promise<Record<string, Doc | Array<Doc> | null>> {
  const [relations] = await resolveRelationsAs(ctx, [
    { collection: collectionName, doc },
  ])
  return relations ?? {}
}

/**
 * The published document of an `isSingleton` collection, read as
 * `publicContext()`.
 *
 * @deprecated Use `readSingletonAs(ctx, collectionName)`.
 */
export function readSingleton(
  collectionName: string,
): Promise<{ id: string; doc: Doc } | null> {
  return readSingletonAs(publicContext(), collectionName)
}

/** The single document of an `isSingleton` collection, as `ctx` reads it. */
export async function readSingletonAs(
  ctx: AccessContext,
  collectionName: string,
): Promise<{ id: string; doc: Doc } | null> {
  if (!collections()[collectionName]) return null
  const storage = await getStorage()
  const live = isLiveRead(ctx)
  const direct = await storage.getDocument(collectionName, collectionName)
  const row =
    (direct && !direct.deletedAt ? direct : undefined) ??
    (
      await queryReadableDocuments(
        storage,
        { collections: [collectionName], limit: 1 },
        ctx,
      )
    ).items[0]
  if (!row) return null
  if (live && !row.published) return null
  if (!canReadDocument(ctx, collectionName, row)) return null
  const doc = await applyPostRead(collectionName, row.id, row.doc, ctx)
  if (live && !doc.published) return null
  return { id: row.id, doc: redactFor(ctx, collectionName, doc) }
}

/**
 * `readDocumentBySlugAs` as `publicContext()`.
 *
 * @deprecated Use `readDocumentBySlugAs(ctx, collectionName, slugOrId, options)`.
 */
export function readDocumentBySlug(
  collectionName: string,
  slugOrId: string,
  options?: { populate?: boolean },
): Promise<{ id: string; doc: Doc; relations?: Relations } | null> {
  return readDocumentBySlugAs(
    publicContext(),
    collectionName,
    slugOrId,
    options,
  )
}

/**
 * Read by id, or by the collection's slug field (leading slashes ignored),
 * as `ctx`: a match `ctx` can't see is skipped, and the returned document
 * is redacted.
 */
export function readDocumentBySlugAs(
  ctx: AccessContext,
  collectionName: string,
  slugOrId: string,
  options?: { populate?: boolean },
): Promise<{ id: string; doc: Doc; relations?: Relations } | null> {
  return readBySlug(ctx, collectionName, slugOrId, options?.populate)
}

/**
 * `readDocumentBySlugAs`'s lookup. With `locale`, only documents in that
 * locale match, by id or by slug.
 *
 * @internal
 */
export async function readBySlug(
  ctx: AccessContext,
  collectionName: string,
  slugOrId: string,
  populate: boolean | undefined,
  locale?: string,
): Promise<{ id: string; doc: Doc; relations?: Relations } | null> {
  if (!canReadCollection(ctx, collectionName)) return null
  const storage = await getStorage()
  const live = isLiveRead(ctx)
  const withRelations = async (id: string, doc: Doc) => ({
    id,
    doc: redactFor(ctx, collectionName, doc),
    ...(populate
      ? {
          relations: await populateRelationsAs(ctx, collectionName, doc),
        }
      : {}),
  })
  // An id match wins (and an unpublished or unreadable id match returns null
  // rather than falling through to slug matches). Trashed documents are
  // hidden, same as `findDocumentsBySlug`.
  const direct = await storage.getDocument(collectionName, slugOrId)
  if (
    direct &&
    !direct.deletedAt &&
    (locale === undefined || direct.locale === locale)
  ) {
    if (live && !direct.published) return null
    if (!canReadDocument(ctx, collectionName, direct)) return null
    return withRelations(
      slugOrId,
      await applyPostRead(collectionName, slugOrId, direct.doc, ctx),
    )
  }
  for (const row of await storage.findDocumentsBySlug(
    collectionName,
    slugOrId,
  )) {
    if (locale !== undefined && row.locale !== locale) continue
    if (live && !row.published) continue
    if (!canReadDocument(ctx, collectionName, row)) continue
    const doc = await applyPostRead(collectionName, row.id, row.doc, ctx)
    if (live && !doc.published) continue
    return withRelations(row.id, doc)
  }
  return null
}

/**
 * `findDocumentBySlugAs` as `publicContext()`.
 *
 * @deprecated Use `findDocumentBySlugAs(ctx, slugOrId, options)`.
 */
export function findDocumentBySlug(
  slugOrId: string,
  options?: { preferred?: Array<string>; populate?: boolean },
): Promise<{
  collection: string
  id: string
  doc: Doc
  relations?: Relations
} | null> {
  return findDocumentBySlugAs(publicContext(), slugOrId, options)
}

/**
 * Find a document `ctx` can see by id/slug across collections, trying
 * `preferred` collections first. Used by the public `/p/:id` and
 * `/post/:id` routes.
 */
export async function findDocumentBySlugAs(
  ctx: AccessContext,
  slugOrId: string,
  options?: { preferred?: Array<string>; populate?: boolean },
): Promise<{
  collection: string
  id: string
  doc: Doc
  relations?: Relations
} | null> {
  const preferred = (options?.preferred ?? []).filter((c) => collections()[c])
  const order = [
    ...preferred,
    ...Object.keys(collections()).filter((c) => !preferred.includes(c)),
  ]
  for (const collection of order) {
    const found = await readBySlug(ctx, collection, slugOrId, options?.populate)
    if (found) return { collection, ...found }
  }
  return null
}

/**
 * Published documents grouped by collection and id, as an anonymous visitor
 * sees them. Prefer `queryDocumentsAs` for large sites.
 */
export async function listPublicDocuments(
  collectionName?: string,
): Promise<Record<string, Record<string, Doc>>> {
  const storage = await getStorage()
  const ctx = publicContext()
  const names = collectionName ? [collectionName] : Object.keys(collections())
  const out: Record<string, Record<string, Doc>> = {}
  for (const col of names) {
    if (!collections()[col]) continue
    const { items } = await queryReadableDocuments(
      storage,
      { collections: [col] },
      ctx,
    )
    out[col] = {}
    for (const row of items) {
      out[col][row.id] = await applyPostRead(col, row.id, row.doc, ctx)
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
 * `findReferencesAs` as `publicContext()`.
 *
 * @deprecated Use `findReferencesAs(ctx, collectionName, id, adapter)`.
 */
export function findReferences(
  collectionName: string,
  id: string,
  adapter?: StorageOps,
): Promise<Array<DocumentReference>> {
  return findReferencesAs(publicContext(), collectionName, id, adapter)
}

/**
 * Documents whose `relation` fields point at `collection/id`, including
 * relations inside groups, arrays, and blocks; `field` is the dotted path.
 * Only references from documents `ctx` can see, through fields it can read.
 * The read mode doesn't apply: references from drafts and staged changes
 * count.
 */
export async function findReferencesAs(
  ctx: AccessContext,
  collectionName: string,
  id: string,
  adapter?: StorageOps,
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
    if (bypassesRules(ctx) && !ctx.scope) return out
    const scoped = withoutPublicRead(ctx)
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
          !canReadDocument(scoped, reference.collection, {
            id: reference.id,
            published: false,
            doc,
          })
        )
          continue
        const safe = redactFor(scoped, reference.collection, doc)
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

/**
 * `listTranslationsAs` as `publicContext()`.
 *
 * @deprecated Use `listTranslationsAs(ctx, collectionName, docId)`.
 */
export function listTranslations(
  collectionName: string,
  docId: string,
): Promise<Array<TranslationSummary>> {
  return listTranslationsAs(publicContext(), collectionName, docId)
}

/**
 * All locale variants linked to a document (canonical source +
 * translations) that `ctx` can see.
 */
export async function listTranslationsAs(
  ctx: AccessContext,
  collectionName: string,
  docId: string,
): Promise<Array<TranslationSummary>> {
  const collection = requireCollection(collectionName)
  const storage = await getStorage()
  const current = await readDocumentAs(TRANSLATION_LINKS, collectionName, docId)
  if (!current) return []
  const canonicalId =
    typeof current.translationOf === 'string' && current.translationOf
      ? current.translationOf
      : docId
  const canonical = await readDocumentAs(
    TRANSLATION_LINKS,
    collectionName,
    canonicalId,
  )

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
    const doc = await applyPostRead(collectionName, row.id, row.doc, ctx)
    out.set(row.id, summarizeVariant(row.id, doc, false, row.id))
  }
  const live = isLiveRead(ctx)
  if (bypassesRules(ctx) && !ctx.scope && !live) return Array.from(out.values())
  const visible: Array<TranslationSummary> = []
  for (const variant of out.values()) {
    const doc = await readDocumentAs(
      TRANSLATION_LINKS,
      collectionName,
      variant.id,
    )
    if (!doc || (live && !variant.published)) continue
    if (
      !canReadDocument(ctx, collectionName, {
        id: variant.id,
        published: variant.published,
        doc,
      })
    )
      continue
    const safe = redactFor(ctx, collectionName, doc)
    visible.push({
      ...variant,
      title: String(safe[collection.titleField] ?? variant.id),
    })
  }
  return visible
}
