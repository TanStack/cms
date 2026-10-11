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
import { CmsError } from '../errors'
import { localMedia } from '../media/local'
import { MIME_BY_EXT, imageDimensions, sniffMedia } from '../media/sniff'
import { nodeImport } from '../storage/node-import'
import { resolveDataDir } from '../storage/node-sqlite'
import { getStorage } from './storage'
import { sanitizeSvg } from './svg'
import type { MediaAdapter } from '../media/types'
import type { MediaRecord } from '../storage/types'

export const MEDIA_URL_PREFIX = '/api/media/'
export const DEFAULT_MAX_UPLOAD_BYTES = 10 * 1024 * 1024

export interface MediaItem extends MediaRecord {
  url: string
}

const defaultAdapters = new Map<string, MediaAdapter>()
const indexed = new WeakSet<MediaAdapter>()

/** The adapter configured via `defineCms({ media })`, or local disk. */
export function resolveMediaAdapter(): MediaAdapter {
  const configured = getCmsConfig().media
  if (configured) return configured
  const dir = `${resolveDataDir()}/uploads`
  let adapter = defaultAdapters.get(dir)
  if (!adapter) {
    adapter = localMedia({ dir })
    defaultAdapters.set(dir, adapter)
  }
  return adapter
}

export function mediaUrl(id: string): string {
  return `${MEDIA_URL_PREFIX}${id}`
}

