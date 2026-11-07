/**
 * Portable content export / import and backups — the engine behind the
 * `tanstack-cms export`, `import`, `seed`, and `backup` commands.
 *
 * Server-only.
 */
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { getCmsConfig } from '../config'
import { assetCollectionName } from '../assets'
import { isCollectionReadOnly } from '../schema'
import { requireStorageCapability } from '../storage/capabilities'
import { denormalize } from './indexing'
import { resolveMediaAdapter } from './media'
import {
  ensureDefaultAdapter,
  getStorage,
  resolveStorageAdapter,
  uniqueFieldSpecs,
} from './storage'
import { enqueueEvent } from './outbox'
import { systemContext } from './access-context'
import {
  decideStrategyWrite,
  refuseDecision,
  sealVisibility,
} from './store/document-state'
import { recordAudit } from './store/internal'
import { stageWrite } from './store/review'
import type { RefusedDecision } from './store/document-state'
import type { Doc } from '../schema'
import type {
  ApiKeyRecord,
  AuditRecord,
  MediaRecord,
  PendingRecord,
  RevisionRecord,
  StorageOps,
} from '../storage/types'

export const CMS_EXPORT_FORMAT = 'tanstack-cms-export'
export const CMS_EXPORT_VERSION = 1

export interface CmsExportDocument {
  collection: string
  id: string
  doc: Doc
}

/** A self-contained content snapshot (`tanstack-cms export`). */
export interface CmsExport {
  format: typeof CMS_EXPORT_FORMAT
  version: typeof CMS_EXPORT_VERSION
  exportedAt: string
  documents: Array<CmsExportDocument>
  /** Revision history, when exported with `revisions: true`. */
  revisions?: Array<RevisionRecord>
  /** Media metadata (the bytes live in the media store / backup directory). */
  media?: Array<MediaRecord>
  workflow?: {
    pending: Array<PendingRecord>
    audit: Array<AuditRecord>
    apiKeys: Array<ApiKeyRecord>
  }
}

export interface ExportOptions {
  /** Limit to these collections (default: every configured collection). */
  collections?: Array<string>
  /** Include each document's revision history. */
  revisions?: boolean
  /** Include media metadata. Default true. */
  media?: boolean
  workflow?: boolean
}

const PAGE = 500

async function allDocuments(collection: string, storage: StorageOps) {
  const out: Array<CmsExportDocument> = []
  for (let offset = 0; ; offset += PAGE) {
    // Insertion order pages along an index; sorting once at the end keeps the
    // output stable without re-sorting the collection for every page.
    const { items } = await storage.queryDocuments({
      collections: [collection],
      limit: PAGE,
      offset,
    })
    for (const row of items) {
      out.push({ collection: row.collection, id: row.id, doc: row.doc })
    }
    if (items.length < PAGE) {
      return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    }
  }
}

async function allMedia(storage: StorageOps): Promise<Array<MediaRecord>> {
  const out: Array<MediaRecord> = []
  for (let offset = 0; ; offset += PAGE) {
    const { items } = await storage.listMedia({ limit: PAGE, offset })
    out.push(...items)
    if (items.length < PAGE) return out
  }
}

/** Blob keys referenced by asset documents (bytes live in the media adapter). */
async function assetBlobKeys(storage: StorageOps): Promise<Array<string>> {
  const collection = assetCollectionName()
  if (!getCmsConfig().collections[collection]) return []
  const out: Array<string> = []
  for (let offset = 0; ; offset += PAGE) {
    const { items } = await storage.queryDocuments({
      collections: [collection],
      limit: PAGE,
      offset,
    })
    for (const row of items) {
      const key = row.doc.blobKey
      if (typeof key === 'string' && key) out.push(key)
    }
    if (items.length < PAGE) return out
  }
}

