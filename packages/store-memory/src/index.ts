/**
 * `@tanstack/cms-store-memory` — an in-memory `StorageAdapter`.
 *
 * Pure JavaScript `Map`s, no I/O, no dependencies beyond the core contract.
 * It implements the full `StorageAdapter` surface the CMS engine needs: the
 * document store, the `StorageQuery` language (delegated to core's reference
 * evaluator so its semantics match the SQL engine exactly), the review queue,
 * revisions, audit, media metadata, releases, and atomic transactions with
 * snapshot rollback.
 *
 * Two uses:
 *  - A real, shippable backend for tests, demos, and ephemeral workloads.
 *  - The fast default for the large share of core/api tests that only exercise
 *    the storage *contract* (not Postgres semantics): Map-backed storage boots
 *    instantly where the embedded PGlite WASM engine costs ~400ms per VM.
 *
 * The SQL-only optional capability groups (`OutboxOps`, `CommentOps`,
 * `ApiKeyOps`, `UserRoleOps`, `AuthUserOps`) are intentionally NOT implemented,
 * so the engine's feature-detection skips them and the semantic tests for those
 * features stay on Postgres. `MediaMetadataOps` and `ReleaseOps` are required
 * and are implemented.
 */
import { CmsError } from '@tanstack/cms-core/server'
import { evaluateStorageQuery } from '@tanstack/cms-core/storage'
import type {
  AuditRecord,
  DocumentIndex,
  DocumentLocator,
  DocumentRecord,
  IndexedDocumentRecord,
  MediaListFilter,
  MediaRecord,
  Page,
  PendingRecord,
  ReleaseRecord,
  RevisionRecord,
  StorageAdapter,
  StorageFilter,
  StorageGroup,
  StorageOps,
  StorageQuery,
  StorageQueryResult,
} from '@tanstack/cms-core/storage'

// ---------------------------------------------------------------------------
// Internal store: the live state, shared by the adapter and every transaction.
// ---------------------------------------------------------------------------

/** The pending-release state kept outside the document so content writes
 * (which don't carry it) never clobber it. */
type PendingRelease = { revision: number } | { unpublish: true }

interface Store {
  /** `collection\0id` -> the stored indexed record (without release flags). */
  documents: Map<string, IndexedDocumentRecord>
  /** `collection\0id` -> the document's locators, replaced on each write. */
  locators: Map<string, Array<DocumentLocator>>
  /** `collection\0id` -> pending-release state. */
  pendingReleases: Map<string, PendingRelease>
  /** pending id -> record. */
  pending: Map<string, PendingRecord>
  /** `collection\0docId` -> revisions (insertion order). */
  revisions: Map<string, Array<RevisionRecord>>
  /** audit entries in insertion order. */
  audit: Array<AuditRecord>
  /** media id -> record. */
  media: Map<string, MediaRecord>
  /** key/value metadata. */
  meta: Map<string, string>
  /** releases (insertion order). */
  releases: Array<ReleaseRecord>
}

function createStore(): Store {
  return {
    documents: new Map(),
    locators: new Map(),
    pendingReleases: new Map(),
    pending: new Map(),
    revisions: new Map(),
    audit: [],
    media: new Map(),
    meta: new Map(),
    releases: [],
  }
}

/** Structured clone of the whole store, for transaction snapshot/rollback. */
function snapshot(store: Store): Store {
  return {
    documents: new Map(Array.from(store.documents, ([k, v]) => [k, clone(v)])),
    locators: new Map(Array.from(store.locators, ([k, v]) => [k, clone(v)])),
    pendingReleases: new Map(
      Array.from(store.pendingReleases, ([k, v]) => [k, clone(v)]),
    ),
    pending: new Map(Array.from(store.pending, ([k, v]) => [k, clone(v)])),
    revisions: new Map(Array.from(store.revisions, ([k, v]) => [k, clone(v)])),
    audit: store.audit.map(clone),
    media: new Map(Array.from(store.media, ([k, v]) => [k, clone(v)])),
    meta: new Map(store.meta),
    releases: store.releases.map(clone),
  }
}

/** Overwrite `target`'s contents with `source`'s (in place), for rollback. */
function restore(target: Store, source: Store): void {
  target.documents = source.documents
  target.locators = source.locators
  target.pendingReleases = source.pendingReleases
  target.pending = source.pending
  target.revisions = source.revisions
  target.audit = source.audit
  target.media = source.media
  target.meta = source.meta
  target.releases = source.releases
}

