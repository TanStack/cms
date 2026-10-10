/**
 * Resolves the active `StorageAdapter` for the registered CMS config and
 * prepares it for use: schema migrations, first-run seeding (from
 * `defineCms({ seed })` or a legacy `<dataDir>/cms.json`), and throttled
 * scheduled publishing.
 *
 * When individual collections declare their own `storage` (for example
 * `markdownStorage({ dir })`), a composite adapter routes operations for those
 * collections to their dedicated adapter while delegating everything else to
 * the CMS-level adapter.
 *
 * Server-only.
 */
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cmsLogger, getCmsConfig } from '../config'
import { isCollectionReadOnly } from '../schema'
import { evaluateStorageQuery } from '../storage/markdown'
import {
  defaultSqlitePath,
  resolveDataDir,
  sqliteStorage,
} from '../storage/node-sqlite'
import { denormalize } from './indexing'
import type { CmsConfig } from '../config'
import type { Doc } from '../schema'
import type {
  AuditRecord,
  IndexedDocumentRecord,
  PendingRecord,
  StorageAdapter,
  StorageOps,
} from '../storage/types'

const defaultAdapters = new Map<string, StorageAdapter>()
const compositeAdapters = new WeakMap<CmsConfig, StorageAdapter>()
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

function getDefaultSqliteAdapter(): StorageAdapter {
  const path = defaultSqlitePath()
  let adapter = defaultAdapters.get(path)
  if (!adapter) {
    adapter = sqliteStorage({ path })
    defaultAdapters.set(path, adapter)
  }
  return adapter
}