/** Snapshot committed documents (and optionally revisions and media metadata). */
export async function exportContent(
  options: ExportOptions = {},
): Promise<CmsExport> {
  const configured = Object.keys(getCmsConfig().collections)
  const names = options.collections ?? configured
  for (const name of names) {
    if (!configured.includes(name)) {
      throw new Error(`Unknown collection: ${name}`)
    }
  }
  const storage = await getStorage()
  return storage.transaction(async (tx) => {
    const documents: Array<CmsExportDocument> = []
    for (const name of names) documents.push(...(await allDocuments(name, tx)))

    const result: CmsExport = {
      format: CMS_EXPORT_FORMAT,
      version: CMS_EXPORT_VERSION,
      exportedAt: new Date().toISOString(),
      documents,
    }
    if (options.revisions) {
      result.revisions = []
      for (const d of documents) {
        result.revisions.push(...(await tx.listRevisions(d.collection, d.id)))
      }
    }
    if (options.media !== false) result.media = await allMedia(tx)
    if (options.workflow) {
      result.workflow = {
        pending: (await tx.listPending()).filter((entry) =>
          names.includes(entry.collection),
        ),
        audit: (await tx.listAudit()).filter(
          (entry) =>
            entry.collection === undefined || names.includes(entry.collection),
        ),
        apiKeys: await requireStorageCapability(tx, 'apiKeys').listApiKeys(),
      }
      if (options.revisions) {
        const existing = new Set(
          documents.map((entry) => `${entry.collection}\u0000${entry.id}`),
        )
        for (const entry of [
          ...result.workflow.audit,
          ...result.workflow.pending,
        ]) {
          // Non-document audit entries have no collection/doc to collect.
          if (entry.collection === undefined || entry.docId === undefined)
            continue
          const key = `${entry.collection}\u0000${entry.docId}`
          if (existing.has(key)) continue
          existing.add(key)
          result.revisions?.push(
            ...(await tx.listRevisions(entry.collection, entry.docId)),
          )
        }
      }
    }
    return result
  })
}

export type ImportMode = 'merge' | 'skip-existing' | 'replace'

export interface ImportOptions {
  /**
   * - `merge` (default): create or overwrite each imported document.
   * - `skip-existing`: only create documents that don't exist yet.
   * - `replace`: like merge, and delete documents of the imported
   *   collections that are not in the file.
   */
  mode?: ImportMode
  /** Recorded as the revision, audit and event actor. Default `import`. */
  actor?: string
  /**
   * When true, stage every imported document into the Governance review queue
   * via `stageWrite` instead of writing directly (Seam S3).
   */
  stage?: boolean
}

/** A non-gating finding from the post-import integrity report (D14). */
export interface ImportIntegrityIssue {
  collection: string
  id: string
  /** A relation points at a document not present after the import. */
  kind: 'dangling-reference'
  detail: string
}

export interface ImportResult {
  created: number
  updated: number
  skipped: number
  deleted: number
  revisions: number
  media: number
  /**
   * Post-import integrity report (D14): reference checks never gate the import
   * — dangling references are reported here, not refused. Empty on a clean
   * import. (Covers top-level relation fields; a direct, non-staged import.)
   */
  integrity: Array<ImportIntegrityIssue>
}

/** Narrow unknown JSON to a `CmsExport`, or throw a descriptive error. */
export function parseCmsExport(data: unknown): CmsExport {
  if (!data || typeof data !== 'object') {
    throw new Error('Import file is not a JSON object.')
  }
  const d = data as Partial<CmsExport>
  if (d.format !== CMS_EXPORT_FORMAT) {
    throw new Error(
      `Not a TanStack CMS export (expected format "${CMS_EXPORT_FORMAT}").`,
    )
  }
  if (d.version !== CMS_EXPORT_VERSION) {
    throw new Error(`Unsupported export version: ${String(d.version)}`)
  }
  if (!Array.isArray(d.documents)) {
    throw new Error('Export has no documents array.')
  }
  for (const doc of d.documents) {
    if (
      !doc ||
      typeof doc.collection !== 'string' ||
      typeof doc.id !== 'string' ||
      !doc.doc ||
      typeof doc.doc !== 'object'
    ) {
      throw new Error('Export contains a malformed document entry.')
    }
  }
  if (
    d.workflow &&
    (!Array.isArray(d.workflow.pending) ||
      !Array.isArray(d.workflow.audit) ||
      !Array.isArray(d.workflow.apiKeys))
  ) {
    throw new Error('Export contains malformed workflow state.')
  }
  return d as CmsExport
}

