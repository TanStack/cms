/**
 * Resolves the active `StorageAdapter` for the registered CMS config and
 * prepares it for use: schema migrations, first-run seeding (from
 * `defineCms({ seed })` or a legacy `<dataDir>/cms.json`), and throttled
 * scheduled publishing.
 *
 * When individual collections declare their own `storage`, a composite adapter
 * routes operations for those collections to their dedicated adapter while
 * delegating everything else to the CMS-level adapter.
 *
 * Server-only.
 */
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CmsError } from '../errors'
import { cmsLogger, getCmsConfig, runWithCmsConfig } from '../config'
import { isCollectionReadOnly } from '../schema'
import { evaluateStorageQuery } from '../storage/evaluate'
import { resolveDataDir } from '../storage/data-dir'
import { denormalize } from './indexing'
import { ensureLocatorIndex } from './locator-index'
import { locatorMatches } from './locators'
import { countFor, groupByFor } from '../storage/aggregations'
import type { ResolvedCmsConfig } from '../config'
import type { Doc } from '../schema'
import type {
  AuditRecord,
  IndexedDocumentRecord,
  OutboxOps,
  PendingRecord,
  StorageAdapter,
  StorageFactory,
  StorageOps,
} from '../storage/types'

/** Adapters built from a `StorageFactory`, resolved once per config. */
const factoryAdapters = new Map<ResolvedCmsConfig, StorageAdapter>()
const compositeAdapters = new WeakMap<ResolvedCmsConfig, StorageAdapter>()
const ready = new WeakMap<StorageAdapter, Promise<void>>()
const lastScheduledRun = new WeakMap<StorageAdapter, number>()

/** Minimum gap between automatic scheduled-publishing sweeps. */
const SCHEDULE_SWEEP_INTERVAL_MS = 1000

let scheduledSweep:
  | ((adapter: StorageAdapter, nowIso?: string) => Promise<unknown>)
  | null = null

/** Registered by the store module so this file doesn't import it (cycle). */
export function registerScheduledSweep(
  fn: (adapter: StorageAdapter, nowIso?: string) => Promise<unknown>,
): void {
  scheduledSweep = fn
}

/** Change sets due for their scheduled publish, for adapters without the query. */
export async function duePendingPublishes(
  storage: Pick<StorageOps, 'findDuePendingPublish' | 'listPending'>,
  nowIso: string,
): Promise<Array<PendingRecord>> {
  if (storage.findDuePendingPublish)
    return storage.findDuePendingPublish(nowIso)
  return (await storage.listPending())
    .filter((p) => p.publishAt !== undefined && p.publishAt <= nowIso)
    .sort((a, b) => ((a.publishAt ?? '') < (b.publishAt ?? '') ? -1 : 1))
}

let dispatchKick: (() => void) | null = null
let dispatchStop: (() => Promise<void>) | null = null
const dispatchLoading = new Map<ResolvedCmsConfig, Promise<void>>()

/**
 * Registered by the event dispatcher to avoid an eager import cycle.
 * Called (not awaited) on every `getStorage()` so committed events drain in
 * the background without adding latency to the write path.
 */
export function registerDispatchKick(fn: () => void): void {
  dispatchKick = fn
}

/** Registered by the dispatcher; shutdown awaits in-flight work before closing storage. */
export function registerDispatchStop(fn: () => Promise<void>): void {
  dispatchStop = fn
}

/** Nudge delivery after a commit without coupling the store to the dispatcher. */
export function notifyStorageCommit(): void {
  if (dispatchKick) {
    dispatchKick()
    return
  }
  const config = getCmsConfig()
  if (
    (config.events?.dispatch ?? 'auto') !== 'auto' ||
    !config.eventHandlers?.length ||
    dispatchLoading.has(config)
  )
    return
  // A production bundler may omit unused server-barrel exports. Refer to the
  // dispatcher explicitly instead of relying on its registration side effect.
  const loading = import('./dispatcher')
    .then(({ kickDispatch }) => runWithCmsConfig(config, kickDispatch))
    .catch((error: unknown) =>
      cmsLogger().error(
        '[tanstack-cms] event dispatch initialization failed',
        error,
      ),
    )
    .finally(() => dispatchLoading.delete(config))
  dispatchLoading.set(config, loading)
}

const MISSING_STORAGE =
  'No `storage` configured. The engine has no built-in default. For the ' +
  'embedded Postgres engine (dev): install @tanstack/cms-store-postgres and ' +
  '@electric-sql/pglite, then `import { createPgliteStorage } from ' +
  "'@tanstack/cms-store-postgres/pglite'` and pass " +
  '`defineCms({ storage: createPgliteStorage })`. For production, pass ' +
  '`createPostgresStorage({ ... })` against a Postgres server.'

