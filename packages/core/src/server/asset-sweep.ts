/**
 * The asset orphan-sweep: a reconciliation job that keeps the byte store and
 * the `asset` document collection in agreement. Two kinds of orphan arise once
 * bytes and metadata live in separate stores (see `DESIGN-assets-as-collection.md`
 * §4):
 *
 *  1. A blob in the `MediaAdapter` with **no** backing asset document — a
 *     crashed upload (blob written, document commit never ran), a rejected
 *     staged upload whose cleanup failed, or a stray file. These waste storage.
 *  2. A blob whose asset document was **purged** but whose bytes lingered — a
 *     crash between the document purge and the `deleteAssetBlob` call.
 *
 * Both reduce to the same question: *does any live-or-trashed asset document (or
 * a pending asset create) still reference this blob key?* If not, and the blob
 * is older than the grace period, it is deleted. Trashed assets retain their
 * bytes (restore must work), so they count as "in use" here.
 *
 * The sweep is idempotent, safe to run repeatedly and concurrently (deleting an
 * already-gone key is a no-op), honors a configurable grace period so in-flight
 * uploads are never touched, caps deletions per run, and logs everything it
 * removes. It is wired into the event/cron dispatcher as a built-in handler
 * (`defineCms({ assets: { orphanSweep: { enabled: true } } })`).
 *
 * Server-only.
 */
import { cmsLogger, getCmsConfig } from '../config'
import { assetCollectionName } from '../assets'
import { defineEventHandler } from '../events'
import { getStorage } from './storage'
import { resolveMediaAdapter } from './media-store'
import type { CmsOrphanSweepConfig } from '../config'
import type { EventHandlerDefinition } from '../events'

/** Stable id for the built-in sweep handler (used by the cron dispatcher). */
export const ORPHAN_SWEEP_HANDLER_ID = 'asset:orphan-sweep'

const DEFAULTS = {
  schedule: '17 4 * * *',
  graceMs: 24 * 60 * 60 * 1000,
  maxDeletesPerRun: 1000,
} as const

function settings(): Required<Omit<CmsOrphanSweepConfig, 'enabled'>> & {
  enabled: boolean
} {
  const cfg = getCmsConfig().assets?.orphanSweep ?? {}
  return {
    enabled: cfg.enabled ?? false,
    schedule: cfg.schedule ?? DEFAULTS.schedule,
    graceMs: Math.max(0, cfg.graceMs ?? DEFAULTS.graceMs),
    maxDeletesPerRun: Math.max(
      1,
      cfg.maxDeletesPerRun ?? DEFAULTS.maxDeletesPerRun,
    ),
  }
}

/** Outcome of a sweep run, for logging / tests. */
export interface OrphanSweepResult {
  /** Blob keys enumerated from the adapter (0 when it can't list). */
  scanned: number
  /** Keys still referenced by an asset document or pending create (kept). */
  inUse: number
  /** Orphaned keys younger than the grace period (kept this run). */
  withinGrace: number
  /** Orphaned keys deleted this run. */
  deleted: Array<string>
  /** True when the per-run deletion cap was hit (more orphans may remain). */
  capped: boolean
}

/**
 * Collect every blob key an asset currently depends on: the `blobKey` of every
 * asset document (live *and* trashed — trash retains bytes), of every pending
 * asset create (uploaded but awaiting review), and every legacy `media` row's
 * key (the dual-store the delete path still writes during the transition).
 */