function createCompositeStorage(cfg: CmsConfig): StorageAdapter {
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
  let baseAdapter: StorageAdapter | null = cfg.storage ?? null

  function getBase(): StorageAdapter {
    if (!baseAdapter) {
      baseAdapter = getDefaultSqliteAdapter()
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

  const isReadOnly =
    !cfg.storage && allColsHaveStorage && allColAdaptersReadOnly

  const ops: StorageOps = {
    getDocument: (collection, id) =>
      forCollection(collection).getDocument(collection, id),
    getDocuments: (collection, ids) =>
      forCollection(collection).getDocuments(collection, ids),
    findDocumentsBySlug: (collection, slug) =>
      forCollection(collection).findDocumentsBySlug(collection, slug),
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
      for (const a of distinctAdapters(needsBaseAdapter)) {
        if (a.readOnly) continue
        out.push(...(await a.findDueScheduled(nowIso)))
      }
      return out
    },
    async findDueUnpublish(nowIso) {
      const out: Array<IndexedDocumentRecord> = []
      for (const a of distinctAdapters(needsBaseAdapter)) {
        if (a.readOnly) continue
        out.push(...(await a.findDueUnpublish(nowIso)))
      }
      return out
    },
    putDocument: (record, index) =>
      forCollection(record.collection).putDocument(record, index),
    deleteDocument: (collection, id) =>
      forCollection(collection).deleteDocument(collection, id),
    getPending: async (id) =>
      !needsBaseAdapter && !baseAdapter ? null : getBase().getPending(id),
    getPendingFor: (collection, docId) =>
      forCollection(collection).getPendingFor(collection, docId),
    listPending: async (page) =>
      !needsBaseAdapter && !baseAdapter ? [] : getBase().listPending(page),
    listPendingCreates: (collection, locale) =>
      forCollection(collection).listPendingCreates(collection, locale),
    putPending: (record) => forCollection(record.collection).putPending(record),
    deletePending: async (id) => {
      if (!needsBaseAdapter && !baseAdapter) return
      await getBase().deletePending(id)
    },
    deletePendingFor: (collection, docId) =>
      forCollection(collection).deletePendingFor(collection, docId),
    listRevisions: (collection, docId) =>
      forCollection(collection).listRevisions(collection, docId),
    maxRevision: (collection, docId) =>
      forCollection(collection).maxRevision(collection, docId),
    insertRevision: (record) =>
      forCollection(record.collection).insertRevision(record),
    listAudit: async (page) =>
      !needsBaseAdapter && !baseAdapter ? [] : getBase().listAudit(page),
    insertAudit: (record) =>
      forCollection(record.collection).insertAudit(record),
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
        : getBase().getApiKeyByHash(hash),
    listApiKeys: async () =>
      !needsBaseAdapter && !baseAdapter ? [] : getBase().listApiKeys(),
    putApiKey: (record) => getBase().putApiKey(record),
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
    name: 'composite',
    ...(isReadOnly ? { readOnly: true } : {}),
    ...ops,
    async init() {
      for (const a of distinctAdapters(needsBaseAdapter)) {
        await a.init()
      }
    },
    async ensureIndexes(fields) {
      for (const a of distinctAdapters(needsBaseAdapter)) {
        await a.ensureIndexes?.(fields)
      }
    },
    async transaction(fn) {
      if (!needsBaseAdapter && !baseAdapter) {
        return fn(ops)
      }
      return getBase().transaction(async (baseTx) => {
        const txOps: StorageOps = {
          ...ops,
          getDocument: (col, id) =>
            colAdapters.has(col)
              ? forCollection(col).getDocument(col, id)
              : baseTx.getDocument(col, id),
          putDocument: (rec, idx) =>
            colAdapters.has(rec.collection)
              ? forCollection(rec.collection).putDocument(rec, idx)
              : baseTx.putDocument(rec, idx),
          deleteDocument: (col, id) =>
            colAdapters.has(col)
              ? forCollection(col).deleteDocument(col, id)
              : baseTx.deleteDocument(col, id),
          getPending: (id) => baseTx.getPending(id),
          getPendingFor: (col, docId) =>
            colAdapters.has(col)
              ? forCollection(col).getPendingFor(col, docId)
              : baseTx.getPendingFor(col, docId),
          putPending: (rec) =>
            colAdapters.has(rec.collection)
              ? forCollection(rec.collection).putPending(rec)
              : baseTx.putPending(rec),
          deletePending: (id) => baseTx.deletePending(id),
          deletePendingFor: (col, docId) =>
            colAdapters.has(col)
              ? forCollection(col).deletePendingFor(col, docId)
              : baseTx.deletePendingFor(col, docId),
          maxRevision: (col, docId) =>
            colAdapters.has(col)
              ? forCollection(col).maxRevision(col, docId)
              : baseTx.maxRevision(col, docId),
          insertRevision: (rec) =>
            colAdapters.has(rec.collection)
              ? forCollection(rec.collection).insertRevision(rec)
              : baseTx.insertRevision(rec),
          insertAudit: (rec) =>
            colAdapters.has(rec.collection)
              ? forCollection(rec.collection).insertAudit(rec)
              : baseTx.insertAudit(rec),
          getMeta: (k) => baseTx.getMeta(k),
          setMeta: (k, v) => baseTx.setMeta(k, v),
        }
        return fn(txOps)
      })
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
  if (cfg.storage) return cfg.storage
  return getDefaultSqliteAdapter()
}

function indexedFields(): Array<string> {
  return Object.values(getCmsConfig().collections)
    .filter((c) => !isCollectionReadOnly(c))
    .flatMap((c) =>
      c.fields.filter((f) => f.index || f.unique).map((f) => f.name),
    )
}

const warnedPerProcess = new WeakSet<CmsConfig>()

/**
 * In production, warn once per config when rate limits or webhooks are set
 * up without a shared `security.rateLimitStore`: both then live in one
 * process, which multi-instance deployments need to know.
 */
function warnPerProcessState(config: CmsConfig): void {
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
export async function getStorage(): Promise<StorageAdapter> {
  const adapter = resolveStorageAdapter()
  let init = ready.get(adapter)
  if (!init) {
    warnPerProcessState(getCmsConfig())
    init = (async () => {
      await adapter.init()
      await adapter.ensureIndexes?.(indexedFields())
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
  return adapter
}

/** Close every adapter this process opened (tests, graceful shutdown). */
export async function closeAllStorage(): Promise<void> {
  const adapters = new Set<StorageAdapter>(defaultAdapters.values())
  try {
    const cfg = getCmsConfig()
    if (cfg.storage) adapters.add(cfg.storage)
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
  defaultAdapters.clear()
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