let defaultStorageFactory: StorageFactory | null = null

/**
 * Opt-in process-wide fallback `StorageFactory`, used only when a config omits
 * `storage`. Off by default — core ships no storage, so a production app that
 * forgets `storage` still gets the `MISSING_STORAGE` error and no storage
 * package is ever imported or bundled. This exists for test harnesses and
 * single-config dev servers that want the embedded engine without repeating it
 * in every `defineCms` (e.g. `@tanstack/cms-store-postgres/testing` wires it to
 * `createPgliteStorage`). Pass `null` to clear.
 */
export function setDefaultStorageFactory(factory: StorageFactory | null): void {
  defaultStorageFactory = factory
}

/**
 * The app-configured base adapter: a ready `StorageAdapter`, or a
 * `StorageFactory` the engine resolves once (handing it the data directory it
 * should persist in). Throws a `NOT_CONFIGURED` `CmsError` naming the exact
 * import to add when `storage` is absent — core never falls back to a storage
 * package of its own. Synchronous: factories must construct without awaiting
 * (both `createPgliteStorage` and `createPostgresStorage` do).
 */
function baseAdapterFor(cfg: ResolvedCmsConfig): StorageAdapter {
  const storage = cfg.storage ?? defaultStorageFactory
  if (!storage) throw new CmsError(MISSING_STORAGE, 'NOT_CONFIGURED')
  if (typeof storage !== 'function') return storage
  let adapter = factoryAdapters.get(cfg)
  if (!adapter) {
    adapter = storage({ dataDir: `${resolveDataDir()}/pglite` })
    factoryAdapters.set(cfg, adapter)
  }
  return adapter
}