function clone<T>(v: T): T {
  return structuredClone(v)
}

// Composite key `collection<SEP>id`, split on the first separator. Keys are
// only ever produced and consumed here, so the exact separator is immaterial.
const SEP = '\u0000'
const docKey = (collection: string, id: string): string => collection + SEP + id
const revKey = (collection: string, docId: string): string =>
  collection + SEP + docId
const splitKey = (key: string): [string, string] => {
  const i = key.indexOf(SEP)
  return [key.slice(0, i), key.slice(i + 1)]
}

/**
 * The `index` arg is typed `DocumentIndex`, but `IndexedDocumentRecord` extends
 * it, so callers can (and the conformance suite does) hand over a whole row
 * carrying a stale `doc`/`collection`/`id`/`updatedAt`. Pick only the index
 * columns — by name, so those record fields never leak over the fresh document.
 */
function pickIndex(index: DocumentIndex): DocumentIndex {
  const out: DocumentIndex = {
    published: index.published,
    locale: index.locale,
    slug: index.slug,
    title: index.title,
    publishAt: index.publishAt,
    unpublishAt: index.unpublishAt,
    deletedAt: index.deletedAt,
  }
  if (index.pendingReleaseRevision !== undefined)
    out.pendingReleaseRevision = index.pendingReleaseRevision
  if (index.pendingReleaseUnpublish !== undefined)
    out.pendingReleaseUnpublish = index.pendingReleaseUnpublish
  if (index.locators !== undefined) out.locators = index.locators
  return out
}

/** Normalize a locator: drop leading/trailing/doubled slashes. */
function normalizeLocator(locator: string): string {
  return locator
    .split('/')
    .filter((seg) => seg.length > 0)
    .join('/')
}

function paginate<T>(items: Array<T>, page?: Page): Array<T> {
  const offset = Math.max(0, page?.offset ?? 0)
  if (typeof page?.limit === 'number' && page.limit >= 0) {
    return items.slice(offset, offset + page.limit)
  }
  return items.slice(offset)
}

/** The value of `field` on a record, from its columns or its document. */
function recordFieldValue(r: IndexedDocumentRecord, field: string): unknown {
  switch (field) {
    case 'id':
      return r.id
    case 'published':
      return r.published
    case 'locale':
      return r.locale
    case 'slug':
      return r.slug
    case 'title':
      return r.title
    case 'updatedAt':
      return r.updatedAt
    case 'publishAt':
      return r.publishAt
    case 'unpublishAt':
      return r.unpublishAt
    case 'deletedAt':
      return r.deletedAt
    default: {
      let cur: unknown = r.doc
      for (const p of field.split('.')) {
        if (cur === null || typeof cur !== 'object' || Array.isArray(cur)) {
          return undefined
        }
        cur = (cur as Record<string, unknown>)[p]
      }
      return cur
    }
  }
}

// ---------------------------------------------------------------------------
// Ops: every read/write available on the adapter and inside a transaction.
// A single closure over `store` so a transaction and the adapter share state.
// ---------------------------------------------------------------------------