async function writeDocument(
  tx: StorageOps,
  entry: CmsExportDocument,
  revisions: Array<RevisionRecord>,
  existingMax: number,
  actor: string,
  now: string,
): Promise<{ inserted: number; revision: number }> {
  const { collection, id } = entry
  const fileRevision =
    typeof entry.doc._revision === 'number' ? entry.doc._revision : 0
  let inserted = 0
  const revision =
    revisions.length > 0
      ? Math.max(existingMax, fileRevision)
      : Math.max(existingMax, fileRevision) + 1
  const updatedAt =
    typeof entry.doc._updatedAt === 'string' ? entry.doc._updatedAt : now
  const doc: Doc = { ...entry.doc, _revision: revision, _updatedAt: updatedAt }
  await tx.putDocument(
    { collection, id, doc, updatedAt },
    denormalize(collection, id, doc),
  )
  // Parent documents must exist before history on adapters with foreign keys.
  for (const r of revisions) {
    if (r.revision > existingMax) {
      await tx.insertRevision({ ...r, id: randomUUID() })
      inserted++
    }
  }
  if (revisions.length === 0) {
    await tx.insertRevision({
      id: randomUUID(),
      collection,
      docId: id,
      revision,
      doc,
      actor,
      summary: 'Imported',
      createdAt: now,
    })
    inserted++
  }
  return { inserted, revision }
}

/**
 * Restore an export (the D14 import contract). Each document enters as an
 * `import` action decided by its collection's document state strategy — the
 * strategy decides the landing state — with actor attribution (`options.actor`,
 * default `import`) and an audit entry. The document state strategy, actor
 * attribution and audit log are **never bypassed**.
 *
 * Deliberately bypassed: collection **hooks** (a restore path, not an editing
 * path). Reference checks do **not** gate — dangling references are returned as
 * a post-import **integrity report** (`result.integrity`), not a refusal.
 * Validation is **split**: engine invariants are enforced (the collection must
 * exist; the store enforces locator uniqueness and required system fields),
 * while content validation is not gating.
 *
 * Every write is audited and emits `import.document`, and the import emits
 * `import.completed`; it does not emit `document.*`, so a restore doesn't refire
 * publication side effects.
 */
