/**
 * Collection data migrations (`Collection.migrations`).
 *
 * Every document the engine writes is stamped with its collection's latest
 * `_contentVersion`. Persisted data without a stamp (documents, pending
 * changes, revisions written before a collection had migrations) is version
 * 0. Older documents are upgraded in memory on read, and `migrateContent()`
 * (`tanstack-cms migrate`) persists the upgrade.
 *
 * Server-only.
 */
import { getCmsConfig } from '../config'
import { CmsError } from '../errors'
import { collections, isCollectionReadOnly, schemaFor } from '../schema'
import { denormalize } from './indexing'
import {
  ensureDefaultAdapter,
  getStorage,
  resolveStorageAdapter,
} from './storage'
import type { Collection, ContentMigration, Doc } from '../schema'
import type { PendingRecord, StorageOps } from '../storage/types'
import type { WhereClause } from '../storage/where'

export const CONTENT_VERSION_FIELD = '_contentVersion'

const sorted = new WeakMap<Collection, ReadonlyArray<ContentMigration>>()

/** The collection's migrations in version order (validated once). */
export function contentMigrations(
  collection: Collection,
): ReadonlyArray<ContentMigration> {
  const list = collection.migrations
  if (!list?.length) return []
  const cached = sorted.get(collection)
  if (cached) return cached
  const out = [...list].sort((a, b) => a.version - b.version)
  out.forEach((m, i) => {
    if (!Number.isInteger(m.version) || m.version < 1) {
      throw new Error(
        `Collection "${collection.name}": migration versions must be positive integers (got ${m.version}).`,
      )
    }
    if (i > 0 && out[i - 1]?.version === m.version) {
      throw new Error(
        `Collection "${collection.name}": duplicate migration version ${m.version}.`,
      )
    }
  })
  sorted.set(collection, out)
  return out
}

/** The version documents of `collection` are written at (0 without migrations). */
export function latestContentVersion(collection: Collection): number {
  return contentMigrations(collection).at(-1)?.version ?? 0
}

function stampOf(doc: Doc): number | undefined {
  const v = doc[CONTENT_VERSION_FIELD]
  return typeof v === 'number' ? v : undefined
}

/** Stamp `doc` with the collection's latest version (no-op without migrations). */
export function stampContentVersion(collectionName: string, doc: Doc): Doc {
  const collection = collections()[collectionName]
  if (!collection?.migrations?.length) return doc
  return { ...doc, [CONTENT_VERSION_FIELD]: latestContentVersion(collection) }
}

async function upgradeFrom(
  collection: Collection,
  id: string,
  doc: Doc,
  from: number,
): Promise<Doc> {
  let out = doc
  for (const m of contentMigrations(collection)) {
    if (m.version <= from) continue
    const next = await m.up(out, { collection: collection.name, id })
    if (!next || typeof next !== 'object' || Array.isArray(next)) {
      throw new CmsError(
        `Migration ${m.version} of "${collection.name}" did not return a document (${id}).`,
        'INTERNAL',
      )
    }
    out = next
  }
  return { ...out, [CONTENT_VERSION_FIELD]: latestContentVersion(collection) }
}

/** Upgrade a persisted document: no stamp means version 0. */
export async function upgradeStoredDoc(
  collectionName: string,
  id: string,
  doc: Doc,
): Promise<Doc> {
  const collection = collections()[collectionName]
  if (!collection?.migrations?.length) return doc
  const from = stampOf(doc) ?? 0
  if (from >= latestContentVersion(collection)) return doc
  return upgradeFrom(collection, id, doc, from)
}

/**
 * Upgrade a document a caller is writing. Without a stamp it is assumed to
 * be in the current shape; with an older stamp (a restored revision, a
 * document read before a deploy) it is upgraded first.
 */
export async function upgradeIncomingDoc(
  collectionName: string,
  id: string,
  doc: Doc,
): Promise<Doc> {
  const collection = collections()[collectionName]
  if (!collection?.migrations?.length) return doc
  const from = stampOf(doc)
  if (from === undefined || from >= latestContentVersion(collection)) {
    return doc
  }
  return upgradeFrom(collection, id, doc, from)
}

function staleWhere(latest: number): Array<WhereClause> {
  return [
    {
      or: [
        { field: CONTENT_VERSION_FIELD, op: 'exists', value: false },
        { field: CONTENT_VERSION_FIELD, op: 'lt', value: latest },
      ],
    },
  ]
}

const metaKey = (name: string) => `content-version:${name}`

export interface ContentMigrationStatus {
  collection: string
  /** Version recorded by the last completed `migrateContent` (0 if never). */
  current: number
  latest: number
  /**
   * Committed documents still stored below `latest`; `null` while the
   * storage schema itself has pending migrations (the store isn't opened).
   */
  stale: number | null
  pending: Array<{ version: number; description?: string }>
}

/** Per-collection data-migration status, without changing anything. */
export async function contentMigrationStatus(): Promise<
  Array<ContentMigrationStatus>