function createCompositeStorage(cfg: ResolvedCmsConfig): StorageAdapter {
  const colAdapters = new Map<string, StorageAdapter>()
  for (const col of Object.values(cfg.collections)) {
    if (col.storage) colAdapters.set(col.name, col.storage)
  }
  const allColsHaveStorage =
    Object.keys(cfg.collections).length > 0 &&
    Object.values(cfg.collections).every((c) => Boolean(c.storage))
  const allColAdaptersReadOnly = Array.from(colAdapters.values()).every((a) =>
    Boolean(a.readOnly),
  )
  const needsBaseAdapter = Boolean(cfg.storage) || !allColsHaveStorage
  // A `StorageFactory` resolves lazily (like the old embedded default), so a
  // read-only, all-collections-have-storage config never constructs it.
  let baseAdapter: StorageAdapter | null =
    typeof cfg.storage === 'function' ? null : (cfg.storage ?? null)

  function getBase(): StorageAdapter {
    if (!baseAdapter) {
      baseAdapter = baseAdapterFor(cfg)
    }
    return baseAdapter
  }

  function forCollection(collection: string): StorageAdapter {
    return colAdapters.get(collection) ?? getBase()
  }

  function distinctAdapters(includeBase: boolean): Array<StorageAdapter> {
    const set = new Set<StorageAdapter>(colAdapters.values())
    if (includeBase || baseAdapter) set.add(getBase())
    return Array.from(set)
  }

  function writableAdapters(): Array<StorageAdapter> {
    return distinctAdapters(needsBaseAdapter).filter((a) => !a.readOnly)
  }

  function slicePage<T>(
    items: Array<T>,
    page?: { limit?: number; offset?: number },
  ): Array<T> {
    const offset = Math.max(0, page?.offset ?? 0)
    if (typeof page?.limit === 'number' && page.limit >= 0) {
      return items.slice(offset, offset + page.limit)
    }
    return items.slice(offset)
  }

  const isReadOnly =
    !cfg.storage && allColsHaveStorage && allColAdaptersReadOnly

  // Async events live in one place (the base adapter), not per collection.
  const hasBase = needsBaseAdapter || Boolean(baseAdapter)
  const outbox: OutboxOps = hasBase
    ? {
        insertEvent: (r) => getBase().insertEvent?.(r) ?? Promise.resolve(),
        claimEvents: (now, limit) =>
          getBase().claimEvents?.(now, limit) ?? Promise.resolve([]),
        markEventDone: (id) =>
          getBase().markEventDone?.(id) ?? Promise.resolve(),
        markEventFailed: (id, attempts, next, error, data) =>
          getBase().markEventFailed?.(id, attempts, next, error, data) ??
          Promise.resolve(),
        deadLetterEvent: (r, error) =>
          getBase().deadLetterEvent?.(r, error) ?? Promise.resolve(),
        reclaimStaleEvents: (older) =>
          getBase().reclaimStaleEvents?.(older) ?? Promise.resolve(0),
        listDeadLetters: (page) =>
          getBase().listDeadLetters?.(page) ?? Promise.resolve([]),
        upsertSchedule: (s) =>
          getBase().upsertSchedule?.(s) ?? Promise.resolve(),
        deleteSchedulesExcept: (ids) =>
          getBase().deleteSchedulesExcept?.(ids) ?? Promise.resolve(),
        dueSchedules: (now) =>
          getBase().dueSchedules?.(now) ?? Promise.resolve([]),
        setScheduleNextRun: (id, next) =>
          getBase().setScheduleNextRun?.(id, next) ?? Promise.resolve(),
        listSchedules: () => getBase().listSchedules?.() ?? Promise.resolve([]),
      }
    : {}

  const ops: StorageOps = {
    ...outbox,
    lockCollection: (col) =>
      forCollection(col).lockCollection?.(col) ?? Promise.resolve(),
    getDocument: (collection, id) =>
      forCollection(collection).getDocument(collection, id),
    getDocuments: (collection, ids) =>
      forCollection(collection).getDocuments(collection, ids),
    findDocumentsBySlug: (collection, slug) =>
      forCollection(collection).findDocumentsBySlug(collection, slug),
    findDocumentsByLocator: (collection, locator, locale) =>
      locatorMatches(forCollection(collection), collection, locator, locale),
    count: (collection, filter) =>
      countFor(forCollection(collection), collection, filter),
    groupBy: (collection, field, filter) =>
      groupByFor(forCollection(collection), collection, field, filter),
    async queryDocuments(query) {
      if (query.collections.length === 0) return { items: [], total: 0 }
      const byAdapter = new Map<StorageAdapter, Array<string>>()
      for (const col of query.collections) {
        const a = forCollection(col)
        const list = byAdapter.get(a) ?? []
        list.push(col)
        byAdapter.set(a, list)
      }
      if (byAdapter.size === 1) {
        const [single] = byAdapter.keys()
        if (single) return single.queryDocuments(query)
      }
      const all: Array<IndexedDocumentRecord> = []
      for (const [adapter, cols] of byAdapter.entries()) {
        const res = await adapter.queryDocuments({
          ...query,
          collections: cols,
          limit: undefined,
          offset: undefined,
        })
        all.push(...res.items)
      }
      return evaluateStorageQuery(all, query)
    },
    async findDueScheduled(nowIso) {
      const out: Array<IndexedDocumentRecord> = []
      for (const a of writableAdapters()) {
        out.push(...(await a.findDueScheduled(nowIso)))
      }
      return out
    },
    async findDueUnpublish(nowIso) {
      const out: Array<IndexedDocumentRecord> = []
      for (const a of writableAdapters()) {
        out.push(...(await a.findDueUnpublish(nowIso)))
      }
      return out
    },
    async findDuePendingPublish(nowIso) {
      const out: Array<PendingRecord> = []
      for (const a of writableAdapters()) {
        out.push(...(await duePendingPublishes(a, nowIso)))
      }
      return out
    },
    putDocument: (record, index) =>
      forCollection(record.collection).putDocument(record, index),
    deleteDocument: (collection, id) =>
      forCollection(collection).deleteDocument(collection, id),
    async getPending(id) {
      for (const a of writableAdapters()) {
        const found = await a.getPending(id)
        if (found) return found
      }
      return null
    },
    getPendingFor: (collection, docId) =>
      forCollection(collection).getPendingFor(collection, docId),
    async listPending(page) {
      const adapters = writableAdapters()
      const [first] = adapters
      if (!first) return []
      if (adapters.length === 1) return first.listPending(page)
      const all: Array<PendingRecord> = []
      for (const a of adapters) {
        all.push(...(await a.listPending()))
      }
      all.sort((a, b) =>
        a.createdAt > b.createdAt ? -1 : a.createdAt < b.createdAt ? 1 : 0,
      )
      return slicePage(all, page)
    },
    listPendingCreates: (collection, locale) =>
      forCollection(collection).listPendingCreates(collection, locale),
    putPending: (record) => forCollection(record.collection).putPending(record),
    async deletePending(id) {
      for (const a of writableAdapters()) {
        await a.deletePending(id)
      }
    },
    deletePendingFor: (collection, docId) =>
      forCollection(collection).deletePendingFor(collection, docId),
    listRevisions: (collection, docId) =>
      forCollection(collection).listRevisions(collection, docId),
    maxRevision: (collection, docId) =>
      forCollection(collection).maxRevision(collection, docId),
    insertRevision: (record) =>
      forCollection(record.collection).insertRevision(record),
    // Released publishing: pending-release state is per-document (routed by
    // collection); the Release records are global, on the base adapter.
    setPendingRelease: (collection, id, pending) =>
      forCollection(collection).setPendingRelease(collection, id, pending),
    async listPendingReleaseChanges() {
      const out: Array<{
        collection: string
        id: string
        pendingReleaseRevision: number | null
        pendingReleaseUnpublish: boolean
      }> = []
      for (const a of writableAdapters()) {
        out.push(...(await a.listPendingReleaseChanges()))
      }
      return out
    },
    createRelease: (record) => getBase().createRelease(record),
    listReleases: async (limit) =>
      !needsBaseAdapter && !baseAdapter ? [] : getBase().listReleases(limit),
    getRelease: async (id) =>
      !needsBaseAdapter && !baseAdapter ? null : getBase().getRelease(id),
    getLiveRelease: async () =>
      !needsBaseAdapter && !baseAdapter ? null : getBase().getLiveRelease(),
    updateReleaseStatus: (id, status) =>
      getBase().updateReleaseStatus(id, status),
    async listAudit(page) {
      const adapters = writableAdapters()
      const [first] = adapters
      if (!first) return []
      if (adapters.length === 1) return first.listAudit(page)
      const all: Array<AuditRecord> = []
      for (const a of adapters) {
        all.push(...(await a.listAudit()))
      }
      all.sort((a, b) => (a.at > b.at ? -1 : a.at < b.at ? 1 : 0))
      return slicePage(all, page)
    },
    insertAudit: (record) =>
      // Non-document actions (no collection) go to the base adapter.
      (record.collection
        ? forCollection(record.collection)
        : getBase()
      ).insertAudit(record),
    getMedia: async (id) =>
      !needsBaseAdapter && !baseAdapter ? null : getBase().getMedia(id),
    listMedia: async (page) =>
      !needsBaseAdapter && !baseAdapter
        ? { items: [], total: 0 }
        : getBase().listMedia(page),
    putMedia: (record) => getBase().putMedia(record),
    deleteMedia: (id) => getBase().deleteMedia(id),
    async findDocumentsContaining(needle, limit = 50) {
      const out: Array<{ collection: string; id: string }> = []
      const seen = new Set<string>()
      for (const a of distinctAdapters(needsBaseAdapter)) {
        const found = await a.findDocumentsContaining(needle, limit)
        for (const item of found) {
          const key = `${item.collection}/${item.id}`
          if (seen.has(key)) continue
          seen.add(key)
          out.push(item)
          if (out.length >= limit) return out
        }
      }
      return out
    },
    getApiKeyByHash: async (hash) =>
      !needsBaseAdapter && !baseAdapter
        ? null
        : (getBase().getApiKeyByHash?.(hash) ?? null),
    listApiKeys: async () =>
      !needsBaseAdapter && !baseAdapter
        ? []
        : (getBase().listApiKeys?.() ?? []),
    putApiKey: (record) => getBase().putApiKey?.(record) ?? Promise.resolve(),
    listUserRoleMappings: async () =>
      !needsBaseAdapter && !baseAdapter
        ? []
        : (getBase().listUserRoleMappings?.() ?? []),
    getUserRoleMappingByUserId: async (userId) =>
      !needsBaseAdapter && !baseAdapter
        ? null
        : (getBase().getUserRoleMappingByUserId?.(userId) ?? null),
    getUserRoleMappingByEmail: async (email) =>
      !needsBaseAdapter && !baseAdapter
        ? null
        : (getBase().getUserRoleMappingByEmail?.(email) ?? null),
    putUserRoleMapping: (record) =>
      getBase().putUserRoleMapping?.(record) ?? Promise.resolve(),
    deleteUserRoleMapping: (id) =>
      getBase().deleteUserRoleMapping?.(id) ?? Promise.resolve(),
    getAuthUserById: async (id) =>
      !needsBaseAdapter && !baseAdapter
        ? null
        : (getBase().getAuthUserById?.(id) ?? null),
    getAuthUserByEmail: async (email) =>
      !needsBaseAdapter && !baseAdapter
        ? null
        : (getBase().getAuthUserByEmail?.(email) ?? null),
    getAuthUserByInviteTokenHash: async (hash) =>
      !needsBaseAdapter && !baseAdapter
        ? null
        : (getBase().getAuthUserByInviteTokenHash?.(hash) ?? null),
    listAuthUsers: async () =>
      !needsBaseAdapter && !baseAdapter
        ? []
        : (getBase().listAuthUsers?.() ?? []),
    putAuthUser: (record) =>
      getBase().putAuthUser?.(record) ?? Promise.resolve(),
    getMeta: async (key) => {
      if (!needsBaseAdapter && !baseAdapter) {
        return key === 'seeded' ? '1' : null
      }
      return getBase().getMeta(key)
    },
    setMeta: async (key, value) => {
      if (!needsBaseAdapter && !baseAdapter && key === 'seeded') return
      await getBase().setMeta(key, value)
    },
  }

  return {
    version: 1,
    name: 'composite',
    transactionMode: distinctAdapters(needsBaseAdapter).some(
      (adapter) => adapter.transactionMode === 'batch',
    )
      ? 'batch'
      : distinctAdapters(needsBaseAdapter).filter(
            (adapter) => !adapter.readOnly,
          ).length > 1
        ? 'composite'
        : 'atomic',
    ...(isReadOnly ? { readOnly: true } : {}),
    ...ops,
    async init() {
      for (const a of distinctAdapters(needsBaseAdapter)) {
        await a.init()
      }
    },
    async ensureIndexes(fields) {
      if (needsBaseAdapter || baseAdapter) {
        await getBase().ensureIndexes?.(fields)
      }
      for (const col of Object.values(cfg.collections)) {
        if (!col.storage || isCollectionReadOnly(col)) continue
        if (col.storage === baseAdapter) continue
        const colFields = col.fields
          .filter((f) => f.index || f.unique)
          .map((f) => f.name)
        if (colFields.length > 0) {
          await col.storage.ensureIndexes?.(colFields)
        }
      }
    },
    async ensureUniqueIndexes(specs) {
      const byAdapter = new Map<
        StorageAdapter,
        Array<{ collection: string; field: string }>
      >()
      for (const a of writableAdapters()) byAdapter.set(a, [])
      for (const spec of specs) {
        byAdapter.get(forCollection(spec.collection))?.push(spec)
      }
      const errors: Array<unknown> = []
      for (const [a, list] of byAdapter) {
        await a.ensureUniqueIndexes?.(list).catch((err) => errors.push(err))
      }
      if (errors[0]) throw errors[0]
    },
    async schemaStatus() {
      const adapters = distinctAdapters(needsBaseAdapter).filter(
        (a) => !a.readOnly && a.schemaStatus,
      )
      if (adapters.length === 0) return { current: 0, latest: 0 }
      let current = Number.POSITIVE_INFINITY
      let latest = 0
      for (const a of adapters) {
        const readStatus = a.schemaStatus
        if (!readStatus) continue
        const status = await readStatus()
        current = Math.min(current, status.current)
        latest = Math.max(latest, status.latest)
      }
      return {
        current: current === Number.POSITIVE_INFINITY ? 0 : current,
        latest,
      }
    },
    ...(isReadOnly
      ? {}
      : {
          async migrate() {
            const applied = new Set<number>()
            for (const a of distinctAdapters(needsBaseAdapter)) {
              if (a.readOnly) continue
              if (a.migrate) {
                for (const version of await a.migrate()) applied.add(version)
              } else {
                await a.init()
              }
            }
            return [...applied].sort((a, b) => a - b)
          },
        }),
    async backup(filePath: string) {
      const adapters = distinctAdapters(needsBaseAdapter)
      const [only] = adapters
      if (adapters.length === 1 && only?.backup) {
        await only.backup(filePath)
        return
      }
      throw new Error(
        'Refusing a single database snapshot: content is spread across multiple storage adapters.',
      )
    },
    async transaction<T>(fn: (tx: StorageOps) => Promise<T>): Promise<T> {
      const adapters = writableAdapters()
      const transactions = new Map<StorageAdapter, StorageOps>()
      const run = async (index: number): Promise<T> => {
        const adapter = adapters[index]
        if (adapter)
          return adapter.transaction(async (tx) => {
            transactions.set(adapter, tx)
            return run(index + 1)
          })
        const baseTx = baseAdapter
          ? (transactions.get(baseAdapter) ?? baseAdapter)
          : ops
        const txFor = (col: string): StorageOps => {
          const a = forCollection(col)
          return transactions.get(a) ?? a
        }
        const txWritable = (): Array<StorageOps> =>
          adapters.map((adapter) => transactions.get(adapter) ?? adapter)
        const txOps: StorageOps = {
          ...ops,
          lockCollection: (col) =>
            txFor(col).lockCollection?.(col) ?? Promise.resolve(),
          getDocument: (col, id) => txFor(col).getDocument(col, id),
          getDocuments: (col, ids) => txFor(col).getDocuments(col, ids),
          findDocumentsBySlug: (col, slug) =>
            txFor(col).findDocumentsBySlug(col, slug),
          findDocumentsByLocator: (col, locator, locale) =>
            locatorMatches(txFor(col), col, locator, locale),
          count: (col, filter) => countFor(txFor(col), col, filter),
          groupBy: (col, field, filter) =>
            groupByFor(txFor(col), col, field, filter),
          async queryDocuments(query) {
            if (query.collections.length === 0) return { items: [], total: 0 }
            const [firstCol] = query.collections
            if (
              firstCol &&
              query.collections.every(
                (col) => forCollection(col) === forCollection(firstCol),
              )
            ) {
              return txFor(firstCol).queryDocuments(query)
            }
            const all: Array<IndexedDocumentRecord> = []
            for (const col of query.collections) {
              const res = await txFor(col).queryDocuments({
                collections: [col],
                publishedOnly: query.publishedOnly,
                locale: query.locale,
                search: query.search,
                where: query.where,
              })
              all.push(...res.items)
            }
            return evaluateStorageQuery(all, query)
          },
          putDocument: (rec, idx) =>
            txFor(rec.collection).putDocument(rec, idx),
          deleteDocument: (col, id) => txFor(col).deleteDocument(col, id),
          async getPending(id) {
            for (const a of txWritable()) {
              const found = await a.getPending(id)
              if (found) return found
            }
            return null
          },
          getPendingFor: (col, docId) => txFor(col).getPendingFor(col, docId),
          async listPending(page) {
            const adapters = txWritable()
            const [first] = adapters
            if (!first) return []
            if (adapters.length === 1) return first.listPending(page)
            const all: Array<PendingRecord> = []
            for (const a of adapters) {
              all.push(...(await a.listPending()))
            }
            all.sort((a, b) =>
              a.createdAt > b.createdAt
                ? -1
                : a.createdAt < b.createdAt
                  ? 1
                  : 0,
            )
            return slicePage(all, page)
          },
          listPendingCreates: (col, locale) =>
            txFor(col).listPendingCreates(col, locale),
          putPending: (rec) => txFor(rec.collection).putPending(rec),
          async deletePending(id) {
            for (const a of txWritable()) {
              await a.deletePending(id)
            }
          },
          deletePendingFor: (col, docId) =>
            txFor(col).deletePendingFor(col, docId),
          listRevisions: (col, docId) => txFor(col).listRevisions(col, docId),
          maxRevision: (col, docId) => txFor(col).maxRevision(col, docId),
          insertRevision: (rec) => txFor(rec.collection).insertRevision(rec),
          setPendingRelease: (col, id, pending) =>
            txFor(col).setPendingRelease(col, id, pending),
          async listPendingReleaseChanges() {
            const out: Array<{
              collection: string
              id: string
              pendingReleaseRevision: number | null
              pendingReleaseUnpublish: boolean
            }> = []
            for (const a of txWritable()) {
              out.push(...(await a.listPendingReleaseChanges()))
            }
            return out
          },
          createRelease: (rec) => baseTx.createRelease(rec),
          listReleases: (limit) => baseTx.listReleases(limit),
          getRelease: (id) => baseTx.getRelease(id),
          getLiveRelease: () => baseTx.getLiveRelease(),
          updateReleaseStatus: (id, status) =>
            baseTx.updateReleaseStatus(id, status),
          async listAudit(page) {
            const adapters = txWritable()
            const [first] = adapters
            if (!first) return []
            if (adapters.length === 1) return first.listAudit(page)
            const all: Array<AuditRecord> = []
            for (const a of adapters) {
              all.push(...(await a.listAudit()))
            }
            all.sort((a, b) => (a.at > b.at ? -1 : a.at < b.at ? 1 : 0))
            return slicePage(all, page)
          },
          insertAudit: (rec) =>
            // Non-document actions (no collection) go to the base adapter.
            (rec.collection ? txFor(rec.collection) : baseTx).insertAudit(rec),
          getMedia: (id) => baseTx.getMedia(id),
          listMedia: (page) => baseTx.listMedia(page),
          putMedia: (rec) => baseTx.putMedia(rec),
          deleteMedia: (id) => baseTx.deleteMedia(id),
          getApiKeyByHash: async (hash) =>
            baseTx.getApiKeyByHash?.(hash) ?? null,
          listApiKeys: async () => baseTx.listApiKeys?.() ?? [],
          putApiKey: (rec) => baseTx.putApiKey?.(rec) ?? Promise.resolve(),
          listUserRoleMappings: async () =>
            baseTx.listUserRoleMappings?.() ?? [],
          getUserRoleMappingByUserId: async (userId) =>
            baseTx.getUserRoleMappingByUserId?.(userId) ?? null,
          getUserRoleMappingByEmail: async (email) =>
            baseTx.getUserRoleMappingByEmail?.(email) ?? null,
          putUserRoleMapping: (rec) =>
            baseTx.putUserRoleMapping?.(rec) ?? Promise.resolve(),
          deleteUserRoleMapping: (id) =>
            baseTx.deleteUserRoleMapping?.(id) ?? Promise.resolve(),
          getAuthUserById: async (id) => baseTx.getAuthUserById?.(id) ?? null,
          getAuthUserByEmail: async (email) =>
            baseTx.getAuthUserByEmail?.(email) ?? null,
          getAuthUserByInviteTokenHash: async (hash) =>
            baseTx.getAuthUserByInviteTokenHash?.(hash) ?? null,
          listAuthUsers: async () => baseTx.listAuthUsers?.() ?? [],
          putAuthUser: (rec) => baseTx.putAuthUser?.(rec) ?? Promise.resolve(),
          getMeta: (k) => baseTx.getMeta(k),
          setMeta: (k, v) => baseTx.setMeta(k, v),
          // Event rows commit with the content change, inside the base tx.
          insertEvent: (r) => baseTx.insertEvent?.(r) ?? Promise.resolve(),
        }
        return fn(txOps)
      }
      return run(0)
    },
    async close() {
      for (const a of distinctAdapters(false)) {
        await a.close()
      }
    },
  }
}