function makeOps(store: Store): StorageOps {
  /** Read a record, merging in its pending-release state. */
  function readDocument(
    collection: string,
    id: string,
  ): IndexedDocumentRecord | null {
    const key = docKey(collection, id)
    const rec = store.documents.get(key)
    if (!rec) return null
    const pr = store.pendingReleases.get(key)
    const result: IndexedDocumentRecord = clone(rec)
    if (pr) {
      if ('revision' in pr) {
        result.pendingReleaseRevision = pr.revision
        result.pendingReleaseUnpublish = false
      } else {
        result.pendingReleaseRevision = null
        result.pendingReleaseUnpublish = true
      }
    }
    return result
  }

  /** All live records (release state merged), for in-memory query evaluation. */
  function allRecords(): Array<IndexedDocumentRecord> {
    const out: Array<IndexedDocumentRecord> = []
    for (const key of store.documents.keys()) {
      const [collection, id] = splitKey(key)
      const rec = readDocument(collection, id)
      if (rec) out.push(rec)
    }
    return out
  }

  /** Enforce one document per (collection, locale, locator). */
  function assertLocatorsFree(
    collection: string,
    id: string,
    locators: ReadonlyArray<DocumentLocator>,
  ): void {
    const self = docKey(collection, id)
    for (const { locale, locator } of locators) {
      const normalized = normalizeLocator(locator)
      for (const [otherKey, stored] of store.locators) {
        if (otherKey === self) continue
        const [otherCollection] = splitKey(otherKey)
        if (otherCollection !== collection) continue
        for (const held of stored) {
          if (
            held.locale === locale &&
            normalizeLocator(held.locator) === normalized
          ) {
            throw new CmsError(
              `Locator "${normalized}" (${locale}) is already in use in "${collection}".`,
              'VALIDATION_FAILED',
            )
          }
        }
      }
    }
  }

  const ops: StorageOps = {
    // --- documents --------------------------------------------------------
    getDocument: async (collection, id) => readDocument(collection, id),

    getDocuments: async (collection, ids) => {
      const out: Array<IndexedDocumentRecord> = []
      for (const id of ids) {
        const rec = readDocument(collection, id)
        if (rec) out.push(rec)
      }
      return out
    },

    findDocumentsBySlug: async (collection, slug) => {
      const want = slug.replace(/^\/+/, '')
      const out: Array<IndexedDocumentRecord> = []
      for (const [key, rec] of store.documents) {
        const [recCollection] = splitKey(key)
        if (recCollection !== collection) continue
        if (rec.deletedAt) continue
        const recSlug = rec.slug == null ? null : rec.slug.replace(/^\/+/, '')
        if (recSlug === want) {
          const merged = readDocument(collection, rec.id)
          if (merged) out.push(merged)
        }
      }
      return out
    },

    findDocumentsByLocator: async (collection, locator, locale) => {
      const want = normalizeLocator(locator)
      const out: Array<{ id: string; locale: string }> = []
      for (const [key, stored] of store.locators) {
        const [recCollection, id] = splitKey(key)
        if (recCollection !== collection) continue
        for (const held of stored) {
          if (normalizeLocator(held.locator) !== want) continue
          if (locale && held.locale !== locale) continue
          out.push({ id, locale: held.locale })
        }
      }
      return out
    },

    queryDocuments: async (query: StorageQuery): Promise<StorageQueryResult> =>
      evaluateStorageQuery(allRecords(), query),

    count: async (collection: string, filter?: StorageFilter) =>
      evaluateStorageQuery(allRecords(), {
        ...(filter ?? {}),
        collections: [collection],
      }).total,

    groupBy: async (
      collection: string,
      field: string,
      filter?: StorageFilter,
    ): Promise<Array<StorageGroup>> => {
      const { items } = evaluateStorageQuery(allRecords(), {
        ...(filter ?? {}),
        collections: [collection],
      })
      // Preserve facet value types (incl. null for missing) and first-seen order.
      const groups: Array<StorageGroup> = []
      const groupByValue = new Map<string, StorageGroup>()
      const keyFor = (v: unknown): string =>
        v === null || v === undefined ? ' null' : `${typeof v}:${String(v)}`
      for (const item of items) {
        const raw = recordFieldValue(item, field)
        const value = raw === undefined ? null : raw
        const k = keyFor(value)
        const existing = groupByValue.get(k)
        if (existing === undefined) {
          const group = { value, count: 1 }
          groupByValue.set(k, group)
          groups.push(group)
        } else {
          existing.count += 1
        }
      }
      return groups
    },

    findDueScheduled: async (nowIso) => {
      const out = allRecords().filter(
        (r) =>
          !r.deletedAt &&
          !r.published &&
          r.publishAt != null &&
          r.publishAt <= nowIso,
      )
      out.sort((a, b) => ((a.publishAt ?? '') < (b.publishAt ?? '') ? -1 : 1))
      return out
    },

    findDueUnpublish: async (nowIso) => {
      const out = allRecords().filter(
        (r) =>
          !r.deletedAt &&
          r.published &&
          r.unpublishAt != null &&
          r.unpublishAt <= nowIso,
      )
      out.sort((a, b) =>
        (a.unpublishAt ?? '') < (b.unpublishAt ?? '') ? -1 : 1,
      )
      return out
    },

    putDocument: async (record: DocumentRecord, index: DocumentIndex) => {
      const key = docKey(record.collection, record.id)
      const idx = pickIndex(index) as DocumentIndex & {
        locators?: ReadonlyArray<DocumentLocator>
      }
      const { locators, ...columns } = idx
      // Locators: absent leaves the stored ones; a present list (incl. empty)
      // replaces them, after a uniqueness check.
      if (locators !== undefined) {
        const normalized = locators.map((l) => ({
          locale: l.locale,
          locator: normalizeLocator(l.locator),
        }))
        assertLocatorsFree(record.collection, record.id, normalized)
        store.locators.set(key, normalized)
      }
      const stored: IndexedDocumentRecord = {
        collection: record.collection,
        id: record.id,
        doc: clone(record.doc),
        updatedAt: record.updatedAt,
        published: columns.published ?? false,
        locale: columns.locale ?? 'en',
        slug: columns.slug ?? null,
        title: columns.title ?? '',
        publishAt: columns.publishAt ?? null,
        unpublishAt: columns.unpublishAt ?? null,
        deletedAt: columns.deletedAt ?? null,
      }
      store.documents.set(key, stored)
    },

    deleteDocument: async (collection, id) => {
      const key = docKey(collection, id)
      store.documents.delete(key)
      store.locators.delete(key)
      store.pendingReleases.delete(key)
    },

    // --- pending (review queue) ------------------------------------------
    getPending: async (id) => {
      const rec = store.pending.get(id)
      return rec ? clone(rec) : null
    },

    getPendingFor: async (collection, docId) => {
      for (const rec of store.pending.values()) {
        if (rec.collection === collection && rec.docId === docId) {
          return clone(rec)
        }
      }
      return null
    },

    listPending: async (page) => {
      // Newest first by createdAt, then by reverse insertion order (stable).
      const indexed = Array.from(store.pending.values()).map((rec, i) => ({
        rec,
        i,
      }))
      indexed.sort((a, b) =>
        a.rec.createdAt < b.rec.createdAt
          ? 1
          : a.rec.createdAt > b.rec.createdAt
            ? -1
            : b.i - a.i,
      )
      return paginate(
        indexed.map((e) => e.rec),
        page,
      ).map(clone)
    },

    listPendingCreates: async (collection, locale) => {
      const out = Array.from(store.pending.values()).filter(
        (rec) =>
          rec.collection === collection &&
          rec.type === 'create' &&
          !store.documents.has(docKey(collection, rec.docId)) &&
          (locale === undefined ||
            (rec.after as { locale?: string }).locale === locale),
      )
      out.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))
      return out.map(clone)
    },

    putPending: async (record) => {
      store.pending.set(record.id, clone(record))
    },

    findDuePendingPublish: async (nowIso) => {
      const out = Array.from(store.pending.values()).filter(
        (rec) => rec.publishAt !== undefined && rec.publishAt <= nowIso,
      )
      out.sort((a, b) => ((a.publishAt ?? '') < (b.publishAt ?? '') ? -1 : 1))
      return out.map(clone)
    },

    deletePending: async (id) => {
      store.pending.delete(id)
    },

    deletePendingFor: async (collection, docId) => {
      for (const [id, rec] of store.pending) {
        if (rec.collection === collection && rec.docId === docId) {
          store.pending.delete(id)
        }
      }
    },

    // --- revisions --------------------------------------------------------
    listRevisions: async (collection, docId) => {
      const revs = store.revisions.get(revKey(collection, docId)) ?? []
      return [...revs].sort((a, b) => b.revision - a.revision).map(clone)
    },

    maxRevision: async (collection, docId) => {
      const revs = store.revisions.get(revKey(collection, docId)) ?? []
      return revs.reduce((max, r) => Math.max(max, r.revision), 0)
    },

    insertRevision: async (record) => {
      const key = revKey(record.collection, record.docId)
      const list = store.revisions.get(key) ?? []
      list.push(clone(record))
      store.revisions.set(key, list)
    },

    // --- audit ------------------------------------------------------------
    listAudit: async (page) => {
      // Newest first by `at`, stable fall-back to reverse insertion order.
      const indexed = store.audit.map((rec, i) => ({ rec, i }))
      indexed.sort((a, b) =>
        a.rec.at < b.rec.at ? 1 : a.rec.at > b.rec.at ? -1 : b.i - a.i,
      )
      return paginate(
        indexed.map((e) => e.rec),
        page,
      ).map(clone)
    },

    insertAudit: async (record) => {
      store.audit.push(clone(record))
    },

    // --- media metadata (MediaMetadataOps, required) ----------------------
    getMedia: async (id) => {
      const rec = store.media.get(id)
      return rec ? clone(rec) : null
    },

    listMedia: async (filter?: MediaListFilter) => {
      let items = Array.from(store.media.values())
      if (filter?.kind) {
        items = items.filter((m) => (m.kind ?? 'image') === filter.kind)
      }
      const search = filter?.search?.trim().toLowerCase()
      if (search) {
        items = items.filter((m) => {
          const hay = [m.filename, m.alt ?? '', ...(m.tags ?? [])]
            .join('\n')
            .toLowerCase()
          return hay.includes(search)
        })
      }
      // Newest first by createdAt.
      items.sort((a, b) =>
        a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0,
      )
      const total = items.length
      return { items: paginate(items, filter).map(clone), total }
    },

    putMedia: async (record) => {
      store.media.set(record.id, clone(record))
    },

    deleteMedia: async (id) => {
      store.media.delete(id)
    },

    findDocumentsContaining: async (needle, limit) => {
      if (needle === '') return []
      const out: Array<{ collection: string; id: string }> = []
      for (const rec of store.documents.values()) {
        if (JSON.stringify(rec.doc).includes(needle)) {
          out.push({ collection: rec.collection, id: rec.id })
          if (typeof limit === 'number' && out.length >= limit) break
        }
      }
      return out
    },

    // --- key/value metadata ----------------------------------------------
    getMeta: async (key) => store.meta.get(key) ?? null,

    setMeta: async (key, value) => {
      store.meta.set(key, value)
    },

    // --- releases (ReleaseOps, required) ----------------------------------
    setPendingRelease: async (collection, id, pending) => {
      const key = docKey(collection, id)
      if (pending === null) {
        store.pendingReleases.delete(key)
      } else if ('revision' in pending) {
        store.pendingReleases.set(key, { revision: pending.revision })
      } else {
        store.pendingReleases.set(key, { unpublish: true })
      }
    },

    listPendingReleaseChanges: async () =>
      Array.from(store.pendingReleases, ([key, pr]) => {
        const [collection, id] = splitKey(key)
        return {
          collection,
          id,
          pendingReleaseRevision: 'revision' in pr ? pr.revision : null,
          pendingReleaseUnpublish: 'unpublish' in pr,
        }
      }),

    createRelease: async (record: ReleaseRecord) => {
      store.releases.push(clone(record))
    },

    listReleases: async (limit) => {
      // Newest first by createdAt.
      const all = [...store.releases].sort((a, b) =>
        a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0,
      )
      return all.slice(0, limit).map(clone)
    },

    getRelease: async (id) => {
      const rec = store.releases.find((r) => r.id === id)
      return rec ? clone(rec) : null
    },

    getLiveRelease: async () => {
      const rec = store.releases.find((r) => r.status === 'live')
      return rec ? clone(rec) : null
    },

    updateReleaseStatus: async (id, status) => {
      const rec = store.releases.find((r) => r.id === id)
      if (rec) rec.status = status
    },
  }

  return ops
}

