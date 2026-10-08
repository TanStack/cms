/**
 * Media storage for image fields. Files live under `.data/uploads` and are
 * served back through /api/media/<id>. The document stores only that URL path.
 *
 * The URL deliberately has NO file extension: Nitro intercepts `*.png` style
 * paths as static assets before they reach the API route, so a bare id keeps
 * the request on our handler. The real type is sniffed from the bytes.
 *
 * ponytail: local disk. Swap for S3/R2 by changing these functions; the stored
 * value stays a URL either way.
 *
 * Server-only.
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { getCmsConfig } from '@tanstack/cms-core'

export interface MediaItem {
  id: string
  url: string
  filename: string
  ext: string
  mime: string
  sizeBytes: number
  createdAt: string
}

/** Uploads live under `<dataDir>/uploads` (dataDir defaulting to `./.data`). */
function uploadDir(): string {
  const dir = getCmsConfig().dataDir ?? join(process.cwd(), '.data')
  return join(dir, 'uploads')
}

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  avif: 'image/avif',
}

/** Sniff image type from magic bytes or hint MIME so the extension matches the content. */
function sniff(
  bytes: Buffer,
  hintMime?: string,
): { ext: string; mime: string } {
  if (bytes[0] === 0xff && bytes[1] === 0xd8)
    return { ext: 'jpg', mime: 'image/jpeg' }
  if (bytes[0] === 0x89 && bytes[1] === 0x50)
    return { ext: 'png', mime: 'image/png' }
  if (bytes[0] === 0x47 && bytes[1] === 0x49)
    return { ext: 'gif', mime: 'image/gif' }
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45
  )
    return { ext: 'webp', mime: 'image/webp' }
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70 &&
    bytes[8] === 0x61 &&
    bytes[9] === 0x76 &&
    bytes[10] === 0x69 &&
    bytes[11] === 0x66
  )
    return { ext: 'avif', mime: 'image/avif' }
  if (hintMime === 'image/avif') return { ext: 'avif', mime: 'image/avif' }
  if (hintMime === 'image/svg+xml') return { ext: 'svg', mime: 'image/svg+xml' }
  const headText = bytes.subarray(0, 256).toString('utf8').trimStart()
  if (headText.startsWith('<svg') || headText.startsWith('<?xml'))
    return { ext: 'svg', mime: 'image/svg+xml' }
  return { ext: 'png', mime: 'image/png' }
}

/** Save raw image bytes, return the public URL path (/api/media/<id>). */
export function saveImage(bytes: Buffer, hintMime?: string): string {
  const dir = uploadDir()
  mkdirSync(dir, { recursive: true })
  const { ext } = sniff(bytes, hintMime)
  const id = randomUUID()
  writeFileSync(join(dir, `${id}.${ext}`), bytes)
  return `/api/media/${id}`
}

/** Read bytes back for a stored media URL or bare id. */
export function readImage(
  urlOrId: string,
): { bytes: Buffer; mime: string } | null {
  const id = urlOrId.replace(/^\/api\/media\//, '').replace(/\.[a-z]+$/, '')
  // Only a plain uuid is allowed — no path traversal.
  if (!/^[a-f0-9-]+$/i.test(id)) return null
  const dir = uploadDir()
  if (!existsSync(dir)) return null
  const match = readdirSync(dir).find((f) => f.startsWith(`${id}.`))
  if (!match) return null
  const path = join(dir, match)
  if (!existsSync(path)) return null
  const ext = match.split('.').pop()?.toLowerCase() ?? 'png'
  return { bytes: readFileSync(path), mime: MIME_BY_EXT[ext] ?? 'image/png' }
}

/** List all uploaded media files in `<dataDir>/uploads`, sorted newest first. */
export function listMedia(): Array<MediaItem> {
  const dir = uploadDir()
  if (!existsSync(dir)) return []
  const items: Array<MediaItem & { mtimeMs: number }> = []
  for (const filename of readdirSync(dir)) {
    const dotIdx = filename.lastIndexOf('.')
    if (dotIdx <= 0) continue
    const id = filename.slice(0, dotIdx)
    const ext = filename.slice(dotIdx + 1).toLowerCase()
    if (!/^[a-f0-9-]+$/i.test(id)) continue
    const fullPath = join(dir, filename)
    try {
      const stat = statSync(fullPath)
      if (!stat.isFile()) continue
      items.push({
        id,
        url: `/api/media/${id}`,
        filename,
        ext,
        mime: MIME_BY_EXT[ext] ?? 'image/png',
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
        mtimeMs: stat.mtimeMs,
      })
    } catch {
      // ignore unreadable/race deleted files
    }
  }
  items.sort((a, b) => b.mtimeMs - a.mtimeMs)
  return items.map(({ mtimeMs: _m, ...rest }) => rest)
}

/** Safely delete a media file by URL or bare UUID. */
export function deleteMedia(urlOrId: string): boolean {
  const id = urlOrId.replace(/^\/api\/media\//, '').replace(/\.[a-z]+$/, '')
  if (!/^[a-f0-9-]+$/i.test(id)) return false
  const dir = uploadDir()
  if (!existsSync(dir)) return false
  const match = readdirSync(dir).find((f) => f.startsWith(`${id}.`))
  if (!match) return false
  const path = join(dir, match)
  if (!existsSync(path)) return false
  try {
    unlinkSync(path)
    return true
  } catch {
    return false
  }
}