/** The adapter configured via `defineCms({ storage })`, per-collection storage, or the default SQLite file store. */
export function resolveStorageAdapter(): StorageAdapter {
  const cfg = getCmsConfig()
  const hasPerCollectionStorage = Object.values(cfg.collections).some((c) =>
    Boolean(c.storage),
  )
  if (hasPerCollectionStorage) {
    let composite = compositeAdapters.get(cfg)
    if (!composite) {
      composite = createCompositeStorage(cfg)
      compositeAdapters.set(cfg, composite)
    }
    return composite
  }
  return baseAdapterFor(cfg)
}

function indexedFields(): Array<string> {
  return Object.values(getCmsConfig().collections)
    .filter((c) => !isCollectionReadOnly(c) && !c.storage)
    .flatMap((c) =>
      c.fields.filter((f) => f.index || f.unique).map((f) => f.name),
    )
}

/** Every writable collection's `unique: true` fields. */
export function uniqueFieldSpecs(): Array<{
  collection: string
  field: string
}> {
  return Object.values(getCmsConfig().collections)
    .filter((c) => !isCollectionReadOnly(c))
    .flatMap((c) =>
      c.fields
        .filter((f) => f.unique)
        .map((f) => ({ collection: c.name, field: f.name })),
    )
}

/**
 * Create database unique indexes. Existing duplicates only warn: the engine
 * still checks uniqueness on every write, and the site keeps booting.
 */
