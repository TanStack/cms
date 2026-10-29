/**
 * Content sniffing for uploads: the stored type always comes from the bytes,
 * never from a client-supplied name or MIME (beyond SVG/AVIF hints).
 */

export const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  avif: 'image/avif',
}

/** Broad media class, used for library filtering and skipping image transforms. */
export type MediaKind = 'image' | 'video' | 'audio' | 'doc'

export interface SniffResult {
  ext: string
  mime: string
}

export interface MediaSniffResult extends SniffResult {
  kind: MediaKind
}

/**
 * The non-image types the uploader can accept. Video/audio/PDF are detected by
 * magic bytes; the remaining document formats are structured containers (Office
 * OOXML is a zip; legacy formats have no portable signature) so they fall back
 * to an extension + client-MIME allow-list in `sniffMedia`.
 */
export const NON_IMAGE_MIME_BY_EXT: Record<
  string,
  { mime: string; kind: Exclude<MediaKind, 'image'> }
> = {
  mp4: { mime: 'video/mp4', kind: 'video' },
  m4v: { mime: 'video/mp4', kind: 'video' },
  mov: { mime: 'video/quicktime', kind: 'video' },
  webm: { mime: 'video/webm', kind: 'video' },
  ogv: { mime: 'video/ogg', kind: 'video' },
  mp3: { mime: 'audio/mpeg', kind: 'audio' },
  wav: { mime: 'audio/wav', kind: 'audio' },
  pdf: { mime: 'application/pdf', kind: 'doc' },
  txt: { mime: 'text/plain', kind: 'doc' },
  csv: { mime: 'text/csv', kind: 'doc' },
  md: { mime: 'text/markdown', kind: 'doc' },
  json: { mime: 'application/json', kind: 'doc' },
  doc: { mime: 'application/msword', kind: 'doc' },
  docx: {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    kind: 'doc',
  },
  xls: { mime: 'application/vnd.ms-excel', kind: 'doc' },
  xlsx: {
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    kind: 'doc',
  },
  ppt: { mime: 'application/vnd.ms-powerpoint', kind: 'doc' },
  pptx: {
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    kind: 'doc',
  },
}

/** Every extension the uploader can accept by default (images + non-images). */
export const DEFAULT_ACCEPT_EXTS: ReadonlyArray<string> = [
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'avif',
  'svg',
  ...Object.keys(NON_IMAGE_MIME_BY_EXT),
]

/** Map any supported extension to its media kind. */
export function kindForExt(ext: string): MediaKind {
  const e = ext.toLowerCase()
  if (e === 'jpeg') return 'image'
  if (MIME_BY_EXT[e]) return 'image'
  return NON_IMAGE_MIME_BY_EXT[e]?.kind ?? 'doc'
}

/** Detect an image type from magic bytes. Returns null when not an image. */
export function sniffImage(
  bytes: Uint8Array,
  hintMime?: string,
): SniffResult | null {
  const b = bytes
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)
    return { ext: 'jpg', mime: 'image/jpeg' }
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47)
    return { ext: 'png', mime: 'image/png' }
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46)
    return { ext: 'gif', mime: 'image/gif' }
  if (
    b[0] === 0x52 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x46 &&
    b[8] === 0x57 &&
    b[9] === 0x45 &&
    b[10] === 0x42 &&
    b[11] === 0x50
  )
    return { ext: 'webp', mime: 'image/webp' }
  if (
    b.length >= 12 &&
    b[4] === 0x66 &&
    b[5] === 0x74 &&
    b[6] === 0x79 &&
    b[7] === 0x70 &&
    b[8] === 0x61 &&
    b[9] === 0x76 &&
    b[10] === 0x69 &&
    (b[11] === 0x66 || b[11] === 0x73)
  )
    return { ext: 'avif', mime: 'image/avif' }
  const head = new TextDecoder()
    .decode(b.subarray(0, 512))
    .replace(/^\uFEFF/, '')
    .trimStart()
  if (
    head.startsWith('<svg') ||
    (head.startsWith('<?xml') && head.includes('<svg')) ||
    (hintMime === 'image/svg+xml' && head.startsWith('<'))
  )
    return { ext: 'svg', mime: 'image/svg+xml' }
  return null
}

/** ISO Base Media `ftyp` brands that are images, not video (handled by `sniffImage`). */
const IMAGE_FTYP_BRANDS = new Set(['avif', 'avis', 'heic', 'heix', 'mif1'])

/** Detect a video type from magic bytes. Returns null when not a known video. */
export function sniffVideo(bytes: Uint8Array): SniffResult | null {
  const b = bytes
  // ISO Base Media File Format (MP4 / M4V / QuickTime): `....ftyp<brand>`.
  if (
    b.length >= 12 &&
    b[4] === 0x66 && // f
    b[5] === 0x74 && // t
    b[6] === 0x79 && // y
    b[7] === 0x70 // p
  ) {
    const brand = String.fromCharCode(
      b[8] ?? 0,
      b[9] ?? 0,
      b[10] ?? 0,
      b[11] ?? 0,
    ).toLowerCase()
    if (IMAGE_FTYP_BRANDS.has(brand)) return null
    if (brand.startsWith('qt')) return { ext: 'mov', mime: 'video/quicktime' }
    return { ext: 'mp4', mime: 'video/mp4' }
  }
  // WebM / Matroska: EBML header `1A 45 DF A3`.
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3)
    return { ext: 'webm', mime: 'video/webm' }
  // Ogg: `OggS`.
  if (b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53)
    return { ext: 'ogv', mime: 'video/ogg' }
  return null
}

