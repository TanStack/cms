import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defineCms } from '../src/index'
import {
  imageDimensions,
  createLocalMedia,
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

runMediaConformance('local', () => createLocalMedia({ dir: makeTempDir() }), {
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
// %PDF-1.4 header + a little trailing content.
const PDF = new Uint8Array([
  0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf,
  0xd3, 0x0a,
])
// ID3-tagged MP3.
const MP3 = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00])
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
    // `.bin` is not an accepted media extension, so it is not indexed.
    writeFileSync(join(dataDir, 'uploads', 'notes.bin'), 'nope')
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

describe('non-image media', () => {
  it('sniffs video, audio, and PDF from magic bytes', () => {
    expect(sniffMedia(PDF)).toMatchObject({
      ext: 'pdf',
      mime: 'application/pdf',
      kind: 'doc',
    })
    expect(sniffMedia(MP3)).toMatchObject({ ext: 'mp3', kind: 'audio' })
    expect(sniffMedia(MP4)).toMatchObject({ ext: 'mp4', kind: 'video' })
    expect(sniffMedia(WEBM)).toMatchObject({ ext: 'webm', kind: 'video' })
    expect(sniffMedia(PNG)).toMatchObject({ ext: 'png', kind: 'image' })
  })

  it('accepts a sniffable non-image upload and skips image transforms', async () => {
    setup()
    const item = await saveMedia(PDF, { filename: 'report.pdf' })
    expect(item.kind).toBe('doc')
    expect(item.ext).toBe('pdf')
    expect(item.mime).toBe('application/pdf')
    expect(item.width).toBeUndefined()
    // No sharp transform for a PDF: original bytes, original mime.
    const read = await readMedia(item.url, { width: 640, format: 'webp' })
    expect(read?.transformed).toBe(false)
    expect(read?.mime).toBe('application/pdf')
    expect(Array.from(read!.bytes)).toEqual(Array.from(PDF))
  })

  it('accepts allow-listed documents by name when bytes are not sniffable', async () => {
    setup()
    const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]) // zip (docx)
    const item = await saveMedia(bytes, {
      filename: 'notes.docx',
      hintMime:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    })
    expect(item.ext).toBe('docx')
    expect(item.kind).toBe('doc')
  })

  it('rejects unknown types and honors the accept policy', async () => {
    setup({ uploads: { accept: 'images-only' } })
    // A real PDF, but images-only policy rejects it.
    await expect(saveMedia(PDF, { filename: 'x.pdf' })).rejects.toMatchObject({
      code: 'UNSUPPORTED_MEDIA_TYPE',
    })
    // Still accepts images.
    const png = await saveMedia(PNG)
    expect(png.kind).toBe('image')
  })

  it('accepts only the explicitly listed kinds/extensions', async () => {
    setup({ uploads: { accept: ['image', 'pdf'] } })
    expect((await saveMedia(PDF, { filename: 'x.pdf' })).kind).toBe('doc')
    await expect(saveMedia(MP3, { filename: 'x.mp3' })).rejects.toMatchObject({
      code: 'UNSUPPORTED_MEDIA_TYPE',
    })
  })
})

describe('media metadata', () => {
  it('round-trips caption, credit, description, and tags', async () => {
    setup()
    const item = await saveMedia(PNG, {
      filename: 'cat.png',
      alt: 'A cat',
      caption: 'My cat',
      credit: 'Jane Doe',
      description: 'A ginger cat on a sofa.',
      tags: ['pets', 'cat', 'cat', ' '],
    })
    expect(item.caption).toBe('My cat')
    expect(item.credit).toBe('Jane Doe')
    expect(item.description).toBe('A ginger cat on a sofa.')
    expect(item.tags).toEqual(['pets', 'cat'])

    const reloaded = await getMediaItem(item.url)
    expect(reloaded?.tags).toEqual(['pets', 'cat'])
    expect(reloaded?.credit).toBe('Jane Doe')

    const updated = await updateMediaItem(item.url, {
      caption: 'Updated caption',
      tags: ['sofa'],
      credit: '',
    })
    expect(updated.caption).toBe('Updated caption')
    expect(updated.tags).toEqual(['sofa'])
    expect(updated.credit).toBeUndefined()
    expect((await getMediaItem(item.url))?.caption).toBe('Updated caption')
  })
})

describe('media library search and filter', () => {
  it('searches by name/alt/tags and filters by kind, paginating past caps', async () => {
    setup()
    await saveMedia(PNG, { filename: 'sunset.png', alt: 'beach at dusk' })
    await saveMedia(PNG, { filename: 'mountain.png', tags: ['nature'] })
    await saveMedia(PDF, { filename: 'invoice.pdf' })
    await saveMedia(MP3, { filename: 'song.mp3' })

    const all = await listMediaItems()
    expect(all.total).toBe(4)

    const byName = await listMediaItems({ search: 'sunset' })
    expect(byName.total).toBe(1)
    expect(byName.items[0]?.filename).toBe('sunset.png')

    const byAlt = await listMediaItems({ search: 'dusk' })
    expect(byAlt.items[0]?.filename).toBe('sunset.png')

    const byTag = await listMediaItems({ search: 'nature' })
    expect(byTag.items[0]?.filename).toBe('mountain.png')

    const images = await listMediaItems({ kind: 'image' })
    expect(images.total).toBe(2)
    const docs = await listMediaItems({ kind: 'doc' })
    expect(docs.items.map((i) => i.filename)).toEqual(['invoice.pdf'])
    const audio = await listMediaItems({ kind: 'audio' })
    expect(audio.items.map((i) => i.filename)).toEqual(['song.mp3'])

    // Pagination: total stays 4, pages stitch back together.
    const page1 = await listMediaItems({ limit: 2, offset: 0 })
    const page2 = await listMediaItems({ limit: 2, offset: 2 })
    expect(page1.total).toBe(4)
    expect(page1.items.length).toBe(2)
    expect(page2.items.length).toBe(2)
    const ids = new Set([...page1.items, ...page2.items].map((i) => i.id))
    expect(ids.size).toBe(4)
  })

  it('treats rows without a kind column as images', async () => {
    const dataDir = setup()
    // A legacy file indexed from disk gets kind inferred from its bytes.
    mkdirSync(join(dataDir, 'uploads'), { recursive: true })
    writeFileSync(join(dataDir, 'uploads', 'legacy-1.png'), PNG)
    const images = await listMediaItems({ kind: 'image' })
    expect(images.items.map((i) => i.id)).toContain('legacy-1')
  })
})