async function ensureUniqueIndexes(adapter: StorageAdapter): Promise<void> {
  if (!adapter.ensureUniqueIndexes || adapter.readOnly) return
  try {
    await adapter.ensureUniqueIndexes(uniqueFieldSpecs())
  } catch (err) {
    cmsLogger().warn(
      `[tanstack-cms] ${err instanceof Error ? err.message : String(err)}`,
    )
  }
}

const warnedPerProcess = new WeakSet<ResolvedCmsConfig>()

/**
 * In production, warn once per config when rate limits or webhooks are set
 * up without a shared `security.rateLimitStore`: both then live in one
 * process, which multi-instance deployments need to know.
 */
function warnPerProcessState(config: ResolvedCmsConfig): void {
  if (process.env.NODE_ENV !== 'production') return
  if (warnedPerProcess.has(config) || config.security?.rateLimitStore) return
  const limits = config.security?.rateLimits !== undefined
  const hooks = Boolean(config.webhooks?.length)
  if (!limits && !hooks) return
  warnedPerProcess.add(config)
  cmsLogger().warn(
    `[tanstack-cms] ${[limits && 'security.rateLimits', hooks && 'webhooks'].filter(Boolean).join(' and ')} ` +
      'run per process: rate-limit counters are not shared between instances, and webhook ' +
      'deliveries are best-effort from the instance that made the change. Set ' +
      'security.rateLimitStore to a shared store when running more than one instance ' +
      '(see "Deployment topologies" in the production guide).',
  )
}