> {
  const migrating = Object.values(getCmsConfig().collections).filter(
    (c) => contentMigrations(c).length,
  )
  if (!migrating.length) return []
  // Opening the store applies schema migrations; a status check mustn't.
  await ensureDefaultAdapter()
  const schema = await resolveStorageAdapter().schemaStatus?.()
  const storage =
    schema?.current !== undefined && schema.current < (schema.latest ?? 0)
      ? null
      : await getStorage()
  const out: Array<ContentMigrationStatus> = []
  for (const collection of migrating) {
    const migrations = contentMigrations(collection)
    const latest = latestContentVersion(collection)
    const current = storage
      ? Number((await storage.getMeta(metaKey(collection.name))) ?? 0)
      : 0
    const total = storage
      ? (
          await storage.queryDocuments({
            collections: [collection.name],
            where: staleWhere(latest),
            limit: 1,
          })
        ).total
      : null
    out.push({
      collection: collection.name,
      current,
      latest,
      stale: total,
      pending: migrations
        .filter((m) => m.version > current)
        .map((m) => ({ version: m.version, description: m.description })),
    })
  }
  return out
}

export interface ContentMigrationResult {
  collection: string
  from: number
  to: number
  /** Committed documents rewritten. */
  documents: number
  /** Pending changes and drafts rewritten. */
  pending: number
}

export interface MigrateContentOptions {
  /** Only these collections. */
  collections?: Array<string>
  /** Run every migration and validate the results, but write nothing. */
  dryRun?: boolean
}

const BATCH = 200

/**
 * Persist data migrations: upgrade every stored document and pending change
 * below its collection's latest version, validating each result against the
 * collection schema. Each collection migrates in one transaction, so a
 * failing `up` or an invalid result leaves it untouched. Revisions are kept
 * as written and upgraded when restored. `_revision` and `updatedAt` don't
 * change: a migration is not an edit.
 */
export async function migrateContent(
  options: MigrateContentOptions = {},
): Promise<Array<ContentMigrationResult>> {
  const storage = await getStorage()
  const results: Array<ContentMigrationResult> = []
  for (const collection of Object.values(getCmsConfig().collections)) {
    if (options.collections && !options.collections.includes(collection.name)) {
      continue
    }
    if (!contentMigrations(collection).length) continue
    if (isCollectionReadOnly(collection.name)) continue
    const latest = latestContentVersion(collection)
    const from = Number((await storage.getMeta(metaKey(collection.name))) ?? 0)
    const schema = schemaFor(collection)
    const invalid: Array<string> = []
    const check = (id: string, doc: Doc) => {
      if (!schema.safeParse(doc).success) invalid.push(id)
    }

    // Read and upgrade everything first, then write: adapters that commit
    // queued writes on a read (D1) would otherwise apply a partial migration.
    const run = async (tx: StorageOps) => {
      if (
        !options.dryRun &&
        Number((await tx.getMeta(metaKey(collection.name))) ?? 0) >= latest
      ) {
        return { documents: 0, pending: 0 }
      }
      const docs: Array<{ id: string; doc: Doc; updatedAt: string }> = []
      for (let offset = 0; ; offset += BATCH) {
        const page = await tx.queryDocuments({
          collections: [collection.name],
          where: staleWhere(latest),
          sort: { field: 'id' },
          limit: BATCH,
          offset,
        })
        for (const row of page.items) {
          const doc = await upgradeStoredDoc(collection.name, row.id, row.doc)
          check(row.id, doc)
          docs.push({ id: row.id, doc, updatedAt: row.updatedAt })
        }
        if (page.items.length < BATCH) break
      }

      const pendingUpdates: Array<PendingRecord> = []
      for (const p of await tx.listPending()) {
        if (p.collection !== collection.name) continue
        const after = await upgradeStoredDoc(p.collection, p.docId, p.after)
        const before = p.before
          ? await upgradeStoredDoc(p.collection, p.docId, p.before)
          : p.before
        if (after === p.after && before === p.before) continue
        if (p.type !== 'delete') check(`${p.docId} (pending)`, after)
        pendingUpdates.push({ ...p, after, before })
      }

      if (invalid.length) {
        throw new CmsError(
          `Migrating "${collection.name}" to v${latest} produced documents that fail validation: ` +
            `${invalid.slice(0, 10).join(', ')}${invalid.length > 10 ? ` and ${invalid.length - 10} more` : ''}. Nothing was written.`,
          'VALIDATION_FAILED',
          { collection: collection.name, ids: invalid },
        )
      }
      if (!options.dryRun) {
        for (const { id, doc, updatedAt } of docs) {
          await tx.putDocument(
            { collection: collection.name, id, doc, updatedAt },
            denormalize(collection.name, id, doc),
          )
        }
        for (const p of pendingUpdates) await tx.putPending(p)
        await tx.setMeta(metaKey(collection.name), String(latest))
      }
      return { documents: docs.length, pending: pendingUpdates.length }
    }

    const counts = options.dryRun
      ? await run(storage)
      : await storage.transaction(run)
    results.push({ collection: collection.name, from, to: latest, ...counts })
  }
  return results
}