export async function importContent(
  data: CmsExport,
  options: ImportOptions = {},
): Promise<ImportResult> {
  const mode = options.mode ?? 'merge'
  const actor = options.actor ?? 'import'
  const configured = getCmsConfig().collections
  for (const d of data.documents) {
    if (!configured[d.collection]) {
      throw new Error(
        `Export references unknown collection "${d.collection}" (document ${d.id}).`,
      )
    }
  }
  for (const pending of data.workflow?.pending ?? []) {
    if (
      !configured[pending.collection] ||
      isCollectionReadOnly(configured[pending.collection])
    )
      throw new Error(
        `Cannot restore pending state for collection "${pending.collection}".`,
      )
  }
  const revisionsByDoc = new Map<string, Array<RevisionRecord>>()
  for (const r of data.revisions ?? []) {
    const key = `${r.collection}\u0000${r.docId}`
    const list = revisionsByDoc.get(key) ?? []
    list.push(r)
    revisionsByDoc.set(key, list)
  }
  for (const list of revisionsByDoc.values()) {
    list.sort((a, b) => a.revision - b.revision)
  }

  const storage = await getStorage()
  const now = new Date().toISOString()
  const result: ImportResult = {
    created: 0,
    updated: 0,
    skipped: 0,
    deleted: 0,
    revisions: 0,
    media: 0,
    integrity: [],
  }

  if (options.stage) {
    for (const entry of data.documents) {
      if (isCollectionReadOnly(configured[entry.collection])) {
        result.skipped++
        continue
      }
      const existingDoc = await storage.getDocument(entry.collection, entry.id)
      if (existingDoc && mode === 'skip-existing') {
        result.skipped++
        continue
      }
      await stageWrite({
        collection: entry.collection,
        docId: entry.id,
        type: existingDoc ? 'update' : 'create',
        doc: entry.doc,
        actor,
        instruction: 'Imported',
        ctx: systemContext(actor, { actor: 'import' }),
      })
      if (existingDoc) result.updated++
      else result.created++
    }
    return result
  }

  const ctx = systemContext(actor, { actor: 'import' })
  let refused: RefusedDecision | null = null
  // Every read happens before the first write, so adapters that commit
  // queued writes on a read (D1) still apply the import as one batch.
  await storage.transaction(async (tx) => {
    const restoreWorkflow = Boolean(data.workflow)
    if (restoreWorkflow) {
      const existingPending = await tx.listPending({ limit: 1 })
      const existingAudit = await tx.listAudit({ limit: 1 })
      const existingKeys = await requireStorageCapability(
        tx,
        'apiKeys',
      ).listApiKeys()
      const existingDocs = await tx.queryDocuments({
        collections: Object.keys(configured),
        limit: 1,
      })
      if (
        existingDocs.total ||
        existingPending.length ||
        existingAudit.length ||
        existingKeys.length
      )
        throw new Error(
          'Restore workflow backups into a fresh store to avoid replacing content, review decisions or API keys.',
        )
    }
    const key = (collection: string, id: string) => `${collection}\u0000${id}`
    const writable = data.documents.filter(
      (d) => !isCollectionReadOnly(configured[d.collection]),
    )
    result.skipped += data.documents.length - writable.length

    const existing = new Set<string>()
    const maxRevision = new Map<string, number>()
    for (const entry of writable) {
      const k = key(entry.collection, entry.id)
      if (maxRevision.has(k)) continue
      if (await tx.getDocument(entry.collection, entry.id)) existing.add(k)
      maxRevision.set(k, await tx.maxRevision(entry.collection, entry.id))
    }

    const stale: Array<{ collection: string; id: string }> = []
    if (mode === 'replace') {
      const keep = new Set(data.documents.map((d) => key(d.collection, d.id)))
      const imported = [...new Set(writable.map((d) => d.collection))]
      for (const collection of imported) {
        // Collect every stale id before deleting: deleting while paging
        // shifts the offset window and skips rows.
        for (let offset = 0; ; offset += PAGE) {
          const { items } = await tx.queryDocuments({
            collections: [collection],
            sort: { field: 'id' },
            limit: PAGE,
            offset,
          })
          for (const row of items) {
            if (!keep.has(key(collection, row.id))) {
              stale.push({ collection, id: row.id })
            }
          }
          if (items.length < PAGE) break
        }
      }
    }

    const newMedia = new Map<string, MediaRecord>()
    for (const m of data.media ?? []) {
      if (!newMedia.has(m.id) && !(await tx.getMedia(m.id))) {
        newMedia.set(m.id, m)
      }
    }

    // Decide every write before the first one; a refusal writes nothing.
    const sealed = new Map<string, Doc>()
    const decided = new Set<string>()
    for (const entry of writable) {
      const k = key(entry.collection, entry.id)
      if (decided.has(k)) continue
      decided.add(k)
      if (existing.has(k) && mode === 'skip-existing') continue
      const decision = await decideStrategyWrite(tx, {
        ctx,
        by: actor,
        collection: entry.collection,
        docId: entry.id,
        action: { type: 'import' },
        incoming: {
          type: existing.has(k) ? 'update' : 'create',
          doc: entry.doc,
          prepared: 'raw',
        },
      })
      if (!decision.ok) {
        refused = decision.refused
        return
      }
      if (!decision.effects.some((e) => e.type === 'commit')) {
        refused = {
          collection: entry.collection,
          docId: entry.id,
          by: actor,
          action: decision.action,
          change: existing.has(k) ? 'update' : 'create',
          rule: 'strategy',
          reason: `The "${decision.strategy.id}" strategy did not commit an imported document; import with { stage: true } to stage it.`,
          from: null,
        }
        return
      }
      sealed.set(
        k,
        sealVisibility(entry.doc, decision.effects, decision.loaded.liveRow),
      )
    }
    for (const { collection, id } of stale) {
      const decision = await decideStrategyWrite(tx, {
        ctx,
        by: actor,
        collection,
        docId: id,
        action: { type: 'import' },
        incoming: { type: 'delete', doc: {}, prepared: 'raw' },
      })
      if (!decision.ok) {
        refused = decision.refused
        return
      }
    }

    const imported = async (
      collection: string,
      id: string,
      type: 'create' | 'update' | 'delete',
      revision?: number,
    ) => {
      await recordAudit(tx, {
        collection,
        docId: id,
        type,
        actor,
        action: 'import',
        decision: 'approved',
        at: now,
      })
      await enqueueEvent(tx, {
        type: 'import.document',
        collection,
        documentId: id,
        actor,
        occurredAt: now,
        payload: {
          collection,
          id,
          type,
          ...(revision === undefined ? {} : { revision }),
        },
      })
    }
    for (const entry of writable) {
      const k = key(entry.collection, entry.id)
      if (existing.has(k) && mode === 'skip-existing') {
        result.skipped++
        continue
      }
      const written = await writeDocument(
        tx,
        { ...entry, doc: sealed.get(k) ?? entry.doc },
        revisionsByDoc.get(k) ?? [],
        maxRevision.get(k) ?? 0,
        actor,
        now,
      )
      maxRevision.set(k, written.revision)
      result.revisions += written.inserted
      await imported(
        entry.collection,
        entry.id,
        existing.has(k) ? 'update' : 'create',
        written.revision,
      )
      if (existing.has(k)) result.updated++
      else {
        result.created++
        existing.add(k)
      }
    }
    for (const { collection, id } of stale) {
      await tx.deletePendingFor(collection, id)
      await tx.deleteDocument(collection, id)
      await imported(collection, id, 'delete')
      result.deleted++
    }
    for (const m of newMedia.values()) {
      await tx.putMedia(m)
      result.media++
    }
    if (data.workflow) {
      const committed = new Set(
        writable.map((entry) => key(entry.collection, entry.id)),
      )
      for (const revision of data.revisions ?? []) {
        if (committed.has(key(revision.collection, revision.docId))) continue
        await tx.insertRevision({ ...revision, id: randomUUID() })
        result.revisions++
      }
      for (const pending of data.workflow.pending) await tx.putPending(pending)
      for (const entry of data.workflow.audit) await tx.insertAudit(entry)
      if (data.workflow.apiKeys.length > 0) {
        const keys = requireStorageCapability(tx, 'apiKeys')
        for (const apiKey of data.workflow.apiKeys) await keys.putApiKey(apiKey)
      }
    }
    await enqueueEvent(tx, {
      type: 'import.completed',
      actor,
      occurredAt: now,
      payload: {
        created: result.created,
        updated: result.updated,
        skipped: result.skipped,
        deleted: result.deleted,
        revisions: result.revisions,
        media: result.media,
      },
    })
  })
  if (refused) await refuseDecision(refused)

  // Post-import integrity report (D14): reference checks are a report, not a
  // gate. After the write batch, flag any top-level relation that points at a
  // document not present in the store. The import already succeeded; these are
  // findings for the operator, never a reason to refuse.
  for (const entry of data.documents) {
    const collection = configured[entry.collection]
    if (!collection || isCollectionReadOnly(collection)) continue
    for (const field of collection.fields) {
      if (field.type !== 'relation' || typeof field.collection !== 'string')
        continue
      const value = (entry.doc as Record<string, unknown>)[field.name]
      const ids = Array.isArray(value) ? value : value == null ? [] : [value]
      for (const id of ids) {
        if (typeof id !== 'string' || !id) continue
        if (!(await storage.getDocument(field.collection, id)))
          result.integrity.push({
            collection: entry.collection,
            id: entry.id,
            kind: 'dangling-reference',
            detail: `${field.name} → ${field.collection}/${id} (not found)`,
          })
      }
    }
  }
  return result
}