/** Ready-to-use storage: migrated, seeded, and with due schedules published. */
export async function getStorage(options?: {
  /** Dispatcher internals must not kick themselves while acquiring storage. */
  dispatch?: boolean
}): Promise<StorageAdapter> {
  const adapter = resolveStorageAdapter()
  let init = ready.get(adapter)
  if (!init) {
    warnPerProcessState(getCmsConfig())
    init = (async () => {
      await adapter.init()
      await adapter.ensureIndexes?.(indexedFields())
      await ensureUniqueIndexes(adapter)
      await ensureLocatorIndex(adapter)
      await seedIfNeeded(adapter)
    })()
    ready.set(adapter, init)
    init.catch(() => ready.delete(adapter))
  }
  await init
  const now = Date.now()
  if (
    scheduledSweep &&
    !adapter.readOnly &&
    now - (lastScheduledRun.get(adapter) ?? 0) >= SCHEDULE_SWEEP_INTERVAL_MS
  ) {
    lastScheduledRun.set(adapter, now)
    await scheduledSweep(adapter)
  }
  // Fire-and-forget: deliver any pending events without blocking this caller.
  if (options?.dispatch !== false && !adapter.readOnly) {
    try {
      notifyStorageCommit()
    } catch {
      // the dispatcher owns its own error handling
    }
  }
  return adapter
}

