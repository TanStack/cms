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
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  ogv: 'video/ogg',
}

export interface SniffResult {
  ext: string
  mime: string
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
 * Detect an image or video type from magic bytes. Images are tried first so
 * AVIF (which shares the `ftyp` container with MP4) is never seen as video.
 */
export function sniffMedia(
  bytes: Uint8Array,
  hintMime?: string,
): SniffResult | null {
  return sniffImage(bytes, hintMime) ?? sniffVideo(bytes)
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