/**
 * Write `defineCms({ seed })` documents into the store. Without `force`
 * nothing happens once the store has been seeded; with `force` the seed
 * documents overwrite their stored versions (other documents are untouched).
 */
export async function seedContent(
  options: { force?: boolean } = {},
): Promise<{ seeded: number; skipped: boolean }> {
  const storage = await getStorage()
  const configured = getCmsConfig().collections
  const writableNames = Object.keys(configured).filter(
    (name) => !isCollectionReadOnly(configured[name]),
  )
  const seed = getCmsConfig().seed?.documents ?? {}
  if (!options.force && (await storage.getMeta('seeded')) === '1') {
    if (writableNames.length === 0) return { seeded: 0, skipped: true }
    const anyDoc = await storage.queryDocuments({
      collections: writableNames,
      limit: 1,
    })
    if (anyDoc.total > 0) return { seeded: 0, skipped: true }
  }
  const documents: Array<CmsExportDocument> = []
  for (const [collection, docs] of Object.entries(seed)) {
    if (isCollectionReadOnly(configured[collection])) continue
    for (const [id, doc] of Object.entries(docs)) {
      documents.push({ collection, id, doc })
    }
  }
  await importContent(
    {
      format: CMS_EXPORT_FORMAT,
      version: CMS_EXPORT_VERSION,
      exportedAt: new Date().toISOString(),
      documents,
    },
    { actor: 'seed' },
  )
  await storage.setMeta('seeded', '1')
  return { seeded: documents.length, skipped: false }
}

export interface StorageStatus {
  storage: string
  /** Applied schema version, when the adapter reports it. */
  current?: number
  latest?: number
}