/** Close every adapter this process opened (tests, graceful shutdown). */
export async function closeAllStorage(): Promise<void> {
  await Promise.all(dispatchLoading.values())
  await dispatchStop?.()
  const adapters = new Set<StorageAdapter>(factoryAdapters.values())
  try {
    const cfg = getCmsConfig()
    // A factory's adapter is already in `factoryAdapters`; add only a ready one.
    if (cfg.storage && typeof cfg.storage !== 'function')
      adapters.add(cfg.storage)
    for (const col of Object.values(cfg.collections)) {
      if (col.storage) adapters.add(col.storage)
    }
    const comp = compositeAdapters.get(cfg)
    if (comp) {
      ready.delete(comp)
      lastScheduledRun.delete(comp)
      compositeAdapters.delete(cfg)
    }
  } catch {
    // no config registered
  }
  for (const adapter of adapters) {
    ready.delete(adapter)
    lastScheduledRun.delete(adapter)
    try {
      await adapter.close()
    } catch {
      // already closed
    }
  }
  factoryAdapters.clear()
}

interface LegacyStore {
  documents?: Record<string, Record<string, Doc>>
  pending?: Record<string, Omit<PendingRecord, 'source'>>
  audit?: Array<AuditRecord>
}

function readLegacyJson(): LegacyStore | null {
  const file = join(resolveDataDir(), 'cms.json')
  if (!existsSync(file)) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as LegacyStore
  } catch {
    return null
  }
}

