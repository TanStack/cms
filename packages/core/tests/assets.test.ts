import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import {
  assetCollectionName,
  assetField,
  defineCollection,
  defineCms,
  getCmsConfig,
  isAssetField,
  isRelationField,
  normalizeSession,
  relationTarget,
  schemaFor,
} from '../src/index'
import type { CmsSessionInput, InferDoc } from '../src/index'
import {
  closeStore,
  commitDocument,
  getMediaItem,
  getStorage,
  readMedia,
  resolveMediaAdapter,
  saveMedia,
  updateMediaItem,
  deleteMediaItem,
  reject,
  listPending,
  focalCropWindow,
  sweepAssetOrphans,
  deleteDocument,
  systemContext,
  readDocumentWithPendingAs,
  findReferencesAs,
  getAs,
} from '../src/server'
import { createLocalMedia } from '../src/media'
import type { MediaAdapter } from '../src/media'

// A 2x3 PNG (signature + IHDR) — enough for sniffing + dimensions.
const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x03, 0x08, 0x06,
  0x00, 0x00, 0x00,
])
const dirs: Array<string> = []
function tmp() {
  const d = mkdtempSync(join(tmpdir(), 'tanstack-cms-assets-'))
  dirs.push(d)
  return d
}
afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const session = (input: CmsSessionInput) => normalizeSession(input)
const editor = session({
  isAuthenticated: true,
  isAdmin: false,
  role: 'editor',
  user: { id: 'edie', name: 'Edie' },
})
const author = session({
  isAuthenticated: true,
  isAdmin: false,
  role: 'author',
  user: { id: 'ada', name: 'Ada' },
})
const other = session({
  isAuthenticated: true,
  isAdmin: false,
  role: 'author',
  user: { id: 'linus', name: 'Linus' },
})
const anon = session({ isAuthenticated: false, isAdmin: false, user: null })

const post = defineCollection({
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    // `image` stores the /api/media/<id> string (the URL-valued specialization
    // of an image asset — resolves to an asset document).
    { name: 'cover', label: 'Cover', type: 'image' },
    // Inline literals (not the `assetField` helper) so `InferDoc` preserves
    // the single-vs-`many` distinction for the type-inference test below.
    { name: 'hero', label: 'Hero', type: 'asset', kinds: ['image'] },
    { name: 'attachments', label: 'Attachments', type: 'asset', many: true },
  ],
})

function setup(extra: Record<string, unknown> = {}) {
  defineCms({ dataDir: tmp(), collections: [post], blockTypes: [], ...extra })
}

