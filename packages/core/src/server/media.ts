/**
 * The media library: uploads, metadata, usage tracking, and on-the-fly image
 * transforms, over the configured `MediaAdapter` (bytes) + `StorageAdapter`
 * (metadata).
 *
 * Documents store `/api/media/<id>` — portable across adapters and never
 * carrying a file extension (Nitro would treat `*.png` as a static asset).
 *
 * Server-only.
 */
import { randomUUID } from 'node:crypto'
import { getCmsConfig } from '../config'
import { assetCollectionName } from '../assets'
import { CmsError } from '../errors'
import {
  DEFAULT_ACCEPT_EXTS,
  MIME_BY_EXT,
  NON_IMAGE_MIME_BY_EXT,
  imageDimensions,
  kindForExt,
  sniffMedia,
} from '../media/sniff'
import { nodeImport } from '../storage/node-import'
import { accessContext, systemContext } from './access-context'
import { resolveSession } from './auth'
import { getStorage } from './storage'
import { sanitizeSvg } from './svg'
import { resolveMediaAdapter } from './media-store'
import {
  assetDocToRecord,
  assetDocumentExists,
  createAssetDocument,
  isFocalPoint,
  recordToAssetDoc,
  resolveAssetForServing,
  updateAssetDocument,
} from './assets'
import { commitDocument, deleteDocument } from './store/write'
import { findReferencesAs, queryDocumentSummariesAs } from './store/read'
import type { AssetDoc } from '../assets'
import type { CmsSession } from '../lib/auth'
import type { MediaAdapter } from '../media/types'
import type { MediaKind } from '../media/sniff'
import type { MediaRecord } from '../storage/types'

export const MEDIA_URL_PREFIX = '/api/media/'
export const DEFAULT_MAX_UPLOAD_BYTES = 10 * 1024 * 1024

export interface MediaItem extends MediaRecord {
  url: string
}

const indexed = new WeakSet<MediaAdapter>()

export { resolveMediaAdapter }

export function mediaUrl(id: string): string {
  return `${MEDIA_URL_PREFIX}${id}`
}

const KNOWN_EXT_RE = new RegExp(`\\.(${DEFAULT_ACCEPT_EXTS.join('|')})$`, 'i')

