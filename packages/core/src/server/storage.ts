/**
 * Resolves the active `StorageAdapter` for the registered CMS config and
 * prepares it for use: schema migrations, first-run seeding (from
 * `defineCms({ seed })` or a legacy `<dataDir>/cms.json`), and throttled
 * scheduled publishing.
 *
 * Server-only.
 */
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getCmsConfig } from '../config'
import {
  defaultSqlitePath,
  resolveDataDir,
  sqliteStorage,
} from '../storage/node-sqlite'
import { denormalize } from './indexing'
import type { Doc } from '../schema'
import type {
  AuditRecord,
  PendingRecord,
  StorageAdapter,
} from '../storage/types'

const defaultAdapters = new Map<string, StorageAdapter>()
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

/** The adapter configured via `defineCms({ storage })`, or the default SQLite file store. */
export function resolveStorageAdapter(): StorageAdapter {
  const configured = getCmsConfig().storage
  if (configured) return configured
  const path = defaultSqlitePath()
  let adapter = defaultAdapters.get(path)
  if (!adapter) {
    adapter = sqliteStorage({ path })
    defaultAdapters.set(path, adapter)
  }
  return adapter
}

function indexedFields(): Array<string> {
  return Object.values(getCmsConfig().collections).flatMap((c) =>
    c.fields.filter((f) => f.index || f.unique).map((f) => f.name),
  )
}

/** Ready-to-use storage: migrated, seeded, and with due schedules published. */
export async function getStorage(): Promise<StorageAdapter> {
  const adapter = resolveStorageAdapter()
  let init = ready.get(adapter)
  if (!init) {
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
    const configured = getCmsConfig().storage
    if (configured) adapters.add(configured)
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
  if ((await adapter.getMeta('seeded')) === '1') return
  const legacy = getCmsConfig().storage ? null : readLegacyJson()
  const documents = legacy?.documents ?? getCmsConfig().seed?.documents ?? {}
  const now = new Date().toISOString()

  await adapter.transaction(async (tx) => {
    if ((await tx.getMeta('seeded')) === '1') return
    for (const [collection, docs] of Object.entries(documents)) {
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
      await tx.putPending({ ...p, source: 'agent' })
    }
    for (const a of legacy?.audit ?? []) {
      await tx.insertAudit(a)
    }
    await tx.setMeta('seeded', '1')
  })
}
