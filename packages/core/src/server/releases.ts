/**
 * Released publishing (`defineCms({ publishing: releasedPublishing() })`): the
 * server side of the `releases.*` operations. A publish marks a document
 * pending (see the effect executor, D6); `goLive` applies every pending change
 * across all collections in one transaction, records an immutable Release, and
 * emits `release.live`. `rollback` undoes the latest release.
 *
 * These reuse core's own live-write primitives (`sealVisibility`,
 * `writeDocument`, `recordRevision`, the outbox) directly — they do NOT route
 * back through the ops layer or the document-state strategies (spec §5).
 *
 * Server-only.
 */
import { createHash, randomUUID } from 'node:crypto'
import { getCmsConfig } from '../config'
import { CmsError } from '../errors'
import { relationTarget } from '../schema'
import { upgradeStoredDoc } from './content-migrations'
import { getStorage } from './storage'
import { sealVisibility } from './store/document-state'
import {
  assertBeforeCommitAtomic,
  lockBeforeCommitCollections,
  recordRevision,
  runBeforeCommit,
  writeDocument,
} from './store/internal'
import type { DeferredBeforeCommitChange } from './store/internal'
import { enqueueDocumentChange, enqueueEvent } from './outbox'
import type { Doc } from '../schema'
import type {
  IndexedDocumentRecord,
  ReleaseManifestEntry,
  ReleaseRecord,
  StorageOps,
} from '../storage/types'

/** A single document's pending-release change, as `releases.pending` reports it. */
export interface PendingChange {
  collection: string
  id: string
  action: 'publish' | 'unpublish'
  /** The revision that will go live (publish), or `null` (unpublish). */
  revision: number | null
  /** The document's current live revision, `null` if it is not live. */
  previousLiveRevision: number | null
}

/** One preflight failure, named so the caller can fix it. */
export interface ReleasePreflightIssue {
  collection: string
  id: string
  /** `'revision'` — the pending revision is missing; `'relation'` — a target isn't live. */
  kind: 'revision' | 'relation'
  message: string
  /** For a relation issue: the field and the target it points at. */
  field?: string
  target?: { collection: string; id: string }
}

export function isReleasedMode(): boolean {
  return (getCmsConfig().publishing?.kind ?? 'live') === 'released'
}

function assertReleasedMode(): void {
  if (!isReleasedMode())
    throw new CmsError(
      'Publishing is in live mode; releases are disabled.',
      'PUBLISHING_LIVE_MODE',
    )
}

function byCollectionId<T extends { collection: string; id: string }>(
  a: T,
  b: T,
): number {
  const ka = `${a.collection}\0${a.id}`
  const kb = `${b.collection}\0${b.id}`
  return ka < kb ? -1 : ka > kb ? 1 : 0
}