async function liveBlobKeys(collection: string): Promise<Set<string>> {
  const storage = await getStorage()
  const keys = new Set<string>()
  const addKey = (value: unknown): void => {
    if (typeof value === 'string' && value.length > 0) keys.add(value)
  }

  // Asset documents, including trashed ones (they keep their bytes).
  const PAGE = 500
  for (let offset = 0; ; offset += PAGE) {
    const { items } = await storage.queryDocuments({
      collections: [collection],
      includeDeleted: true,
      limit: PAGE,
      offset,
    })
    for (const row of items) addKey(row.doc.blobKey)
    if (items.length < PAGE) break
  }

  // Pending asset creates: the blob exists but the document hasn't committed.
  for (const pending of await storage.listPendingCreates(collection)) {
    addKey(pending.after.blobKey)
  }
  // Any other staged asset proposal (e.g. a metadata edit) could in principle
  // carry a different blobKey; include them defensively.
  for (const pending of await storage.listPending()) {
    if (pending.collection === collection) addKey(pending.after.blobKey)
  }

  // Legacy `media` rows (dual store during the transition).
  const media = await storage.listMedia({ limit: 500, offset: 0 })
  for (const record of media.items) addKey(record.key)

  return keys
}

/**
 * Reconcile the byte store against the asset collection: delete blobs no asset
 * document (live, trashed, or pending) references, once they are older than the
 * grace period. Idempotent and safe to run repeatedly. Returns what it removed.
 *
 * Requires a `MediaAdapter` that can `list()`; without one (some remote stores)
 * the sweep is a logged no-op, because the orphan set can't be enumerated.
 */
export async function sweepAssetOrphans(options?: {
  /** Reference time; defaults to now. The grace window is measured from here. */
  now?: Date
  /** Override the configured grace period (ms). */
  graceMs?: number
  /** Override the configured per-run deletion cap. */
  maxDeletes?: number
}): Promise<OrphanSweepResult> {
  const log = cmsLogger()
  const result: OrphanSweepResult = {
    scanned: 0,
    inUse: 0,
    withinGrace: 0,
    deleted: [],
    capped: false,
  }
  const adapter = resolveMediaAdapter()
  if (!adapter.list) {
    log.warn(
      `[tanstack-cms] asset orphan-sweep skipped: media adapter "${adapter.name}" cannot list() objects`,
    )
    return result
  }

  const resolved = settings()
  const graceMs = options?.graceMs ?? resolved.graceMs
  const maxDeletes = options?.maxDeletes ?? resolved.maxDeletesPerRun
  const now = options?.now ?? new Date()
  const cutoff = now.getTime() - graceMs

  const inUse = await liveBlobKeys(assetCollectionName())

  for await (const entry of adapter.list()) {
    result.scanned++
    if (inUse.has(entry.key)) {
      result.inUse++
      continue
    }
    // Age check: only sweep blobs older than the grace window, so a blob whose
    // document commit is still in flight (or a just-recovered crash) survives.
    // A missing `lastModified` is treated as old enough (can't prove it young).
    const modified = entry.lastModified?.getTime() ?? 0
    if (modified > cutoff) {
      result.withinGrace++
      continue
    }
    if (result.deleted.length >= maxDeletes) {
      result.capped = true
      break
    }
    try {
      await adapter.delete(entry.key)
      result.deleted.push(entry.key)
      log.info(
        `[tanstack-cms] asset orphan-sweep deleted orphaned blob "${entry.key}" (${entry.size} bytes, no backing asset document)`,
      )
    } catch (error) {
      log.warn(
        `[tanstack-cms] asset orphan-sweep failed to delete "${entry.key}"`,
        error,
      )
    }
  }

  if (result.deleted.length > 0 || result.capped) {
    log.info(
      `[tanstack-cms] asset orphan-sweep: scanned ${result.scanned}, in-use ${result.inUse}, within-grace ${result.withinGrace}, deleted ${result.deleted.length}${result.capped ? ' (capped — rerun to continue)' : ''}`,
    )
  }
  return result
}

/**
 * The built-in cron handler that runs the sweep on a schedule, injected into
 * every config by `applyPlugins`. It runs only when `assets.orphanSweep.enabled`
 * is set; otherwise `run` returns immediately (the schedule still exists but is
 * inert), so toggling the flag needs no restart logic.
 */
export function orphanSweepHandler(): EventHandlerDefinition {
  return defineEventHandler({
    id: ORPHAN_SWEEP_HANDLER_ID,
    on: 'cron',
    schedule: settings().schedule,
    run: async () => {
      if (!settings().enabled) return
      await sweepAssetOrphans()
    },
  })
}
