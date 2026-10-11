import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defineCms } from '../src/index'
import {
  imageDimensions,
  localMedia,
  sniffImage,
  sniffMedia,
  sniffVideo,
} from '../src/media'
import { runMediaConformance } from '../src/media/conformance'
import {
  closeStore,
  commitDocument,
  deleteMediaItem,
  findMediaUsage,
  getMediaItem,
  listMediaItems,
  mediaIdFromUrl,
  readMedia,
  sanitizeSvg,
  saveMedia,
  snapWidth,
  updateMediaItem,
} from '../src/server'

const tempDirs: Array<string> = []
function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'tanstack-cms-media-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await closeStore()
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

runMediaConformance('local', () => localMedia({ dir: makeTempDir() }), {
  describe,
  it,
  expect,
})

// 2x3 PNG header (signature + IHDR)
const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x03, 0x08, 0x06,
  0x00, 0x00, 0x00,
])

// Minimal MP4: box size + `ftyp` + `isom` major brand, then padding.
const MP4 = new Uint8Array([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00,
  0x00, 0x02, 0x00, 0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32,
])
// WebM / Matroska EBML header.
const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x00, 0x00, 0x00])

function setup(extra: Record<string, unknown> = {}) {
  const dataDir = makeTempDir()
  defineCms({
    dataDir,
    collections: {
      post: {
        name: 'post',
        label: 'Posts',
        titleField: 'title',
        fields: [
          { name: 'title', label: 'Title', type: 'text' },
          { name: 'cover', label: 'Cover', type: 'image' },
        ],
      },
    },
    blockTypes: [],
    ...extra,
  })
  return dataDir
}

describe('media sniffing', () => {
  it('detects types from bytes and reads dimensions', () => {
    expect(sniffImage(PNG)?.ext).toBe('png')
    expect(imageDimensions(PNG, 'png')).toEqual({ width: 2, height: 3 })
    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 5, 0, 7, 0])
    expect(sniffImage(gif)?.ext).toBe('gif')
    expect(imageDimensions(gif, 'gif')).toEqual({ width: 5, height: 7 })
    const avif = new Uint8Array([
      0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66,
    ])
    expect(sniffImage(avif)?.mime).toBe('image/avif')
    expect(sniffImage(new TextEncoder().encode('<svg></svg>'))?.ext).toBe('svg')
    expect(sniffImage(new TextEncoder().encode('hello'))).toBeNull()
  })

  it('detects video types from bytes', () => {
    expect(sniffVideo(MP4)).toEqual({ ext: 'mp4', mime: 'video/mp4' })
    expect(sniffVideo(WEBM)).toEqual({ ext: 'webm', mime: 'video/webm' })
    const ogg = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02])
    expect(sniffVideo(ogg)).toEqual({ ext: 'ogv', mime: 'video/ogg' })
    expect(sniffVideo(PNG)).toBeNull()
    // AVIF shares the `ftyp` container but is an image, never a video.
    const avif = new Uint8Array([
      0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66,
    ])
    expect(sniffVideo(avif)).toBeNull()
  })

  it('sniffMedia prefers images then falls back to video', () => {
    expect(sniffMedia(PNG)?.mime).toBe('image/png')
    expect(sniffMedia(MP4)?.mime).toBe('video/mp4')
    expect(sniffMedia(new TextEncoder().encode('nope'))).toBeNull()
  })

  it('normalizes media ids from URLs', () => {
    expect(mediaIdFromUrl('/api/media/abc-123')).toBe('abc-123')
    expect(mediaIdFromUrl('https://x.test/api/media/abc?w=640')).toBe('abc')
    expect(mediaIdFromUrl('hero-1.jpg')).toBe('hero-1')
    expect(mediaIdFromUrl('/api/media/clip-9.mp4')).toBe('clip-9')
    expect(mediaIdFromUrl('/api/media/clip-9.webm')).toBe('clip-9')
    expect(mediaIdFromUrl('../../etc/passwd')).toBeNull()
    expect(snapWidth(500)).toBe(640)
    expect(snapWidth(99999)).toBe(3840)
  })
})

describe('svg sanitizer', () => {
  it('removes scripts, handlers, and external references', () => {
    const dirty = `<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x "y">]>
<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">
  <script>alert(1)</script>
  <foreignObject><iframe src="https://evil"></iframe></foreignObject>
  <a href="javascript:alert(1)"><text>x</text></a>
  <use href="#ok"/>
  <image href="https://evil/x.png"/>
  <rect style="fill:url(https://evil/x)" ONCLICK='x()'/>
  <style>@import url(https://evil/x.css); .a{fill:red}</style>
</svg>`
    const clean = sanitizeSvg(dirty)
    expect(clean).not.toMatch(
      /script|onload|onclick|foreignObject|iframe|javascript|ENTITY|@import|evil/i,
    )
    expect(clean).toContain('href="#ok"')
    expect(clean).toContain('.a{fill:red}')
  })

  it('strips event handlers separated by non-whitespace (slash / quote)', () => {
    const payloads = [
      '<svg/onload=alert(1)>',
      '<image/onerror=alert(1) href=x>',
      '<svg xmlns="http://www.w3.org/2000/svg"/onload=alert(document.domain)><circle r="10"/></svg>',
      '<rect width="1"onmouseover=alert(1)/>',
      '<svg\tonload=alert(1)>',
    ]
    for (const dirty of payloads) {
      expect(sanitizeSvg(dirty)).not.toMatch(/on\w+\s*=/i)
    }
  })
})