/** Media id from a `/api/media/<id>` URL or bare id; null when malformed. */
export function mediaIdFromUrl(urlOrId: string): string | null {
  const raw = urlOrId
    .replace(/^https?:\/\/[^/]+/, '')
    .replace(/[?#].*$/, '')
    .replace(/^\/api\/media\//, '')
    .replace(KNOWN_EXT_RE, '')
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(raw) ? raw : null
}

function toItem(record: MediaRecord): MediaItem {
  return { ...record, url: mediaUrl(record.id) }
}

/**
 * Adopt objects already in the byte store (a pre-1.0 `.data/uploads` directory,
 * or files copied in out-of-band) once per process, registering each as a
 * published `asset` document. The `media`→`asset` data migration backfills rows
 * already in the `media` table; this covers loose blobs that never had a row.
 */
async function ensureIndexed(adapter: MediaAdapter): Promise<void> {
  if (indexed.has(adapter) || !adapter.list) return
  indexed.add(adapter)
  const storage = await getStorage()
  for await (const entry of adapter.list()) {
    if (entry.key.includes('/')) continue
    const dot = entry.key.lastIndexOf('.')
    if (dot <= 0) continue
    const id = entry.key.slice(0, dot)
    const ext = entry.key.slice(dot + 1).toLowerCase()
    if (
      (!MIME_BY_EXT[ext] && !NON_IMAGE_MIME_BY_EXT[ext]) ||
      mediaIdFromUrl(id) !== id
    )
      continue
    // Skip blobs that already have an asset document (committed or pending) or
    // a legacy `media` row awaiting migration.
    if (await assetDocumentExists(id)) continue
    if (await storage.getMedia(id)) continue
    await registerExisting(adapter, id, entry.key, entry.size)
  }
}

/**
 * Build a `MediaRecord` for a blob key by sniffing its bytes. Returns null when
 * the blob is missing.
 */
async function sniffRecord(
  adapter: MediaAdapter,
  id: string,
  key: string,
  size?: number,
): Promise<MediaRecord | null> {
  const obj = await adapter.get(key)
  if (!obj) return null
  const ext = key.slice(key.lastIndexOf('.') + 1).toLowerCase()
  const sniffed = sniffMedia(obj.bytes, { hintExt: ext }) ?? {
    ext: ext === 'jpeg' ? 'jpg' : ext,
    mime:
      MIME_BY_EXT[ext] ??
      NON_IMAGE_MIME_BY_EXT[ext]?.mime ??
      'application/octet-stream',
    kind: kindForExt(ext),
  }
  const dims = imageDimensions(obj.bytes, sniffed.ext)
  return {
    id,
    key,
    filename: key,
    ext: sniffed.ext,
    mime: sniffed.mime,
    sizeBytes: size ?? obj.bytes.byteLength,
    kind: sniffed.kind,
    ...(dims ?? {}),
    createdAt: new Date().toISOString(),
  }
}

/**
 * Adopt a loose blob as a published `asset` document (system actor), so it
 * resolves through the governed asset path with no `media`-table fallback.
 * Returns the projected record, or null when the blob is missing.
 */
async function registerExisting(
  adapter: MediaAdapter,
  id: string,
  key: string,
  size?: number,
): Promise<MediaRecord | null> {
  const record = await sniffRecord(adapter, id, key, size)
  if (!record) return null
  const doc = await commitDocument(
    assetCollectionName(),
    id,
    { ...recordToAssetDoc(record, record.kind ?? 'file'), published: true },
    { actor: 'system', summary: 'Adopted existing blob' },
  )
  return assetDocToRecord(id, doc)
}

/**
 * Resolve a media record for `id`:
 *   1. the governed `asset` document (committed, or the uploader's pending
 *      overlay — see `resolveAssetForServing`). The `media`→`asset` migration
 *      backfills every legacy row, so this is the single read path; there is
 *      no `media`-table dual-read fallback.
 *   2. a loose local file (copied in after startup, no document yet): adopt it
 *      as a published asset document, then serve it.
 */
async function findRecord(
  id: string,
  session?: CmsSession,
): Promise<MediaRecord | null> {
  const asset = await resolveAssetForServing(id, session)
  if (asset) return assetDocToRecord(id, asset)
  // A governed asset exists but isn't visible to this caller (e.g. another
  // user's pending upload): serve nothing rather than leaking the raw blob.
  if (await assetDocumentExists(id)) return null
  // Loose local file (copied in after startup): probe known extensions and
  // adopt it as an asset document. Remote stores are enumerated via `list()`
  // only — probing would cost a request per extension.
  const adapter = resolveMediaAdapter()
  if (adapter.name !== 'local') return null
  for (const ext of [
    ...Object.keys(MIME_BY_EXT),
    ...Object.keys(NON_IMAGE_MIME_BY_EXT),
  ]) {
    const key = `${id}.${ext}`
    const found = await registerExisting(adapter, id, key)
    if (found) return found
  }
  return null
}

/** The session to govern a media op by, if the caller did not pass one. */
async function sessionFor(explicit?: CmsSession): Promise<CmsSession> {
  return explicit ?? (await resolveSession())
}

export interface SaveMediaOptions {
  /** Client-declared MIME; used to disambiguate SVG / AVIF and non-sniffable docs. */
  hintMime?: string
  filename?: string
  alt?: string
  caption?: string
  credit?: string
  description?: string
  tags?: Array<string>
  /**
   * The uploader's session, so the asset document is governed like content
   * (publishers commit, authors stage for review). Defaults to
   * `resolveSession()` without a request: a local admin in dev/test.
   */
  session?: CmsSession
}

/** Normalize `uploads.accept` into a predicate over a sniffed type. */
function acceptsType(ext: string, kind: MediaKind): boolean {
  const accept = getCmsConfig().uploads?.accept
  if (accept === undefined || accept === 'all') return true
  if (accept === 'images-only') return kind === 'image'
  if (!Array.isArray(accept)) return true
  const set = new Set(accept.map((a) => a.toLowerCase()))
  return set.has(kind) || set.has(ext.toLowerCase())
}

function cleanTags(tags?: Array<string>): Array<string> | undefined {
  if (!tags) return undefined
  const out = [
    ...new Set(
      tags
        .map((t) => String(t).trim().slice(0, 50))
        .filter((t) => t.length > 0),
    ),
  ].slice(0, 50)
  return out.length ? out : undefined
}

/** Validate, sanitize, and store an uploaded asset (image or non-image). */
export async function saveMedia(
  input: Uint8Array,
  options: SaveMediaOptions = {},
): Promise<MediaItem> {
  const uploads = getCmsConfig().uploads ?? {}
  const maxBytes = uploads.maxBytes ?? DEFAULT_MAX_UPLOAD_BYTES
  if (input.byteLength === 0) {
    throw new CmsError('Upload is empty.', 'BAD_REQUEST')
  }
  if (input.byteLength > maxBytes) {
    throw new CmsError(
      `Upload exceeds the ${Math.round(maxBytes / 1024)} KiB limit.`,
      'PAYLOAD_TOO_LARGE',
      { maxBytes },
    )
  }
  const hintExt = extFromName(options.filename)
  const sniffed = sniffMedia(input, { hintMime: options.hintMime, hintExt })
  if (!sniffed) {
    throw new CmsError('Unsupported file type.', 'UNSUPPORTED_MEDIA_TYPE')
  }
  if (!acceptsType(sniffed.ext, sniffed.kind)) {
    throw new CmsError(
      `Uploads of type "${sniffed.ext}" are not accepted.`,
      'UNSUPPORTED_MEDIA_TYPE',
    )
  }
  let bytes = input
  if (sniffed.ext === 'svg') {
    if (uploads.allowSvg === false) {
      throw new CmsError('SVG uploads are disabled.', 'UNSUPPORTED_MEDIA_TYPE')
    }
    bytes = new TextEncoder().encode(
      sanitizeSvg(new TextDecoder().decode(input)),
    )
  }
  const id = randomUUID()
  const key = `${id}.${sniffed.ext}`
  const adapter = resolveMediaAdapter()
  await adapter.put(key, bytes, { contentType: sniffed.mime })
  const dims =
    sniffed.kind === 'image' ? imageDimensions(bytes, sniffed.ext) : null
  const tags = cleanTags(options.tags)
  const record: MediaRecord = {
    id,
    key,
    filename: sanitizeFilename(options.filename) ?? key,
    ext: sniffed.ext,
    mime: sniffed.mime,
    sizeBytes: bytes.byteLength,
    kind: sniffed.kind,
    ...(dims ?? {}),
    ...(options.alt ? { alt: options.alt.slice(0, 1000) } : {}),
    ...(options.caption ? { caption: options.caption.slice(0, 1000) } : {}),
    ...(options.credit ? { credit: options.credit.slice(0, 500) } : {}),
    ...(options.description
      ? { description: options.description.slice(0, 5000) }
      : {}),
    ...(tags ? { tags } : {}),
    createdAt: new Date().toISOString(),
  }
  // The bytes are written; the *metadata* now goes through the governed asset
  // document write path. A failed commit deletes the orphaned blob.
  const session = await sessionFor(options.session)
  try {
    const assetDoc = await createAssetDocument(
      id,
      recordToAssetDoc(record, sniffed.kind),
      session,
    )
    return toItem(assetDocToRecord(id, assetDoc))
  } catch (err) {
    await adapter.delete(key).catch(() => {})
    throw err
  }
}

function extFromName(name?: string): string | undefined {
  if (!name) return undefined
  const dot = name.lastIndexOf('.')
  if (dot <= 0 || dot === name.length - 1) return undefined
  const ext = name.slice(dot + 1).toLowerCase()
  return /^[a-z0-9]+$/.test(ext) ? ext : undefined
}

function sanitizeFilename(name?: string): string | undefined {
  if (!name) return undefined
  const base = name
    .split(/[\\/]/)
    .pop()
    ?.replace(/[^\w.\- ]+/g, '_')
    .trim()
  return base ? base.slice(0, 200) : undefined
}

export async function getMediaItem(
  urlOrId: string,
  session?: CmsSession,
): Promise<MediaItem | null> {
  const id = mediaIdFromUrl(urlOrId)
  if (!id) return null
  const record = await findRecord(id, await sessionFor(session))
  return record ? toItem(record) : null
}

/** Matches a record against the library search/kind filters, in memory. */
function matchesMediaFilter(
  record: MediaRecord,
  search: string | undefined,
  kind: MediaKind | undefined,
): boolean {
  if (kind && record.kind !== kind) return false
  if (!search) return true
  const needle = search.toLowerCase()
  const haystack = [
    record.filename,
    record.alt,
    record.caption,
    record.description,
    ...(record.tags ?? []),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
  return haystack.includes(needle)
}

export async function listMediaItems(
  options: {
    limit?: number
    offset?: number
    search?: string
    kind?: MediaKind
    session?: CmsSession
  } = {},
): Promise<{ items: Array<MediaItem>; total: number }> {
  const adapter = resolveMediaAdapter()
  await ensureIndexed(adapter)
  const session = await sessionFor(options.session)
  const search = options.search?.slice(0, 200)
  const kind = options.kind

  // The media library is exactly the asset collection (newest first); the
  // `media`→`asset` migration + loose-blob adoption keep it complete, so there
  // is no `media`-table read here.
  const byId = new Map<string, MediaRecord>()
  const summaries = await queryDocumentSummariesAs(
    accessContext({ session, mode: 'edit' }),
    {
      collection: assetCollectionName(),
      search,
      sort: { field: 'updatedAt', dir: 'desc' },
    },
  )
  for (const summary of summaries.items) {
    const doc = await resolveAssetForServing(summary.id, session)
    if (doc) byId.set(summary.id, assetDocToRecord(summary.id, doc))
  }

  const all = [...byId.values()].filter((r) =>
    matchesMediaFilter(r, search, kind),
  )
  all.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 500)
  const offset = Math.max(options.offset ?? 0, 0)
  return {
    items: all.slice(offset, offset + limit).map(toItem),
    total: all.length,
  }
}

export interface UpdateMediaPatch {
  alt?: string
  filename?: string
  caption?: string
  credit?: string
  description?: string
  tags?: Array<string>
}

export async function updateMediaItem(
  urlOrId: string,
  patch: UpdateMediaPatch,
  session?: CmsSession,
): Promise<MediaItem> {
  const resolved = await sessionFor(session)
  const item = await getMediaItem(urlOrId, resolved)
  if (!item) throw new CmsError('Media not found.', 'NOT_FOUND')
  const { url: _url, ...record } = item
  const tags = patch.tags !== undefined ? cleanTags(patch.tags) : undefined
  const next: MediaRecord = {
    ...record,
    ...(patch.alt !== undefined ? { alt: patch.alt.slice(0, 1000) } : {}),
    ...(patch.filename !== undefined
      ? { filename: sanitizeFilename(patch.filename) ?? record.filename }
      : {}),
    ...(patch.caption !== undefined
      ? { caption: patch.caption.slice(0, 1000) }
      : {}),
    ...(patch.credit !== undefined
      ? { credit: patch.credit.slice(0, 500) }
      : {}),
    ...(patch.description !== undefined
      ? { description: patch.description.slice(0, 5000) }
      : {}),
    ...(patch.tags !== undefined ? { tags: tags ?? [] } : {}),
  }
  // Drop emptied optional fields so blanking a value clears it.
  for (const k of ['alt', 'caption', 'credit', 'description'] as const) {
    if (next[k] === '') delete next[k]
  }
  if (next.tags && next.tags.length === 0) delete next.tags
  // Edits flow through the governed asset document (`getMediaItem` above
  // resolved one, adopting a loose blob if needed). The asset doc is a merge
  // target, so blanking a field means setting it to the empty value explicitly
  // (merging an *omitted* key keeps the old one); the collection schema
  // normalizes '' / [] to the field defaults.
  const id = requireMediaId(urlOrId)
  const assetPatch: Partial<AssetDoc> = {}
  if (patch.filename !== undefined) assetPatch.filename = next.filename
  if (patch.alt !== undefined) assetPatch.alt = next.alt ?? ''
  if (patch.caption !== undefined) assetPatch.caption = next.caption ?? ''
  if (patch.credit !== undefined) assetPatch.credit = next.credit ?? ''
  if (patch.description !== undefined)
    assetPatch.description = next.description ?? ''
  if (patch.tags !== undefined) assetPatch.tags = next.tags ?? []
  const updated = await updateAssetDocument(id, assetPatch, resolved)
  return toItem(assetDocToRecord(id, updated))
}

/** The media id from a URL/id, or throw: callers pass an already-validated id. */
function requireMediaId(urlOrId: string): string {
  const parsed = mediaIdFromUrl(urlOrId)
  if (!parsed) throw new CmsError('Media not found.', 'NOT_FOUND')
  return parsed
}

/**
 * Documents (published or staged) whose content references this media —
 * structurally through `asset` fields (via `findReferences`) and by the stored
 * `/api/media/<id>` string that an `image` field (a URL-valued image, the
 * string specialization of an image asset) holds (a substring scan).
 */
export async function findMediaUsage(
  urlOrId: string,
): Promise<Array<{ collection: string; id: string }>> {
  const mediaId = mediaIdFromUrl(urlOrId)
  if (!mediaId) return []
  const storage = await getStorage()
  const seen = new Set<string>()
  const used: Array<{ collection: string; id: string }> = []
  const add = (collection: string, docId: string) => {
    const key = `${collection}/${docId}`
    if (seen.has(key)) return
    seen.add(key)
    used.push({ collection, id: docId })
  }
  // Structural `asset` references (committed + pending), access-unaware here;
  // the readable projection is computed by the op layer.
  for (const ref of await findReferencesAs(
    systemContext('media usage: every structural reference'),
    assetCollectionName(),
    mediaId,
  )) {
    add(ref.collection, ref.id)
  }
  // `image` fields (and markdown bodies) store the `/api/media/<id>` URL string.
  for (const doc of await storage.findDocumentsContaining(mediaUrl(mediaId))) {
    add(doc.collection, doc.id)
  }
  for (const p of await storage.listPending()) {
    if (JSON.stringify(p.after ?? {}).includes(mediaUrl(mediaId))) {
      add(p.collection, p.docId)
    }
  }
  return used
}

/**
 * Delete a media asset. Refuses while referenced unless `force`. The asset
 * document is purged (hard-deleted), which removes its blob (via the asset
 * purge hook); the explicit adapter delete below is a backstop for a loose
 * blob with no document, and the `deleteMedia` call clears any stale legacy
 * `media` row. Blobs left behind by a crash are caught by `sweepAssetOrphans()`.
 */
export async function deleteMediaItem(
  urlOrId: string,
  options: { force?: boolean; session?: CmsSession } = {},
): Promise<boolean> {
  const mediaId = mediaIdFromUrl(urlOrId)
  if (!mediaId) return false
  const session = await sessionFor(options.session)
  const record = await findRecord(mediaId, session)
  if (!record) return false
  if (!options.force) {
    const usage = await findMediaUsage(mediaId)
    if (usage.length) {
      throw new CmsError(
        `Media is used by ${usage.length} document(s).`,
        'CONFLICT',
        { usage },
      )
    }
  }
  // Purge the asset document (if any) so the blob can be removed; also clear
  // any stale legacy `media` row (the table is retained but no longer read).
  const asset = await resolveAssetForServing(mediaId, session)
  if (asset) {
    await deleteDocument(assetCollectionName(), mediaId, {
      actor: session.user?.id ?? session.user?.name ?? 'human',
      force: options.force,
      purge: true,
      session,
    })
  }
  await resolveMediaAdapter().delete(record.key)
  await (await getStorage()).deleteMedia(mediaId)
  transformCache.clear()
  return true
}

// ---- reads + transforms ------------------------------------------------

export type ImageFormat = 'webp' | 'avif' | 'png' | 'jpeg'

export interface ImageTransform {
  width?: number
  /**
   * Target height. When both `width` and `height` are given and the box's
   * aspect ratio differs from the source, the image is cropped to cover the
   * box, centered on the asset's `focalPoint` (center when absent).
   */
  height?: number
  format?: ImageFormat
  quality?: number
}

/** Widths transforms snap to, so arbitrary `?w=` can't explode the cache. */
export const IMAGE_WIDTHS = [
  64, 128, 256, 384, 640, 750, 828, 1080, 1200, 1920, 2048, 3840,
]

const RASTER = new Set(['png', 'jpg', 'webp', 'avif', 'gif'])

export interface MediaRead {
  record: MediaRecord
  bytes: Uint8Array
  mime: string
  /** Set when the adapter serves this object directly (CDN / public bucket). */
  redirect?: string
  /** True when `bytes` is a transformed derivative. */
  transformed: boolean
}

const transformCache = new Map<string, { bytes: Uint8Array; mime: string }>()
const TRANSFORM_CACHE_MAX = 64

interface SharpResizeOptions {
  width?: number
  height?: number
  withoutEnlargement?: boolean
  fit?: 'cover' | 'contain' | 'fill' | 'inside' | 'outside'
}
type SharpFactory = (input: Uint8Array) => {
  resize: (opts: SharpResizeOptions) => SharpChain
} & SharpChain
interface SharpChain {
  resize: (opts: SharpResizeOptions) => SharpChain
  extract: (region: {
    left: number
    top: number
    width: number
    height: number
  }) => SharpChain
  toFormat: (format: string, opts: { quality: number }) => SharpChain
  toBuffer: () => Promise<Uint8Array>
}

let sharpLoad: Promise<SharpFactory | null> | null = null
function loadSharp(): Promise<SharpFactory | null> {
  sharpLoad ??= nodeImport<{ default: SharpFactory }>('sharp')
    .then((m) => m.default)
    .catch(() => null)
  return sharpLoad
}

export function snapWidth(width: number): number {
  return IMAGE_WIDTHS.find((w) => w >= width) ?? 3840
}

/** Snap a requested height to the same ladder as widths (bounded cache). */
export function snapHeight(height: number): number {
  return IMAGE_WIDTHS.find((h) => h >= height) ?? 3840
}

/**
 * The crop window (in *source* pixels) that covers a `targetW×targetH` box at
 * the source aspect ratio, positioned so the focal point maps as close to the
 * window's center as the image bounds allow. Returns `null` when the source
 * dimensions are unknown or no crop is needed (aspect ratios already match).
 *
 * This is sharp-independent so it can be unit-tested directly: the returned
 * `left`/`top` differ from a centered crop whenever the focal point is
 * off-center and there is slack along that axis.
 */
export function focalCropWindow(
  srcW: number,
  srcH: number,
  targetW: number,
  targetH: number,
  focal: { x: number; y: number } = { x: 0.5, y: 0.5 },
): { left: number; top: number; width: number; height: number } | null {
  if (
    !(srcW > 0 && srcH > 0 && targetW > 0 && targetH > 0) ||
    // Same aspect ratio (within a pixel of rounding): a plain resize suffices.
    Math.abs(srcW * targetH - srcH * targetW) < Math.max(srcW, srcH)
  ) {
    return null
  }
  const targetRatio = targetW / targetH
  const srcRatio = srcW / srcH
  let cropW = srcW
  let cropH = srcH
  if (srcRatio > targetRatio) {
    // Source is wider than the target box: crop the width.
    cropW = Math.round(srcH * targetRatio)
  } else {
    // Source is taller: crop the height.
    cropH = Math.round(srcW / targetRatio)
  }
  const fx = Math.min(Math.max(focal.x, 0), 1)
  const fy = Math.min(Math.max(focal.y, 0), 1)
  // Center the crop on the focal point, then clamp so it stays in bounds.
  const left = Math.min(
    Math.max(Math.round(srcW * fx - cropW / 2), 0),
    srcW - cropW,
  )
  const top = Math.min(
    Math.max(Math.round(srcH * fy - cropH / 2), 0),
    srcH - cropH,
  )
  return { left, top, width: cropW, height: cropH }
}

/** Qualities transforms snap to, for the same reason as `IMAGE_WIDTHS`. */
export const IMAGE_QUALITIES = [30, 50, 65, 80, 90, 100]

export function snapQuality(quality: number): number {
  return IMAGE_QUALITIES.find((q) => q >= quality) ?? 100
}

export interface ReadMediaOptions {
  /** Runs before an uncached transform is computed (rate limiting). */
  beforeTransform?: () => Promise<void>
  /**
   * The requesting session. A pending (staged) asset resolves only for its
   * authenticated uploader; everyone else gets the committed version or 404.
   * Defaults to `resolveSession()` without a request.
   */
  session?: CmsSession
}

/**
 * Read media bytes, optionally resized / re-encoded. Transforms need the
 * optional `sharp` package; without it the original is returned.
 */
export async function readMedia(
  urlOrId: string,
  transform: ImageTransform = {},
  options: ReadMediaOptions = {},
): Promise<MediaRead | null> {
  const id = mediaIdFromUrl(urlOrId)
  if (!id) return null
  const record = await findRecord(id, await sessionFor(options.session))
  if (!record) return null
  const adapter = resolveMediaAdapter()
  const wantsTransform =
    RASTER.has(record.ext) &&
    Boolean(transform.width || transform.height || transform.format)

  if (!wantsTransform) {
    const direct = adapter.publicUrl?.(record.key)
    if (direct) {
      return {
        record,
        bytes: new Uint8Array(),
        mime: record.mime,
        redirect: direct,
        transformed: false,
      }
    }
  }
  const obj = await adapter.get(record.key)
  if (!obj) return null
  if (!wantsTransform) {
    return { record, bytes: obj.bytes, mime: record.mime, transformed: false }
  }

  const width = transform.width ? snapWidth(transform.width) : undefined
  const height = transform.height ? snapHeight(transform.height) : undefined
  const format = transform.format
  const quality = snapQuality(transform.quality ?? 80)
  // An aspect-changing crop (both width + height, differing ratio) is centered
  // on the asset's focal point, so the focal point is part of the cache key.
  const focal = isFocalPoint(record.focalPoint)
    ? record.focalPoint
    : { x: 0.5, y: 0.5 }
  const crop =
    width && height && record.width && record.height
      ? focalCropWindow(record.width, record.height, width, height, focal)
      : null
  const focalKey = crop ? `${focal.x.toFixed(4)},${focal.y.toFixed(4)}` : ''
  const cacheKey = `${id}|${width ?? ''}|${height ?? ''}|${format ?? ''}|${quality}|${focalKey}`
  const cached = transformCache.get(cacheKey)
  if (cached) return { record, ...cached, transformed: true }

  await options.beforeTransform?.()
  const sharp = await loadSharp()
  if (!sharp) {
    return { record, bytes: obj.bytes, mime: record.mime, transformed: false }
  }
  try {
    let chain: SharpChain = sharp(obj.bytes)
    if (crop) {
      // Crop around the focal point first, then resize the (now correctly
      // proportioned) window down to the requested box.
      chain = chain
        .extract(crop)
        .resize({ width, height, withoutEnlargement: true })
    } else if (width || height) {
      chain = chain.resize({
        ...(width ? { width } : {}),
        ...(height ? { height } : {}),
        withoutEnlargement: true,
      })
    }
    const outFormat = format ?? (record.ext === 'jpg' ? 'jpeg' : record.ext)
    chain = chain.toFormat(outFormat, { quality })
    const bytes = new Uint8Array(await chain.toBuffer())
    const mime = `image/${outFormat}`
    if (transformCache.size >= TRANSFORM_CACHE_MAX) {
      const oldest = transformCache.keys().next().value
      if (oldest !== undefined) transformCache.delete(oldest)
    }
    transformCache.set(cacheKey, { bytes, mime })
    return { record, bytes, mime, transformed: true }
  } catch {
    return { record, bytes: obj.bytes, mime: record.mime, transformed: false }
  }
}

/** Response headers for served media: immutable caching + safe SVG delivery. */
export function mediaResponseHeaders(
  read: Pick<MediaRead, 'mime' | 'record' | 'bytes'>,
  etag: string,
): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': read.mime,
    'Content-Length': String(read.bytes.byteLength),
    'Cache-Control': 'public, max-age=31536000, immutable',
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
    Vary: 'Accept',
  }
  if (read.mime === 'image/svg+xml') {
    headers['Content-Security-Policy'] =
      "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox"
  }
  return headers
}
