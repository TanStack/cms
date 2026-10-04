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
  writeFileSync,
} from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

const UPLOAD_DIR = join(process.cwd(), '.data', 'uploads')

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
}

/** Sniff image type from magic bytes so the extension matches the content. */
function sniff(bytes: Buffer): { ext: string; mime: string } {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return { ext: 'jpg', mime: 'image/jpeg' }
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return { ext: 'png', mime: 'image/png' }
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return { ext: 'gif', mime: 'image/gif' }
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45
  )
    return { ext: 'webp', mime: 'image/webp' }
  return { ext: 'png', mime: 'image/png' }
}

/** Save raw image bytes, return the public URL path (/api/media/<id>). */
export function saveImage(bytes: Buffer, _hintMime?: string): string {
  mkdirSync(UPLOAD_DIR, { recursive: true })
  const { ext } = sniff(bytes)
  const id = randomUUID()
  writeFileSync(join(UPLOAD_DIR, `${id}.${ext}`), bytes)
  return `/api/media/${id}`
}

/** Read bytes back for a stored media URL or bare id. */
export function readImage(
  urlOrId: string,
): { bytes: Buffer; mime: string } | null {
  const id = urlOrId.replace(/^\/api\/media\//, '').replace(/\.[a-z]+$/, '')
  // Only a plain uuid is allowed — no path traversal.
  if (!/^[a-f0-9-]+$/i.test(id)) return null
  if (!existsSync(UPLOAD_DIR)) return null
  const match = readdirSync(UPLOAD_DIR).find((f) => f.startsWith(`${id}.`))
  if (!match) return null
  const path = join(UPLOAD_DIR, match)
  if (!existsSync(path)) return null
  const ext = match.split('.').pop()?.toLowerCase() ?? 'png'
  return { bytes: readFileSync(path), mime: MIME_BY_EXT[ext] ?? 'image/png' }
}
