/**
 * Server-side asset-document plumbing: the bridge between the media byte store
 * and the governed `asset` document collection.
 *
 * The bytes live in the `MediaAdapter`; the metadata is a document in the
 * `asset` collection, so every asset edit flows through the normal write path
 * (review, revisions, trash, audit, access). This module maps between the
 * `AssetDoc` shape and the legacy `MediaItem`/`MediaRecord` shape so the media
 * ops and `/api/media/<id>` keep their stable surface, resolves an asset for
 * serving (with the pending overlay for the authenticated uploader), and wires
 * blob cleanup when an asset is rejected or purged.
 *
 * Server-only.
 */
import { assetCollectionName } from '../assets'
import { canAccessCollection } from '../lib/access'
import { getCmsConfig } from '../config'
import { getStorage } from './storage'
import { systemContext } from './access-context'
import { readCommittedAs, readDocumentWithPendingAs } from './store/read'
import { commitDocument } from './store/write'
import { stageWrite } from './store/review'
import type { AssetDoc } from '../assets'
import type { AssetMediaKind, Doc } from '../schema'
import type { CmsSession } from '../lib/auth'
import type { MediaKind } from '../media/sniff'
import type { MediaRecord } from '../storage/types'

/** Asset visibility is decided here, by uploader and publish rights. */
const ASSET_READ = systemContext(
  'assets: governed by uploader and publish rights',
)

/** `actor` string for a session: the user id/name, else `human`. */
export function assetActor(session: CmsSession | undefined): string {
  return session?.user?.id ?? session?.user?.name ?? 'human'
}

/** Whether `session` may publish into the asset collection (commit vs. stage). */
export function canPublishAssets(session: CmsSession | undefined): boolean {
  if (!session) return false
  return canAccessCollection(
    session,
    getCmsConfig().collections[assetCollectionName()],
    'publish',
  )
}

/** A well-formed normalized focal point: `{ x, y }` with both in [0, 1]. */
export function isFocalPoint(
  value: unknown,
): value is { x: number; y: number } {
  if (!value || typeof value !== 'object') return false
  const fp = value as { x?: unknown; y?: unknown }
  return (
    typeof fp.x === 'number' &&
    typeof fp.y === 'number' &&
    fp.x >= 0 &&
    fp.x <= 1 &&
    fp.y >= 0 &&
    fp.y <= 1
  )
}

function ext(blobKey: string, filename: string): string {
  const fromKey = blobKey.slice(blobKey.lastIndexOf('.') + 1).toLowerCase()
  if (fromKey && fromKey !== blobKey) return fromKey
  const fromName = filename.slice(filename.lastIndexOf('.') + 1).toLowerCase()
  return fromName && fromName !== filename ? fromName : ''
}

/** Project an asset document (by id) into the legacy `MediaRecord` shape. */
export function assetDocToRecord(id: string, doc: Doc): MediaRecord {
  // `AssetDoc` is a named view of the index-signature `Doc`; the fields are
  // read back defensively below, so the shape mismatch is safe to assert.
  // oxlint-disable-next-line eslint-js/no-restricted-syntax -- AssetDoc is a structural view of Doc; fields are re-validated on read
  const a = doc as unknown as AssetDoc & { _updatedAt?: string }
  const blobKey = String(a.blobKey ?? '')
  const filename = String(a.filename ?? id)
  // The legacy `MediaRecord.kind` is the uploader's `MediaKind` (no `file`);
  // map the asset's broader kind down, defaulting unknowns to `doc`.
  const kind: MediaKind =
    a.kind === 'image' ||
    a.kind === 'video' ||
    a.kind === 'audio' ||
    a.kind === 'doc'
      ? a.kind
      : 'doc'
  return {
    id,
    key: blobKey,
    filename,
    ext: ext(blobKey, filename),
    mime: String(a.mime ?? 'application/octet-stream'),
    sizeBytes: Number(a.sizeBytes ?? 0),
    kind,
    // Optional number/text fields are defaulted to 0 / '' by the collection
    // schema on write; treat those as "absent" so the `MediaRecord` projection
    // keeps the legacy semantics (no dimensions / no metadata).
    ...(typeof a.width === 'number' && a.width > 0 ? { width: a.width } : {}),
    ...(typeof a.height === 'number' && a.height > 0
      ? { height: a.height }
      : {}),
    ...(isFocalPoint(a.focalPoint) ? { focalPoint: a.focalPoint } : {}),
    ...(a.alt ? { alt: a.alt } : {}),
    ...(a.caption ? { caption: a.caption } : {}),
    ...(a.credit ? { credit: a.credit } : {}),
    ...(a.description ? { description: a.description } : {}),
    ...(Array.isArray(a.tags) && a.tags.length ? { tags: a.tags } : {}),
    createdAt: String(a._updatedAt ?? new Date().toISOString()),
  }
}