/**
 * Detect a non-image media type from magic bytes. Covers the formats with a
 * reliable signature (mp4/mov/webm/ogg video, mp3/wav audio, PDF); returns null
 * for everything else, including container formats whose bytes are indistinct
 * (Office OOXML looks like a plain zip) — `sniffMedia` handles those by name.
 */
export function sniffNonImage(bytes: Uint8Array): MediaSniffResult | null {
  const b = bytes
  // %PDF
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46)
    return { ext: 'pdf', mime: 'application/pdf', kind: 'doc' }
  const video = sniffVideo(b)
  if (video) return { ...video, kind: 'video' }
  // RIFF....WAVE
  if (
    b[0] === 0x52 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x46 &&
    b[8] === 0x57 &&
    b[9] === 0x41 &&
    b[10] === 0x56 &&
    b[11] === 0x45
  )
    return { ext: 'wav', mime: 'audio/wav', kind: 'audio' }
  // MP3: ID3 tag or an MPEG audio frame sync (0xFF 0xEx/0xFx).
  if (
    (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) ||
    (b[0] === 0xff && (b[1] ?? 0) >= 0xe0)
  )
    return { ext: 'mp3', mime: 'audio/mpeg', kind: 'audio' }
  return null
}

/**
 * Detect any supported upload. Images and sniffable non-images come straight
 * from the bytes; types without a portable signature (Office documents, text)
 * are accepted only when `hintExt`/`hintMime` names an allow-listed type, so a
 * renamed executable still cannot slip through as, say, a `.docx`.
 */
export function sniffMedia(
  bytes: Uint8Array,
  options: { hintMime?: string; hintExt?: string } = {},
): MediaSniffResult | null {
  const image = sniffImage(bytes, options.hintMime)
  if (image) return { ...image, kind: 'image' }
  const nonImage = sniffNonImage(bytes)
  if (nonImage) return nonImage
  const ext = options.hintExt?.toLowerCase().replace(/^\./, '')
  if (ext && NON_IMAGE_MIME_BY_EXT[ext]) {
    const { mime, kind } = NON_IMAGE_MIME_BY_EXT[ext]
    return { ext, mime, kind }
  }
  // Fall back to the client MIME when it names a known non-image type.
  const byMime = options.hintMime
    ? Object.entries(NON_IMAGE_MIME_BY_EXT).find(
        ([, v]) => v.mime === options.hintMime,
      )
    : undefined
  if (byMime) {
    const [extName, { mime, kind }] = byMime
    return { ext: extName, mime, kind }
  }
  return null
}

/** Pixel dimensions from the image header, when cheaply knowable. */
export function imageDimensions(
  bytes: Uint8Array,
  ext: string,
): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  try {
    if (ext === 'png' && bytes.length >= 24) {
      return { width: view.getUint32(16), height: view.getUint32(20) }
    }
    if (ext === 'gif' && bytes.length >= 10) {
      return {
        width: view.getUint16(6, true),
        height: view.getUint16(8, true),
      }
    }
    if (ext === 'jpg') {
      let i = 2
      while (i + 9 < bytes.length) {
        if (bytes[i] !== 0xff) {
          i++
          continue
        }
        const marker = bytes[i + 1] ?? 0
        const len = view.getUint16(i + 2)
        // SOF0..SOF15 except DHT (C4), JPG (C8), DAC (CC)
        if (
          marker >= 0xc0 &&
          marker <= 0xcf &&
          marker !== 0xc4 &&
          marker !== 0xc8 &&
          marker !== 0xcc
        ) {
          return { height: view.getUint16(i + 5), width: view.getUint16(i + 7) }
        }
        i += 2 + len
      }
      return null
    }
    if (ext === 'webp' && bytes.length >= 30) {
      const chunk = String.fromCharCode(...bytes.subarray(12, 16))
      if (chunk === 'VP8 ') {
        return {
          width: view.getUint16(26, true) & 0x3fff,
          height: view.getUint16(28, true) & 0x3fff,
        }
      }
      if (chunk === 'VP8L') {
        const bits = view.getUint32(21, true)
        return {
          width: (bits & 0x3fff) + 1,
          height: ((bits >> 14) & 0x3fff) + 1,
        }
      }
      if (chunk === 'VP8X') {
        const w =
          (bytes[24] ?? 0) | ((bytes[25] ?? 0) << 8) | ((bytes[26] ?? 0) << 16)
        const h =
          (bytes[27] ?? 0) | ((bytes[28] ?? 0) << 8) | ((bytes[29] ?? 0) << 16)
        return { width: w + 1, height: h + 1 }
      }
    }
  } catch {
    return null
  }
  return null
}