// ---------------------------------------------------------------------------
// The adapter.
// ---------------------------------------------------------------------------

export interface MemoryStorage extends StorageAdapter {
  readonly name: 'memory'
}

/**
 * What the engine hands a storage factory when it resolves it: the resolved
 * data directory. Mirrors core's internal `StorageFactoryContext`; the memory
 * adapter ignores it (there is nothing to persist).
 */
export interface MemoryStorageContext {
  dataDir: string
}

/**
 * Create an in-memory `StorageAdapter`. Matches the engine's `StorageFactory`
 * shape (`(ctx?) => StorageAdapter`), so `defineCms({ storage:
 * createMemoryStorage })` works exactly like `createPgliteStorage`.
 */
export const createMemoryStorage = (
  _ctx?: MemoryStorageContext,
): MemoryStorage => {
  const store = createStore()
  const ops = makeOps(store)
  // A promise-chain mutex so transactions serialize.
  let chain: Promise<unknown> = Promise.resolve()

  return {
    version: 1,
    name: 'memory',
    transactionMode: 'atomic',
    readOnly: false,
    init: async () => {},
    close: async () => {},
    ensureIndexes: async () => {},
    ...ops,
    transaction: <T>(fn: (tx: StorageOps) => Promise<T>): Promise<T> => {
      const run = chain.then(async () => {
        const before = snapshot(store)
        try {
          // A transaction's ops mutate the live store directly, so reads see
          // prior writes within the same transaction.
          return await fn(ops)
        } catch (error) {
          // Atomic rollback: restore the pre-transaction snapshot.
          restore(store, before)
          throw error
        }
      })
      // Keep the mutex chain alive regardless of this transaction's outcome.
      chain = run.then(
        () => undefined,
        () => undefined,
      )
      return run
    },
  }
}