/** Media id from a `/api/media/<id>` URL or bare id; null when malformed. */
export function mediaIdFromUrl(urlOrId: string): string | null {
  const raw = urlOrId
    .replace(/^https?:\/\/[^/]+/, '')
    .replace(/[?#].*$/, '')
    .replace(/^\/api\/media\//, '')
    .replace(/\.(png|jpe?g|gif|webp|svg|avif|mp4|m4v|mov|webm|ogv)$/i, '')
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(raw) ? raw : null
}

function toItem(record: MediaRecord): MediaItem {
  return { ...record, url: mediaUrl(record.id) }
}

/**
 * Register objects already in the byte store (e.g. a pre-1.0 `.data/uploads`
 * directory, or files copied in by a migration) once per process.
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
    if (!MIME_BY_EXT[ext] || mediaIdFromUrl(id) !== id) continue
    if (await storage.getMedia(id)) continue
    await registerExisting(
      adapter,
      id,
      entry.key,
      entry.size,
      entry.lastModified,
    )
  }
}

async function registerExisting(
  adapter: MediaAdapter,
  id: string,
  key: string,
  size?: number,
  lastModified?: Date,
): Promise<MediaRecord | null> {
  const obj = await adapter.get(key)
  if (!obj) return null
  const ext = key.slice(key.lastIndexOf('.') + 1).toLowerCase()
  const sniffed = sniffMedia(obj.bytes) ?? {
    ext: ext === 'jpeg' ? 'jpg' : ext,
    mime: MIME_BY_EXT[ext] ?? 'application/octet-stream',
  }
  const dims = imageDimensions(obj.bytes, sniffed.ext)
  const record: MediaRecord = {
    id,
    key,
    filename: key,
    ext: sniffed.ext,
    mime: sniffed.mime,
    sizeBytes: size ?? obj.bytes.byteLength,
    ...(dims ?? {}),
    createdAt: (lastModified ?? new Date()).toISOString(),
  }
  await (await getStorage()).putMedia(record)
  return record
}

async function findRecord(id: string): Promise<MediaRecord | null> {
  const storage = await getStorage()
  const record = await storage.getMedia(id)
  if (record) return record
  // Unindexed local file (copied in after startup): probe known extensions.
  // Remote stores are indexed via `list()` only — probing costs a request each.
  const adapter = resolveMediaAdapter()
  if (adapter.name !== 'local') return null
  for (const ext of Object.keys(MIME_BY_EXT)) {
    const key = `${id}.${ext}`
    const found = await registerExisting(adapter, id, key)
    if (found) return found
  }
  return null
}

export interface SaveMediaOptions {
  /** Client-declared MIME; only used to disambiguate SVG / AVIF. */
  hintMime?: string
  filename?: string
  alt?: string
}

/** Validate, sanitize, and store an uploaded image or video. */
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
  const sniffed = sniffMedia(input, options.hintMime)
  if (!sniffed) {
    throw new CmsError(
      'Unsupported file type: expected an image (PNG, JPEG, GIF, WebP, AVIF, SVG) ' +
        'or video (MP4, MOV, WebM, Ogg).',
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
  const dims = imageDimensions(bytes, sniffed.ext)
  const record: MediaRecord = {
    id,
    key,
    filename: sanitizeFilename(options.filename) ?? key,
    ext: sniffed.ext,
    mime: sniffed.mime,
    sizeBytes: bytes.byteLength,
    ...(dims ?? {}),
    ...(options.alt ? { alt: options.alt.slice(0, 1000) } : {}),
    createdAt: new Date().toISOString(),
  }
  try {
    await (await getStorage()).putMedia(record)
  } catch (err) {
    await adapter.delete(key).catch(() => {})
    throw err
  }
  return toItem(record)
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

export async function getMediaItem(urlOrId: string): Promise<MediaItem | null> {
  const id = mediaIdFromUrl(urlOrId)
  if (!id) return null
  const record = await findRecord(id)
  return record ? toItem(record) : null
}

export async function listMediaItems(
  options: { limit?: number; offset?: number } = {},
): Promise<{ items: Array<MediaItem>; total: number }> {
  const adapter = resolveMediaAdapter()
  await ensureIndexed(adapter)
  const page = await (
    await getStorage()
  ).listMedia({
    limit: Math.min(Math.max(options.limit ?? 100, 1), 500),
    offset: Math.max(options.offset ?? 0, 0),
  })
  return { items: page.items.map(toItem), total: page.total }
}

export async function updateMediaItem(
  urlOrId: string,
  patch: { alt?: string; filename?: string },
): Promise<MediaItem> {
  const item = await getMediaItem(urlOrId)
  if (!item) throw new CmsError('Media not found.', 'NOT_FOUND')
  const { url: _url, ...record } = item
  const next: MediaRecord = {
    ...record,
    ...(patch.alt !== undefined ? { alt: patch.alt.slice(0, 1000) } : {}),
    ...(patch.filename !== undefined
      ? { filename: sanitizeFilename(patch.filename) ?? record.filename }
      : {}),
  }
  await (await getStorage()).putMedia(next)
  return toItem(next)
}

/** Documents (published or staged) whose content references this media. */
export async function findMediaUsage(
  urlOrId: string,
): Promise<Array<{ collection: string; id: string }>> {
  const id = mediaIdFromUrl(urlOrId)
  if (!id) return []
  const storage = await getStorage()
  const used = await storage.findDocumentsContaining(mediaUrl(id))
  const seen = new Set(used.map((u) => `${u.collection}/${u.id}`))
  for (const p of await storage.listPending()) {
    if (JSON.stringify(p.after ?? {}).includes(mediaUrl(id))) {
      const k = `${p.collection}/${p.docId}`
      if (!seen.has(k)) {
        seen.add(k)
        used.push({ collection: p.collection, id: p.docId })
      }
    }
  }
  return used
}

/** Delete media. Refuses while referenced unless `force`. */
export async function deleteMediaItem(
  urlOrId: string,
  options: { force?: boolean } = {},
): Promise<boolean> {
  const id = mediaIdFromUrl(urlOrId)
  if (!id) return false
  const record = await findRecord(id)
  if (!record) return false
  if (!options.force) {
    const usage = await findMediaUsage(id)
    if (usage.length) {
      throw new CmsError(
        `Media is used by ${usage.length} document(s).`,
        'CONFLICT',
        { usage },
      )
    }
  }
  await resolveMediaAdapter().delete(record.key)
  await (await getStorage()).deleteMedia(id)
  transformCache.clear()
  return true
}

// ---- reads + transforms ------------------------------------------------

export type ImageFormat = 'webp' | 'avif' | 'png' | 'jpeg'

export interface ImageTransform {
  width?: number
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

type SharpFactory = (input: Uint8Array) => {
  resize: (opts: { width: number; withoutEnlargement: boolean }) => SharpChain
} & SharpChain
interface SharpChain {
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

/** Qualities transforms snap to, for the same reason as `IMAGE_WIDTHS`. */
export const IMAGE_QUALITIES = [30, 50, 65, 80, 90, 100]

export function snapQuality(quality: number): number {
  return IMAGE_QUALITIES.find((q) => q >= quality) ?? 100
}

export interface ReadMediaOptions {
  /** Runs before an uncached transform is computed (rate limiting). */
  beforeTransform?: () => Promise<void>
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
  const record = await findRecord(id)
  if (!record) return null
  const adapter = resolveMediaAdapter()
  const wantsTransform =
    RASTER.has(record.ext) && Boolean(transform.width || transform.format)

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
  const format = transform.format
  const quality = snapQuality(transform.quality ?? 80)
  const cacheKey = `${id}|${width ?? ''}|${format ?? ''}|${quality}`
  const cached = transformCache.get(cacheKey)
  if (cached) return { record, ...cached, transformed: true }

  await options.beforeTransform?.()
  const sharp = await loadSharp()
  if (!sharp) {
    return { record, bytes: obj.bytes, mime: record.mime, transformed: false }
  }
  try {
    let chain: SharpChain = width
      ? sharp(obj.bytes).resize({ width, withoutEnlargement: true })
      : sharp(obj.bytes)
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