/** Build the asset-document body for a freshly stored blob. */
export function recordToAssetDoc(
  record: MediaRecord,
  kind: AssetMediaKind,
): AssetDoc {
  return {
    kind,
    blobKey: record.key,
    filename: record.filename,
    mime: record.mime,
    sizeBytes: record.sizeBytes,
    ...(record.alt ? { alt: record.alt } : {}),
    ...(record.caption ? { caption: record.caption } : {}),
    ...(record.credit ? { credit: record.credit } : {}),
    ...(record.description ? { description: record.description } : {}),
    ...(record.tags?.length ? { tags: record.tags } : {}),
    ...(typeof record.width === 'number' ? { width: record.width } : {}),
    ...(typeof record.height === 'number' ? { height: record.height } : {}),
    ...(isFocalPoint(record.focalPoint)
      ? { focalPoint: record.focalPoint }
      : {}),
  }
}

/**
 * Create an asset document for an already-stored blob, governed like any
 * content write: a publisher commits it (published, visible to everyone); an
 * author without publish rights stages it for review (visible only to them via
 * the pending overlay). Returns the committed/pending asset doc.
 */
/**
 * Widen an `AssetDoc` (or partial) to the engine's index-signature `Doc`. Every
 * `AssetDoc` field value is a `JsonValue`, so the only mismatch is the named
 * interface lacking an index signature — safe to assert in one place.
 */
function toDoc(body: AssetDoc | Partial<AssetDoc>): Doc {
  // oxlint-disable-next-line eslint-js/no-restricted-syntax -- AssetDoc fields are all JsonValue; only the index signature is missing
  return { ...body } as Doc
}

export async function createAssetDocument(
  id: string,
  body: AssetDoc,
  session: CmsSession | undefined,
): Promise<Doc> {
  const collection = assetCollectionName()
  const actor = assetActor(session)
  if (canPublishAssets(session)) {
    return commitDocument(
      collection,
      id,
      { ...toDoc(body), published: true },
      { actor, session, summary: 'Uploaded asset' },
    )
  }
  const pending = await stageWrite({
    collection,
    docId: id,
    type: 'create',
    doc: toDoc(body),
    actor,
    source: 'review',
    instruction: 'Uploaded asset',
  })
  return pending.after
}

/**
 * Update an asset document's metadata through the governed write path: a
 * publisher commits; an author stages the edit for review. The incoming
 * `patch` is merged over the current asset doc.
 */
export async function updateAssetDocument(
  id: string,
  patch: Partial<AssetDoc>,
  session: CmsSession | undefined,
): Promise<Doc> {
  const collection = assetCollectionName()
  const current = await readCommittedAs(ASSET_READ, collection, id)
  const base =
    current ?? (await readDocumentWithPendingAs(ASSET_READ, collection, id)).doc
  if (!base) throw new Error(`No asset document with id "${id}".`)
  const next: Doc = { ...base, ...toDoc(patch) }
  const actor = assetActor(session)
  if (canPublishAssets(session)) {
    return commitDocument(collection, id, next, {
      actor,
      session,
      summary: 'Edited asset',
    })
  }
  const pending = await stageWrite({
    collection,
    docId: id,
    type: 'update',
    doc: next,
    actor,
    source: 'review',
    instruction: 'Edited asset',
  })
  return pending.after
}

/**
 * Whether *any* asset document (committed or staged, regardless of visibility)
 * exists for `id`. Lets the serving path distinguish "a governed asset the
 * caller may not see" (serve nothing) from "no asset at all" (fall back to the
 * legacy media table / local-file probe).
 */
export async function assetDocumentExists(id: string): Promise<boolean> {
  const collection = assetCollectionName()
  const storage = await getStorage()
  const [live, pending] = await Promise.all([
    storage.getDocument(collection, id),
    storage.getPendingFor(collection, id),
  ])
  return Boolean(live) || Boolean(pending)
}

/**
 * Resolve the asset document for serving `id`. Committed assets are visible to
 * everyone; a pending (staged) asset is visible only to its uploader — the
 * authenticated session whose actor matches the proposal's actor — mirroring
 * how draft document previews work via `readDocumentWithPending`.
 */
export async function resolveAssetForServing(
  id: string,
  session: CmsSession | undefined,
): Promise<Doc | null> {
  const collection = assetCollectionName()
  const live = await readCommittedAs(ASSET_READ, collection, id)
  if (live && !live.deletedAt) return live
  // No committed asset: fall back to the pending overlay, but only for the
  // authenticated uploader (so others can't see an unapproved asset).
  const pending = await readDocumentWithPendingAs(ASSET_READ, collection, id)
  if (
    pending.isPending &&
    pending.doc &&
    session?.isAuthenticated &&
    (await isUploader(collection, id, session))
  ) {
    return pending.doc
  }
  return null
}

async function isUploader(
  collection: string,
  id: string,
  session: CmsSession,
): Promise<boolean> {
  const storage = await getStorage()
  const pending = await storage.getPendingFor(collection, id)
  if (!pending) return false
  // The proposal's actor is `assetActor(session)` at upload time, so the
  // uploader sees their own staged asset. Reviewers (publish rights on the
  // asset collection) also see it so they can preview before approving; other
  // readers see nothing until the asset is approved.
  return (
    pending.actor === assetActor(session) ||
    canAccessCollection(
      session,
      getCmsConfig().collections[collection],
      'publish',
    )
  )
}