function liveRevision(live: IndexedDocumentRecord | null): number | null {
  if (!live?.published) return null
  return typeof live.doc._revision === 'number' ? live.doc._revision : null
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

/** The pending-release changes across all collections (empty in live mode). */
export async function pendingReleaseChanges(): Promise<Array<PendingChange>> {
  if (!isReleasedMode()) return []
  const storage = await getStorage()
  const out: Array<PendingChange> = []
  for (const c of await storage.listPendingReleaseChanges()) {
    const live = await storage.getDocument(c.collection, c.id)
    const previousLiveRevision = liveRevision(live)
    if (c.pendingReleaseUnpublish) {
      out.push({
        collection: c.collection,
        id: c.id,
        action: 'unpublish',
        revision: null,
        previousLiveRevision,
      })
    } else if (c.pendingReleaseRevision !== null) {
      out.push({
        collection: c.collection,
        id: c.id,
        action: 'publish',
        revision: c.pendingReleaseRevision,
        previousLiveRevision,
      })
    }
  }
  return out.sort(byCollectionId)
}

/** Releases, newest first (empty in live mode). */
export async function listReleaseRecords(
  limit = 20,
): Promise<Array<ReleaseRecord>> {
  if (!isReleasedMode()) return []
  return (await getStorage()).listReleases(limit)
}

/**
 * Make `doc` the live revision of a document, as a new revision, emitting the
 * document change — the same restore-as-new-revision primitive the effect
 * executor uses for publish/unpublish.
 */
async function applyLive(
  tx: StorageOps,
  collection: string,
  id: string,
  before: Doc | null,
  doc: Doc,
  now: string,
  summary: string,
  actor: string,
  deferredGeneratedGuards: Array<DeferredBeforeCommitChange>,
): Promise<void> {
  const revision = (await tx.maxRevision(collection, id)) + 1
  const final: Doc = { ...doc, _revision: revision, _updatedAt: now }
  await writeDocument(tx, collection, id, final, now, {
    deferGeneratedGuards: deferredGeneratedGuards,
  })
  await recordRevision(tx, {
    collection,
    docId: id,
    revision,
    doc: final,
    actor,
    summary,
    at: now,
  })
  await enqueueDocumentChange(tx, {
    collection,
    id,
    actor,
    before,
    after: final,
    occurredAt: now,
  })
}

/** Run release guards after every manifest document has its proposed live value. */
async function validateReleaseCommitHooks(
  tx: StorageOps,
  changes: ReadonlyArray<{
    collection: string
    id: string
    before: Doc | null
    after: Doc
    actor?: string
  }>,
  actor: string,
): Promise<void> {
  for (const change of changes) {
    const definition = getCmsConfig().collections[change.collection]
    if (!definition) continue
    await runBeforeCommit(definition, {
      before: change.before
        ? await upgradeStoredDoc(change.collection, change.id, change.before)
        : null,
      after: await upgradeStoredDoc(change.collection, change.id, change.after),
      id: change.id,
      actor: change.actor ?? actor,
      tx,
    })
  }
}

/** Keep the first live value and final proposed value for generated rows. */
function coalesceGeneratedGuards(
  changes: ReadonlyArray<DeferredBeforeCommitChange>,
): Array<DeferredBeforeCommitChange> {
  const byDocument = new Map<string, DeferredBeforeCommitChange>()
  for (const change of changes) {
    const key = `${change.collection}\0${change.id}`
    const previous = byDocument.get(key)
    byDocument.set(key, {
      ...change,
      before: previous ? previous.before : change.before,
    })
  }
  return [...byDocument.values()]
}

/** Relation targets that are neither live nor pending-publish in this release. */
async function relationIssues(
  collection: string,
  id: string,
  doc: Doc,
  storage: StorageOps,
  publishing: ReadonlySet<string>,
): Promise<Array<ReleasePreflightIssue>> {
  const fields = getCmsConfig().collections[collection]?.fields ?? []
  const issues: Array<ReleasePreflightIssue> = []
  for (const field of fields) {
    if (field.type !== 'relation') continue
    const target = relationTarget(field)
    if (!target) continue
    const value = doc[field.name]
    const targets = Array.isArray(value) ? value : value ? [value] : []
    for (const raw of targets) {
      if (typeof raw !== 'string' || !raw) continue
      if (publishing.has(`${target}\0${raw}`)) continue
      const t = await storage.getDocument(target, raw)
      if (!t?.published) {
        issues.push({
          collection,
          id,
          kind: 'relation',
          field: field.name,
          target: { collection: target, id: raw },
          message: `${collection}/${id}.${field.name} points at ${target}/${raw}, which is neither live nor in this release.`,
        })
      }
    }
  }
  return issues
}

/**
 * Apply every pending change in one transaction, record the Release, and emit
 * `release.live`. Preflight runs first (read-only); any issue aborts before
 * anything is applied and leaves the pending flags set.
 */
export async function goLive(opts: {
  actor: string
}): Promise<{ release: ReleaseRecord }> {
  assertReleasedMode()
  const storage = await getStorage()
  const pending = (await storage.listPendingReleaseChanges()).sort(
    byCollectionId,
  )
  if (pending.length === 0)
    throw new CmsError('No pending changes to release.', 'RELEASE_EMPTY')

  const publishing = new Set(
    pending
      .filter((p) => p.pendingReleaseRevision !== null)
      .map((p) => `${p.collection}\0${p.id}`),
  )
  const issues: Array<ReleasePreflightIssue> = []
  const manifest: Array<ReleaseManifestEntry> = []
  for (const c of pending) {
    const live = await storage.getDocument(c.collection, c.id)
    const previousPublished = Boolean(live?.published)
    const previousRevision = liveRevision(live)
    if (c.pendingReleaseUnpublish) {
      manifest.push({
        collection: c.collection,
        id: c.id,
        action: 'unpublish',
        revision: null,
        previousRevision,
        previousPublished,
      })
      continue
    }
    const revision = c.pendingReleaseRevision as number
    const revisions = await storage.listRevisions(c.collection, c.id)
    const source = revisions.find((r) => r.revision === revision)
    if (!source) {
      issues.push({
        collection: c.collection,
        id: c.id,
        kind: 'revision',
        message: `Pending revision ${revision} of ${c.collection}/${c.id} no longer exists.`,
      })
      continue
    }
    issues.push(
      ...(await relationIssues(
        c.collection,
        c.id,
        source.doc,
        storage,
        publishing,
      )),
    )
    manifest.push({
      collection: c.collection,
      id: c.id,
      action: 'publish',
      revision,
      previousRevision,
      previousPublished,
    })
  }
  if (issues.length > 0)
    throw new CmsError(
      'Release preflight failed.',
      'RELEASE_PREFLIGHT_FAILED',
      {
        issues,
      },
    )

  const checksum = sha256(JSON.stringify(manifest))
  const now = new Date().toISOString()
  const releaseId = randomUUID()
  assertBeforeCommitAtomic(
    storage,
    manifest.map((entry) => entry.collection),
  )
  try {
    return {
      release: await storage.transaction(async (tx) => {
        await lockBeforeCommitCollections(
          tx,
          manifest.map((entry) => entry.collection),
        )
        const changedDocs: Array<{
          collection: string
          id: string
          before: Doc | null
          after: Doc
        }> = []
        const generatedGuards: Array<DeferredBeforeCommitChange> = []
        for (const entry of manifest) {
          const live = await tx.getDocument(entry.collection, entry.id)
          const before = live?.doc ?? null
          if (entry.action === 'unpublish') {
            if (live) {
              const after = sealVisibility(
                live.doc,
                [{ type: 'unpublish' }],
                live,
              )
              await applyLive(
                tx,
                entry.collection,
                entry.id,
                before,
                after,
                now,
                'Unpublished (release)',
                opts.actor,
                generatedGuards,
              )
              changedDocs.push({
                collection: entry.collection,
                id: entry.id,
                before,
                after,
              })
            }
          } else {
            const source = (
              await tx.listRevisions(entry.collection, entry.id)
            ).find((r) => r.revision === entry.revision)
            if (!source)
              throw new CmsError(
                `Pending revision ${entry.revision} of ${entry.collection}/${entry.id} vanished mid-release.`,
                'RELEASE_PREFLIGHT_FAILED',
              )
            const after = sealVisibility(
              await upgradeStoredDoc(entry.collection, entry.id, source.doc),
              [{ type: 'publish' }],
              live,
            )
            await applyLive(
              tx,
              entry.collection,
              entry.id,
              before,
              after,
              now,
              `Published revision ${entry.revision} (release)`,
              opts.actor,
              generatedGuards,
            )
            changedDocs.push({
              collection: entry.collection,
              id: entry.id,
              before,
              after,
            })
          }
          await tx.setPendingRelease(entry.collection, entry.id, null)
          await tx.insertAudit({
            id: randomUUID(),
            actor: opts.actor,
            at: now,
            action: `release.${entry.action}`,
            collection: entry.collection,
            docId: entry.id,
            type: 'update',
            target: releaseId,
          })
        }
        await validateReleaseCommitHooks(
          tx,
          [...changedDocs, ...coalesceGeneratedGuards(generatedGuards)],
          opts.actor,
        )
        const prevLive = await tx.getLiveRelease()
        if (prevLive) await tx.updateReleaseStatus(prevLive.id, 'replaced')
        const record: ReleaseRecord = {
          id: releaseId,
          status: 'live',
          manifest,
          checksum,
          createdBy: opts.actor,
          createdAt: now,
          liveAt: now,
        }
        await tx.createRelease(record)
        // Transactional outbox: the event commits with the release (like
        // document.* events), so it cannot be lost after a successful goLive.
        await enqueueEvent(tx, {
          type: 'release.live',
          actor: opts.actor,
          occurredAt: now,
          payload: { releaseId, checksum, changeCount: manifest.length },
        })
        return record
      }),
    }
  } catch (err) {
    // The transaction rolled back: no document changed and the pending flags
    // remain. Best-effort record the failure in a separate transaction.
    try {
      await storage.transaction(async (tx) => {
        await tx.createRelease({
          id: randomUUID(),
          status: 'failed',
          manifest,
          checksum,
          createdBy: opts.actor,
          createdAt: now,
          liveAt: null,
        })
      })
    } catch {
      // Swallow — the original error is what matters.
    }
    throw err
  }
}

/**
 * Undo the latest (currently-`live`) release: re-apply each manifest entry's
 * pre-release state in reverse. Latest-only and release-scoped; pending flags
 * are not touched. Because restore creates a new revision, a second rollback
 * of the same release is impossible by construction (it is no longer `live`).
 */
export async function rollbackRelease(opts: {
  actor: string
  releaseId: string
}): Promise<{ release: ReleaseRecord }> {
  assertReleasedMode()
  const storage = await getStorage()
  const release = await storage.getRelease(opts.releaseId)
  if (!release)
    throw new CmsError(
      `Release ${opts.releaseId} not found.`,
      'RELEASE_NOT_FOUND',
    )
  if (release.status !== 'live')
    throw new CmsError(
      `Release ${opts.releaseId} is ${release.status}; only the current live release can be rolled back.`,
      'RELEASE_NOT_LATEST',
    )
  const now = new Date().toISOString()
  assertBeforeCommitAtomic(
    storage,
    release.manifest.map((entry) => entry.collection),
  )
  const record = await storage.transaction(async (tx) => {
    await lockBeforeCommitCollections(
      tx,
      release.manifest.map((entry) => entry.collection),
    )
    const changedDocs: Array<{
      collection: string
      id: string
      before: Doc | null
      after: Doc
    }> = []
    const generatedGuards: Array<DeferredBeforeCommitChange> = []
    for (const entry of [...release.manifest].reverse()) {
      const live = await tx.getDocument(entry.collection, entry.id)
      const before = live?.doc ?? null
      if (entry.previousPublished) {
        const source =
          entry.previousRevision !== null
            ? (await tx.listRevisions(entry.collection, entry.id)).find(
                (r) => r.revision === entry.previousRevision,
              )
            : undefined
        const base = source?.doc ?? before
        if (!base) continue
        const after = sealVisibility(
          await upgradeStoredDoc(entry.collection, entry.id, base),
          [{ type: 'publish' }],
          live,
        )
        await applyLive(
          tx,
          entry.collection,
          entry.id,
          before,
          after,
          now,
          `Rolled back to revision ${entry.previousRevision}`,
          opts.actor,
          generatedGuards,
        )
        changedDocs.push({
          collection: entry.collection,
          id: entry.id,
          before,
          after,
        })
      } else if (live) {
        const after = sealVisibility(live.doc, [{ type: 'unpublish' }], live)
        await applyLive(
          tx,
          entry.collection,
          entry.id,
          before,
          after,
          now,
          'Rolled back (unpublished)',
          opts.actor,
          generatedGuards,
        )
        changedDocs.push({
          collection: entry.collection,
          id: entry.id,
          before,
          after,
        })
      }
      await tx.insertAudit({
        id: randomUUID(),
        actor: opts.actor,
        at: now,
        action: 'release.rollback',
        collection: entry.collection,
        docId: entry.id,
        type: 'update',
        target: release.id,
      })
    }
    await validateReleaseCommitHooks(
      tx,
      [...changedDocs, ...coalesceGeneratedGuards(generatedGuards)],
      opts.actor,
    )
    await tx.updateReleaseStatus(release.id, 'rolled-back')
    await enqueueEvent(tx, {
      type: 'release.rolledBack',
      actor: opts.actor,
      occurredAt: now,
      payload: { releaseId: release.id, restoredReleaseId: null },
    })
    return { ...release, status: 'rolled-back' as const }
  })
  return { release: record }
}