async function seedIfNeeded(adapter: StorageAdapter): Promise<void> {
  if (adapter.readOnly) return
  if ((await adapter.getMeta('seeded')) === '1') return
  const legacy = getCmsConfig().storage ? null : readLegacyJson()
  const documents = legacy?.documents ?? getCmsConfig().seed?.documents ?? {}
  const now = new Date().toISOString()

  await adapter.transaction(async (tx) => {
    if ((await tx.getMeta('seeded')) === '1') return
    for (const [collection, docs] of Object.entries(documents)) {
      if (isCollectionReadOnly(collection)) continue
      for (const [id, raw] of Object.entries(docs)) {
        const revision = typeof raw._revision === 'number' ? raw._revision : 1
        const updatedAt =
          typeof raw._updatedAt === 'string' ? raw._updatedAt : now
        const doc: Doc = { ...raw, _revision: revision, _updatedAt: updatedAt }
        await tx.putDocument(
          { collection, id, doc, updatedAt },
          denormalize(collection, id, doc),
        )
        await tx.insertRevision({
          id: randomUUID(),
          collection,
          docId: id,
          revision,
          doc,
          actor: 'seed',
          summary: 'Initial revision',
          createdAt: updatedAt,
        })
      }
    }
    for (const p of Object.values(legacy?.pending ?? {})) {
      if (isCollectionReadOnly(p.collection)) continue
      await tx.putPending({ ...p, source: 'agent' })
    }
    for (const a of legacy?.audit ?? []) {
      if (isCollectionReadOnly(a.collection)) continue
      await tx.insertAudit(a)
    }
    await tx.setMeta('seeded', '1')
  })
}