describe('media library', () => {
  it('saves, lists, updates, reads, and deletes media', async () => {
    setup()
    const item = await saveMedia(PNG, {
      filename: '../My Cat!.png',
      alt: 'Cat',
    })
    expect(item.url).toBe(`/api/media/${item.id}`)
    expect(item.width).toBe(2)
    expect(item.filename).toBe('My Cat_.png')

    const list = await listMediaItems()
    expect(list.total).toBe(1)
    expect(list.items[0]?.alt).toBe('Cat')

    expect((await updateMediaItem(item.url, { alt: 'A cat' })).alt).toBe(
      'A cat',
    )
    const read = await readMedia(item.url)
    expect(read?.mime).toBe('image/png')
    expect(Array.from(read!.bytes)).toEqual(Array.from(PNG))

    expect(await deleteMediaItem(item.url)).toBe(true)
    expect(await getMediaItem(item.url)).toBeNull()
    expect(await deleteMediaItem('../../etc/passwd')).toBe(false)
  })

  it('stores and serves an uploaded video', async () => {
    setup()
    const item = await saveMedia(MP4, { filename: 'clip.mp4' })
    expect(item.ext).toBe('mp4')
    expect(item.mime).toBe('video/mp4')
    // videos carry no pixel dimensions
    expect(item.width).toBeUndefined()

    // no raster transform is attempted for video; the original bytes come back
    const read = await readMedia(item.url, { width: 640, format: 'webp' })
    expect(read?.mime).toBe('video/mp4')
    expect(read?.transformed).toBe(false)
    expect(Array.from(read!.bytes)).toEqual(Array.from(MP4))
  })

  it('enforces upload limits and type policy', async () => {
    setup({ uploads: { maxBytes: 10, allowSvg: false } })
    await expect(saveMedia(PNG)).rejects.toMatchObject({
      code: 'PAYLOAD_TOO_LARGE',
    })
    await expect(
      saveMedia(new TextEncoder().encode('<svg/>')),
    ).rejects.toMatchObject({
      code: 'UNSUPPORTED_MEDIA_TYPE',
    })
    await expect(
      saveMedia(new TextEncoder().encode('MZ...')),
    ).rejects.toMatchObject({
      code: 'UNSUPPORTED_MEDIA_TYPE',
    })
    await expect(saveMedia(new Uint8Array())).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    })
  })

  it('sanitizes SVG uploads', async () => {
    setup()
    const item = await saveMedia(
      new TextEncoder().encode(
        '<svg onload="x()"><script>x()</script><rect/></svg>',
      ),
      { hintMime: 'image/svg+xml' },
    )
    const read = await readMedia(item.id)
    const text = new TextDecoder().decode(read!.bytes)
    expect(text).toContain('<rect/>')
    expect(text).not.toMatch(/script|onload/)
  })

  it('refuses to delete media in use unless forced', async () => {
    setup()
    const item = await saveMedia(PNG)
    await commitDocument('post', 'p1', { title: 'With cover', cover: item.url })
    expect(await findMediaUsage(item.id)).toEqual([
      { collection: 'post', id: 'p1' },
    ])
    await expect(deleteMediaItem(item.url)).rejects.toMatchObject({
      code: 'CONFLICT',
    })
    expect(await deleteMediaItem(item.url, { force: true })).toBe(true)
  })

  it('indexes legacy files already in the uploads directory', async () => {
    const dataDir = setup()
    mkdirSync(join(dataDir, 'uploads'), { recursive: true })
    writeFileSync(join(dataDir, 'uploads', 'legacy-1.png'), PNG)
    writeFileSync(join(dataDir, 'uploads', 'notes.txt'), 'nope')
    const list = await listMediaItems()
    expect(list.items.map((m) => m.id)).toEqual(['legacy-1'])
    expect(list.items[0]?.width).toBe(2)

    // copied in later: resolved lazily on first read
    writeFileSync(join(dataDir, 'uploads', 'late-2.png'), PNG)
    expect((await readMedia('/api/media/late-2'))?.mime).toBe('image/png')
  })

  it('returns originals when sharp is unavailable or the type is not raster', async () => {
    setup()
    const svg = await saveMedia(new TextEncoder().encode('<svg></svg>'))
    const read = await readMedia(svg.url, { width: 640, format: 'webp' })
    expect(read?.transformed).toBe(false)
    expect(read?.mime).toBe('image/svg+xml')
  })
})