/** Schema version of the configured storage, without migrating or seeding it. */
export async function storageStatus(): Promise<StorageStatus> {
  await ensureDefaultAdapter()
  const adapter = resolveStorageAdapter()
  const status = await adapter.schemaStatus?.()
  return { storage: adapter.name, ...status }
}

export type StorageHealth =
  | { ok: true; storage: string; schema?: { current: number; latest: number } }
  | { ok: false; storage: string; error: string }

/**
 * Whether the configured storage answers a read and its schema is current.
 * A schema behind `latest` (run `tanstack-cms migrate`) is unhealthy.
 */
export async function storageHealth(): Promise<StorageHealth> {
  await ensureDefaultAdapter()
  const adapter = resolveStorageAdapter()
  try {
    const storage = await getStorage()
    await storage.getMeta('seeded')
    const schema = await adapter.schemaStatus?.()
    if (schema && schema.current < schema.latest) {
      return {
        ok: false,
        storage: adapter.name,
        error: `Storage schema is at version ${schema.current}; ${schema.latest} is required. Run tanstack-cms migrate.`,
      }
    }
    return { ok: true, storage: adapter.name, ...(schema ? { schema } : {}) }
  } catch (e) {
    return {
      ok: false,
      storage: adapter.name,
      error: e instanceof Error ? e.message : String(e),
    }
  }
}

/**
 * Apply pending schema migrations (and field indexes) without seeding.
 * Returns the versions applied.
 */
export async function migrateStorage(): Promise<
  StorageStatus & { applied: Array<number> }
> {
  await ensureDefaultAdapter()
  const adapter = resolveStorageAdapter()
  const applied = adapter.migrate ? await adapter.migrate() : []
  if (!adapter.migrate) await adapter.init()
  const indexed = Object.values(getCmsConfig().collections)
    .filter((c) => !c.storage && !isCollectionReadOnly(c))
    .flatMap((c) =>
      c.fields.filter((f) => f.index || f.unique).map((f) => f.name),
    )
  await adapter.ensureIndexes?.(indexed)
  // Unlike startup, `migrate` reports duplicates that block a unique index.
  if (!adapter.readOnly) {
    await adapter.ensureUniqueIndexes?.(uniqueFieldSpecs())
  }
  const status = await adapter.schemaStatus?.()
  return { storage: adapter.name, ...status, applied }
}

export interface BackupResult {
  dir: string
  /** `database.sqlite` (adapter snapshot) or `content.json` (export fallback). */
  database: string
  media: number
}

/**
 * Back up the database and media bytes into `dir`: a SQLite snapshot when
 * the storage adapter supports it (else a full JSON export with revisions),
 * plus every media object under `dir/media/`.
 */
export async function backupCms(dir: string): Promise<BackupResult> {
  await mkdir(dir, { recursive: true })
  const storage = await getStorage()
  let database: string | null = null
  if (storage.backup) {
    try {
      await storage.backup(join(dir, 'database.sqlite'))
      database = join(dir, 'database.sqlite')
    } catch {
      // e.g. a remote libsql/Turso database cannot VACUUM INTO a local file
    }
  }
  if (!database) {
    database = join(dir, 'content.json')
    await writeFile(
      database,
      JSON.stringify(
        await exportContent({ revisions: true, workflow: true }),
        null,
        2,
      ),
    )
  }

  const mediaDir = join(dir, 'media')
  const adapter = resolveMediaAdapter()
  let media = 0
  // Blobs are keyed either by a legacy `media` row's `key` or by an asset
  // document's `blobKey`; back up both, de-duplicated by key.
  const keys = new Set<string>()
  for (const record of await allMedia(storage)) keys.add(record.key)
  for (const key of await assetBlobKeys(storage)) keys.add(key)
  for (const key of keys) {
    const object = await adapter.get(key)
    if (!object)
      throw new Error(`Backup incomplete: missing media object "${key}".`)
    await mkdir(mediaDir, { recursive: true })
    await writeFile(join(mediaDir, key), object.bytes)
    media++
  }
  await writeFile(
    join(dir, 'manifest.json'),
    JSON.stringify(
      {
        format: 'tanstack-cms-backup',
        version: 1,
        createdAt: new Date().toISOString(),
        storage: storage.name,
        media: adapter.name,
        database: database.slice(dir.length + 1),
        mediaFiles: media,
      },
      null,
      2,
    ),
  )
  return { dir, database, media }
}