describe('asset collection (built-in)', () => {
  it('is auto-registered, hidden, and lives in the documents table', () => {
    setup()
    const name = assetCollectionName()
    expect(name).toBe('asset')
    const asset = getCmsConfig().collections[name]
    expect(asset?.system).toBe(true)
    expect(asset?.titleField).toBe('filename')
    expect(asset?.fields.map((f) => f.name)).toContain('blobKey')
  })

  it('honours a custom collection name from defineCms({ assets })', () => {
    setup({ assets: { collection: 'media_asset', label: 'Media' } })
    expect(assetCollectionName()).toBe('media_asset')
    expect(getCmsConfig().collections.media_asset?.label).toBe('Media')
  })

  it('supports CRUD through the governed document engine', async () => {
    setup()
    const name = assetCollectionName()
    await commitDocument(
      name,
      'a1',
      {
        kind: 'image',
        blobKey: 'a1.png',
        filename: 'a1.png',
        mime: 'image/png',
        sizeBytes: 10,
        alt: 'Hello',
        published: true,
      },
      { actor: 'edie' },
    )
    const doc =
      (
        await getAs(systemContext('test'), {
          collection: name,
          id: 'a1',
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    expect(doc?.filename).toBe('a1.png')
    expect(doc?._revision).toBe(1)
  })
})

describe('asset field type', () => {
  it('builds a kind-narrowable relation to the asset collection', () => {
    const f = assetField({ name: 'hero', label: 'Hero', kinds: ['image'] })
    expect(f.type).toBe('asset')
    expect(f.kinds).toEqual(['image'])
    expect(isRelationField(f)).toBe(true)
    expect(isAssetField(f)).toBe(true)
  })

  it('resolves the asset collection as its relation target', () => {
    setup()
    const hero = post.fields.find((f) => f.name === 'hero')!
    const many = post.fields.find((f) => f.name === 'attachments')!
    expect(relationTarget(hero)).toBe('asset')
    expect(relationTarget(many)).toBe('asset')
  })

  it('validates single vs many ids', () => {
    setup()
    const schema = schemaFor(post)
    const ok = schema.safeParse({
      title: 'T',
      cover: '',
      hero: 'a1',
      attachments: ['a1', 'a2'],
    })
    expect(ok.success).toBe(true)
    const badMany = schema.safeParse({
      title: 'T',
      hero: 'a1',
      attachments: 'not-an-array',
    })
    expect(badMany.success).toBe(false)
  })

  it('infers string / string[] value types', () => {
    type Doc = InferDoc<typeof post>
    expectTypeOf<Doc['hero']>().toEqualTypeOf<string>()
    expectTypeOf<Doc['attachments']>().toEqualTypeOf<Array<string>>()
    // `image` infers a string (the /api/media URL).
    expectTypeOf<Doc['cover']>().toEqualTypeOf<string>()
  })
})

describe('/api/media/<id> resolution', () => {
  it('serves an uploaded asset and preserves the transform pipeline', async () => {
    setup()
    const item = await saveMedia(PNG, {
      filename: 'cat.png',
      alt: 'A cat',
      session: editor,
    })
    expect(item.url).toBe(`/api/media/${item.id}`)
    // The asset exists as a published document.
    const doc =
      (
        await getAs(systemContext('test'), {
          collection: assetCollectionName(),
          id: item.id,
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    expect(doc?.blobKey).toBe(`${item.id}.png`)

    const read = await readMedia(item.url)
    expect(read?.record.id).toBe(item.id)
    expect(read?.mime).toBe('image/png')
  })

  it('shows a non-publisher their own pending upload but hides it from others', async () => {
    setup()
    // An author (no publish rights) uploads: the asset doc is staged.
    const item = await saveMedia(PNG, {
      filename: 'draft.png',
      session: author,
    })
    // Not committed yet.
    expect(
      (
        await getAs(systemContext('test'), {
          collection: assetCollectionName(),
          id: item.id,
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
    expect((await listPending()).some((p) => p.docId === item.id)).toBe(true)

    // The uploader resolves their own pending asset via the overlay.
    const mine = await getMediaItem(item.url, author)
    expect(mine?.id).toBe(item.id)
    // Another author does NOT see the unapproved asset.
    const theirs = await getMediaItem(item.url, other)
    expect(theirs).toBeNull()
    // Neither does an anonymous visitor.
    const nobody = await getMediaItem(item.url, anon)
    expect(nobody).toBeNull()
  })

  it('redirects to the adapter publicUrl (CDN) when available', async () => {
    const cdn: MediaAdapter = {
      ...createLocalMedia({ dir: tmp() }),
      name: 'cdn',
      publicUrl: (key) => `https://cdn.test/${key}`,
    }
    setup({ media: cdn })
    const item = await saveMedia(PNG, { filename: 'cdn.png', session: editor })
    const read = await readMedia(item.url)
    expect(read?.redirect).toBe(`https://cdn.test/${item.id}.png`)
  })
})

describe('governed upload (review for non-publishers)', () => {
  it('stages an author upload and commits an editor upload', async () => {
    setup()
    const authored = await saveMedia(PNG, {
      filename: 'by-author.png',
      session: author,
    })
    expect(
      (
        await getAs(systemContext('test'), {
          collection: assetCollectionName(),
          id: authored.id,
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()

    const published = await saveMedia(PNG, {
      filename: 'by-editor.png',
      session: editor,
    })
    const doc =
      (
        await getAs(systemContext('test'), {
          collection: assetCollectionName(),
          id: published.id,
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    expect(doc?.published).toBe(true)
  })

  it('deletes the orphaned blob when a staged asset-create is rejected', async () => {
    setup()
    const item = await saveMedia(PNG, {
      filename: 'rejected.png',
      session: author,
    })
    const adapter = resolveMediaAdapter()
    expect(await adapter.get(`${item.id}.png`)).not.toBeNull()
    const pending = (await listPending()).find((p) => p.docId === item.id)!
    await reject(pending.id, { rejecter: 'edie' })
    // The staged document is gone and its blob was cleaned up.
    const overlay = await readDocumentWithPendingAs(
      systemContext('test'),
      assetCollectionName(),
      item.id,
    )
    expect(overlay.doc).toBeNull()
    expect(await adapter.get(`${item.id}.png`)).toBeNull()
  })
})

describe('where-used via findReferences', () => {
  it('finds documents that reference an asset through an asset field', async () => {
    setup()
    const item = await saveMedia(PNG, { filename: 'used.png', session: editor })
    await commitDocument(
      'post',
      'p1',
      { title: 'Uses it', hero: item.id, attachments: [] },
      { actor: 'edie' },
    )
    const refs = await findReferencesAs(
      systemContext('test'),
      assetCollectionName(),
      item.id,
    )
    expect(refs.map((r) => `${r.collection}/${r.id}`)).toContain('post/p1')
  })
})

describe('image field back-compat', () => {
  it('keeps serving a legacy /api/media URL stored in an image field', async () => {
    setup()
    const item = await saveMedia(PNG, {
      filename: 'legacy.png',
      session: editor,
    })
    // Stored as a bare URL string in the `image` field — still resolves.
    await commitDocument(
      'post',
      'p1',
      { title: 'Legacy', cover: item.url, attachments: [] },
      { actor: 'edie' },
    )
    const doc =
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'p1',
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    expect(doc?.cover).toBe(item.url)
    const read = await readMedia(String(doc?.cover))
    expect(read?.record.id).toBe(item.id)
  })
})

describe('metadata edits through the asset document', () => {
  it('updates and clears asset metadata', async () => {
    setup()
    const item = await saveMedia(PNG, {
      filename: 'edit.png',
      caption: 'Original',
      credit: 'Jane',
      tags: ['a', 'b'],
      session: editor,
    })
    const updated = await updateMediaItem(
      item.url,
      { caption: 'Changed', credit: '', tags: [] },
      editor,
    )
    expect(updated.caption).toBe('Changed')
    expect(updated.credit).toBeUndefined()
    expect(updated.tags).toBeUndefined()
  })

  it('refuses to delete an asset still referenced by a document', async () => {
    setup()
    const item = await saveMedia(PNG, {
      filename: 'inuse.png',
      session: editor,
    })
    await commitDocument(
      'post',
      'p1',
      { title: 'Uses it', hero: item.id, attachments: [] },
      { actor: 'edie' },
    )
    await expect(
      deleteMediaItem(item.url, { session: editor }),
    ).rejects.toMatchObject({ code: 'CONFLICT' })
  })
})

describe('no dual-read: loose-blob adoption + data migration', () => {
  it('adopts a loose blob (no document, no media row) as an asset document', async () => {
    setup()
    // A blob exists on disk with neither an asset document nor a media row —
    // e.g. a file copied in out-of-band. With the `media` dual-read removed,
    // the serving path adopts it as a published asset document and serves it.
    await resolveMediaAdapter().put('loose1.png', PNG, {
      contentType: 'image/png',
    })
    const item = await getMediaItem('/api/media/loose1')
    expect(item?.id).toBe('loose1')
    expect(item?.filename).toBe('loose1.png')
    // Adoption created a governed asset document (the only read path now).
    const doc =
      (
        await getAs(systemContext('test'), {
          collection: assetCollectionName(),
          id: 'loose1',
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    expect(doc?.blobKey).toBe('loose1.png')
    expect(doc?.published).toBe(true)
  })

  it('does NOT read from the legacy media table (no dual-read)', async () => {
    setup()
    const storage = await getStorage()
    // A media row whose blob is absent from the adapter: with dual-read removed
    // and nothing to adopt, it must not resolve.
    await storage.putMedia({
      id: 'ghost1',
      key: 'ghost1.png',
      filename: 'ghost1.png',
      ext: 'png',
      mime: 'image/png',
      sizeBytes: PNG.byteLength,
      kind: 'image',
      createdAt: new Date().toISOString(),
    })
    expect(await getMediaItem('/api/media/ghost1')).toBeNull()
  })

  it('migrates a media row into an asset document (SQLite v15)', async () => {
    const dir = tmp()
    const dbPath = join(dir, 'cms.db')
    const db = new DatabaseSync(dbPath)
    try {
      // Minimal schema: documents + media + revisions + meta, then the row.
      db.exec(`
        CREATE TABLE documents (
          collection TEXT NOT NULL, id TEXT NOT NULL, doc TEXT NOT NULL,
          updated_at TEXT NOT NULL, published INTEGER NOT NULL DEFAULT 0,
          locale TEXT NOT NULL DEFAULT 'en', slug TEXT, title TEXT,
          publish_at TEXT, unpublish_at TEXT, deleted_at TEXT,
          PRIMARY KEY (collection, id));
        CREATE TABLE media (
          id TEXT PRIMARY KEY, key TEXT NOT NULL, filename TEXT NOT NULL,
          ext TEXT NOT NULL, mime TEXT NOT NULL, size_bytes INTEGER NOT NULL,
          width INTEGER, height INTEGER, alt TEXT, caption TEXT, credit TEXT,
          description TEXT, tags TEXT, kind TEXT, created_at TEXT NOT NULL);
        CREATE TABLE revisions (
          id TEXT PRIMARY KEY, collection TEXT NOT NULL, doc_id TEXT NOT NULL,
          revision INTEGER NOT NULL, doc TEXT NOT NULL, actor TEXT NOT NULL,
          summary TEXT, created_at TEXT NOT NULL);
        CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        INSERT INTO meta (key, value) VALUES ('schema_version', '14');
        INSERT INTO media (id, key, filename, ext, mime, size_bytes, width, height, alt, tags, kind, created_at)
          VALUES ('m1', 'm1.png', 'photo.png', 'png', 'image/png', 42, 2, 3, 'A photo', '["x","y"]', 'image', '2024-01-01T00:00:00.000Z');
      `)
      db.close()
    } finally {
      // (closed above)
    }
    // Run migrations through the SQLite storage adapter.
    const { createSqliteStorage } = await import('../src/storage')
    const storage = createSqliteStorage({ path: dbPath })
    await storage.init()
    const row = await storage.getDocument('asset', 'm1')
    expect(row).not.toBeNull()
    expect(row?.doc.blobKey).toBe('m1.png')
    expect(row?.doc.kind).toBe('image')
    expect(row?.doc.alt).toBe('A photo')
    expect(row?.doc.tags).toEqual(['x', 'y'])
    expect(row?.published).toBe(true)
    expect(row?.title).toBe('photo.png')
    const revs = await storage.listRevisions('asset', 'm1')
    expect(revs).toHaveLength(1)
    await storage.close()
  })
})

describe('focal-point crop math (focalCropWindow)', () => {
  it('returns null when aspect ratios already match (no crop needed)', () => {
    // 100x100 source into a 50x50 box: same ratio, so a plain resize suffices.
    expect(focalCropWindow(100, 100, 50, 50)).toBeNull()
    expect(focalCropWindow(200, 100, 40, 20)).toBeNull()
  })

  it('crops a wide source to a square, centered by default', () => {
    // 200x100 -> square box: crop width to 100, horizontally centered at x=50.
    const w = focalCropWindow(200, 100, 100, 100)!
    expect(w).toEqual({ left: 50, top: 0, width: 100, height: 100 })
  })

  it('shifts the crop toward an off-center focal point', () => {
    const centered = focalCropWindow(200, 100, 100, 100, { x: 0.5, y: 0.5 })!
    const left = focalCropWindow(200, 100, 100, 100, { x: 0.1, y: 0.5 })!
    const right = focalCropWindow(200, 100, 100, 100, { x: 0.9, y: 0.5 })!
    // The off-center focal points move the crop window away from center.
    expect(left.left).toBeLessThan(centered.left)
    expect(right.left).toBeGreaterThan(centered.left)
    // ...and stay within the image bounds (clamped).
    expect(left.left).toBeGreaterThanOrEqual(0)
    expect(right.left + right.width).toBeLessThanOrEqual(200)
  })

  it('crops a tall source to a square around the vertical focal point', () => {
    // 100x200 -> square: crop height to 100. A high focal point (y=0.1) keeps
    // the top; the centered crop would start lower.
    const centered = focalCropWindow(100, 200, 100, 100, { x: 0.5, y: 0.5 })!
    const high = focalCropWindow(100, 200, 100, 100, { x: 0.5, y: 0.1 })!
    expect(centered.top).toBe(50)
    expect(high.top).toBeLessThan(centered.top)
    expect(high.top).toBeGreaterThanOrEqual(0)
  })

  it('honors an asset focalPoint end-to-end through readMedia', async () => {
    setup()
    const item = await saveMedia(PNG, {
      filename: 'focal.png',
      session: editor,
    })
    // Give the asset dimensions + an off-center focal point.
    await commitDocument(
      assetCollectionName(),
      item.id,
      {
        kind: 'image',
        blobKey: `${item.id}.png`,
        filename: 'focal.png',
        mime: 'image/png',
        sizeBytes: PNG.byteLength,
        width: 200,
        height: 100,
        focalPoint: { x: 0.9, y: 0.5 },
        published: true,
      },
      { actor: 'edie' },
    )
    // An aspect-changing transform should resolve (sharp may be absent in CI,
    // in which case the original is returned — either way it must not throw and
    // the focal point is read into the transform path).
    const read = await readMedia(
      item.url,
      { width: 64, height: 64 },
      { session: editor },
    )
    expect(read?.record.id).toBe(item.id)
    expect(read?.record.focalPoint).toEqual({ x: 0.9, y: 0.5 })
  })
})

describe('orphan sweep (sweepAssetOrphans)', () => {
  const HOUR = 60 * 60 * 1000
  // `now` must be after a freshly written blob's mtime, so a zero grace window
  // makes a just-written orphan immediately eligible. Push it a minute ahead.
  const now = () => new Date(Date.now() + 60_000)

  it('deletes a genuinely orphaned blob and nothing else', async () => {
    setup()
    const adapter = resolveMediaAdapter()
    // An orphan: a blob with no asset document.
    await adapter.put('orphan.png', PNG, { contentType: 'image/png' })
    // An in-use blob: a committed asset document references it.
    const used = await saveMedia(PNG, { filename: 'kept.png', session: editor })
    const result = await sweepAssetOrphans({ now: now(), graceMs: 0 })
    expect(result.deleted).toContain('orphan.png')
    expect(result.deleted).not.toContain(`${used.id}.png`)
    // The orphan's bytes are gone; the in-use blob survives.
    expect(await adapter.get('orphan.png')).toBeNull()
    expect(await adapter.get(`${used.id}.png`)).not.toBeNull()
  })

  it('protects blobs younger than the grace period', async () => {
    setup()
    const adapter = resolveMediaAdapter()
    await adapter.put('fresh.png', PNG, { contentType: 'image/png' })
    // A huge grace window: even an orphan is too young to sweep.
    const result = await sweepAssetOrphans({ now: now(), graceMs: 1000 * HOUR })
    expect(result.deleted).not.toContain('fresh.png')
    expect(result.withinGrace).toBeGreaterThanOrEqual(1)
    expect(await adapter.get('fresh.png')).not.toBeNull()
  })

  it("keeps a trashed asset's blob (restore must work)", async () => {
    setup()
    const adapter = resolveMediaAdapter()
    const item = await saveMedia(PNG, {
      filename: 'trashed.png',
      session: editor,
    })
    // Soft-delete (trash, not purge): the document is in trash; bytes remain.
    await deleteDocument(assetCollectionName(), item.id, { actor: 'edie' })
    const result = await sweepAssetOrphans({ now: now(), graceMs: 0 })
    expect(result.deleted).not.toContain(`${item.id}.png`)
    expect(await adapter.get(`${item.id}.png`)).not.toBeNull()
  })

  it("keeps a pending (staged) upload's blob", async () => {
    setup()
    const adapter = resolveMediaAdapter()
    // An author upload stages (no committed document) but writes the blob.
    const item = await saveMedia(PNG, {
      filename: 'staged.png',
      session: author,
    })
    expect(
      (
        await getAs(systemContext('test'), {
          collection: assetCollectionName(),
          id: item.id,
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
    const result = await sweepAssetOrphans({ now: now(), graceMs: 0 })
    expect(result.deleted).not.toContain(`${item.id}.png`)
    expect(await adapter.get(`${item.id}.png`)).not.toBeNull()
  })

  it('removes a blob left behind after a document purge (crash recovery)', async () => {
    setup()
    const adapter = resolveMediaAdapter()
    const item = await saveMedia(PNG, {
      filename: 'lingering.png',
      session: editor,
    })
    // Simulate a crash between doc-purge and blob-delete: purge the document
    // but re-write the blob so it lingers with no backing document.
    await deleteDocument(assetCollectionName(), item.id, {
      actor: 'edie',
      purge: true,
    })
    await adapter.put(`${item.id}.png`, PNG, { contentType: 'image/png' })
    const result = await sweepAssetOrphans({ now: now(), graceMs: 0 })
    expect(result.deleted).toContain(`${item.id}.png`)
    expect(await adapter.get(`${item.id}.png`)).toBeNull()
  })

  it('is idempotent (a second run deletes nothing)', async () => {
    setup()
    const adapter = resolveMediaAdapter()
    await adapter.put('orphan2.png', PNG, { contentType: 'image/png' })
    const first = await sweepAssetOrphans({ now: now(), graceMs: 0 })
    expect(first.deleted).toContain('orphan2.png')
    const second = await sweepAssetOrphans({ now: now(), graceMs: 0 })
    expect(second.deleted).toHaveLength(0)
  })
})
