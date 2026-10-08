import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { defineCms } from '../src/index'
import {
  approve,
  closeStore,
  commitDocument,
  deleteDocument,
  listDocuments,
  listPublicDocuments,
  listTranslations,
  queryDocuments,
  readDocumentBySlug,
  stageWrite,
} from '../src/server'

/**
 * Regression tests for the indexed read path (denormalized columns + FTS5).
 *
 * The read path used to SELECT the entire `documents` table and filter in
 * JS — and worse, `queryDocuments` called `readDocument` per row, each of
 * which ran a full-table scheduled-publishing scan via `openDb()`
 * (O(n²)). These tests pin the indexed behavior and its edge-case parity
 * with the old JS filters.
 */
describe('indexed read path', () => {
  const tempDirs: Array<string> = []

  function makeTempDir() {
    const dir = mkdtempSync(join(tmpdir(), 'tanstack-cms-index-test-'))
    tempDirs.push(dir)
    return dir
  }

  afterEach(() => {
    closeStore()
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  function setup(dir: string, extra?: Record<string, any>) {
    defineCms({
      dataDir: dir,
      collections: {
        post: {
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            { name: 'slug', label: 'Slug', type: 'text' },
            {
              name: 'tags',
              label: 'Tags',
              type: 'multiselect',
              options: ['news', 'release'],
            },
            { name: 'published', label: 'Published', type: 'boolean' },
            { name: 'locale', label: 'Locale', type: 'text' },
          ],
          ...extra,
        } as any,
      },
    } as any)
  }

  function seed(dir: string) {
    setup(dir)
    commitDocument('post', 'a', {
      title: 'Hello world',
      slug: '/hello',
      tags: ['news'],
      published: true,
      locale: 'en',
    })
    commitDocument('post', 'b', {
      title: 'Second post',
      slug: 'second',
      tags: ['release'],
      published: false,
      locale: 'en',
    })
    commitDocument('post', 'c', {
      title: 'Hallo Welt',
      slug: '/hallo',
      tags: ['news', 'release'],
      published: true,
      locale: 'de',
    })
  }

  it('filters publishedOnly and locale in SQL', () => {
    const dir = makeTempDir()
    seed(dir)
    expect(
      queryDocuments({ collection: 'post', publishedOnly: true }).total,
    ).toBe(2)
    expect(
      queryDocuments({
        collection: 'post',
        publishedOnly: true,
        locale: 'en',
      }).items.map((i) => i.id),
    ).toEqual(['a'])
    expect(
      queryDocuments({ collection: 'post', locale: 'de' }).items.map(
        (i) => i.id,
      ),
    ).toEqual(['c'])
  })

  it('pushes where-clauses into SQL (scalar + array-contains)', () => {
    const dir = makeTempDir()
    seed(dir)
    expect(
      queryDocuments({
        collection: 'post',
        where: { title: 'Hello world' },
      }).items.map((i) => i.id),
    ).toEqual(['a'])
    // multiselect array-contains, mirroring the old JS includes() check
    expect(
      queryDocuments({ collection: 'post', where: { tags: 'news' } }).total,
    ).toBe(2)
    expect(
      queryDocuments({ collection: 'post', where: { tags: 'release' } }).total,
    ).toBe(2)
    expect(
      queryDocuments({ collection: 'post', where: { tags: 'nope' } }).total,
    ).toBe(0)
    expect(
      queryDocuments({ collection: 'post', where: { published: true } }).total,
    ).toBe(2)
    expect(
      queryDocuments({
        collection: 'post',
        where: { slug: '/hello' },
      }).items.map((i) => i.id),
    ).toEqual(['a'])
  })

  it('searches full text with substring semantics via FTS5', () => {
    const dir = makeTempDir()
    seed(dir)
    // token match
    expect(queryDocuments({ collection: 'post', query: 'Hello' }).total).toBe(1)
    // substring match, like the old haystack.includes(q)
    expect(queryDocuments({ collection: 'post', query: 'ello' }).total).toBe(1)
    expect(
      queryDocuments({ collection: 'post', query: 'zzz-no-match' }).total,
    ).toBe(0)
    // FTS5 special characters are phrase-quoted: no syntax error, and they
    // match literally — just like the old haystack.includes(q) semantics.
    // No seeded doc contains literal parens, so this matches nothing…
    expect(
      queryDocuments({ collection: 'post', query: 'hello (world)' }).total,
    ).toBe(0)
    // …but a doc containing them matches.
    commitDocument('post', 'paren', {
      title: 'Say hello (world)',
      slug: '/paren',
      tags: ['news'],
      published: true,
      locale: 'en',
    })
    expect(
      queryDocuments({ collection: 'post', query: 'hello (world)' }).total,
    ).toBe(1)
  })

  it('keeps the FTS index in sync on update and delete', () => {
    const dir = makeTempDir()
    seed(dir)
    commitDocument('post', 'a', {
      title: 'Completely different',
      slug: '/different',
      tags: ['news'],
      published: true,
      locale: 'en',
    })
    expect(queryDocuments({ collection: 'post', query: 'Hello' }).total).toBe(0)
    expect(
      queryDocuments({ collection: 'post', query: 'Completely' }).total,
    ).toBe(1)
    deleteDocument('post', 'a')
    expect(
      queryDocuments({ collection: 'post', query: 'Completely' }).total,
    ).toBe(0)
  })

  it('sorts and paginates like before', () => {
    const dir = makeTempDir()
    seed(dir)
    const asc = queryDocuments({
      collection: 'post',
      sort: { field: 'title', dir: 'asc' },
    })
    expect(asc.items.map((i) => i.title)).toEqual([
      'Hallo Welt',
      'Hello world',
      'Second post',
    ])
    const page = queryDocuments({
      collection: 'post',
      sort: { field: 'title', dir: 'asc' },
      limit: 1,
      offset: 1,
    })
    expect(page.total).toBe(3)
    expect(page.items.map((i) => i.id)).toEqual(['a'])
  })

  it('resolves slugs with and without leading slashes', () => {
    const dir = makeTempDir()
    seed(dir)
    expect(readDocumentBySlug('post', 'a')?.id).toBe('a')
    expect(readDocumentBySlug('post', '/hello')?.id).toBe('a')
    expect(readDocumentBySlug('post', 'hello')?.id).toBe('a')
    expect(readDocumentBySlug('post', 'second')?.id).toBe('b')
    expect(readDocumentBySlug('post', '/second')?.id).toBe('b')
    expect(readDocumentBySlug('post', 'missing')).toBeNull()
    expect(readDocumentBySlug('post', 'b', { publishedOnly: true })).toBeNull()
    expect(readDocumentBySlug('post', 'a', { publishedOnly: true })?.id).toBe(
      'a',
    )
  })

  it('lists documents and public documents from the index', () => {
    const dir = makeTempDir()
    seed(dir)
    const all = listDocuments('post')
    expect(all).toHaveLength(3)
    const a = all.find((d) => d.id === 'a')!
    expect(a.title).toBe('Hello world')
    expect(a.published).toBe(true)
    expect(a.locale).toBe('en')
    const de = listDocuments('post', { locale: 'de' })
    expect(de.map((d) => d.id)).toEqual(['c'])
    const pub = listPublicDocuments('post')
    expect(Object.keys(pub.post).sort()).toEqual(['a', 'c'])
  })

  it('surfaces staged creates in listDocuments', () => {
    const dir = makeTempDir()
    seed(dir)
    stageWrite({
      collection: 'post',
      docId: 'draft-1',
      type: 'create',
      doc: { title: 'Staged draft', published: false },
      actor: 'agent',
    })
    const all = listDocuments('post')
    const staged = all.find((d) => d.id === 'draft-1')
    expect(staged?.pending).toBe(true)
    expect(staged?.title).toBe('Staged draft')
  })

  it('migrates pre-index databases in place', () => {
    const dir = makeTempDir()
    setup(dir)
    // Simulate a database written before the denormalized columns existed.
    closeStore()
    const legacy = new DatabaseSync(join(dir, 'cms.db'))
    legacy.exec(`DROP TABLE IF EXISTS documents`)
    legacy.exec(`CREATE TABLE documents (
      collection TEXT NOT NULL, id TEXT NOT NULL, doc TEXT NOT NULL,
      updated_at TEXT NOT NULL, PRIMARY KEY (collection, id)
    )`)
    legacy.exec(`CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY, value TEXT NOT NULL
    )`)
    const doc = JSON.stringify({
      title: 'Legacy post',
      slug: '/legacy',
      published: true,
      locale: 'en',
      _revision: 1,
      _updatedAt: new Date().toISOString(),
    })
    legacy
      .prepare(
        `INSERT INTO documents (collection, id, doc, updated_at) VALUES (?, ?, ?, ?)`,
      )
      .run('post', 'legacy-1', doc, new Date().toISOString())
    legacy.exec(
      `INSERT OR REPLACE INTO meta (key, value) VALUES ('seeded', '1')`,
    )
    legacy.close()

    // Opening the store migrates: columns added, backfilled, FTS rebuilt.
    expect(
      queryDocuments({ collection: 'post', publishedOnly: true }).total,
    ).toBe(1)
    expect(readDocumentBySlug('post', '/legacy')?.id).toBe('legacy-1')
    expect(queryDocuments({ collection: 'post', query: 'Legacy' }).total).toBe(
      1,
    )
    expect(
      queryDocuments({ collection: 'post', where: { title: 'Legacy post' } })
        .total,
    ).toBe(1)
  })

  it('applies afterRead hooks on indexed batch reads', () => {
    const dir = makeTempDir()
    setup(dir, {
      hooks: {
        afterRead: ({ doc }: any) => ({ ...doc, title: `${doc.title}!` }),
      },
    })
    commitDocument('post', 'a', { title: 'Hello', published: true })
    const { items } = queryDocuments({ collection: 'post' })
    expect(items[0]?.doc.title).toBe('Hello!')
    expect(items[0]?.title).toBe('Hello')
    expect(listPublicDocuments('post').post['a']?.title).toBe('Hello!')
  })

  it('keeps translations working off the index', () => {
    const dir = makeTempDir()
    setup(dir)
    commitDocument('post', 'orig', {
      title: 'Original',
      published: true,
      locale: 'en',
    })
    commitDocument('post', 'trans', {
      title: 'Übersetzung',
      published: true,
      locale: 'de',
      translationOf: 'orig',
    })
    const summaries = listTranslations('post', 'trans')
    expect(summaries.map((s) => s.id).sort()).toEqual(['orig', 'trans'])
    expect(summaries.find((s) => s.isCanonical)?.id).toBe('orig')
  })

  it('approves staged writes through the indexed paths', () => {
    const dir = makeTempDir()
    seed(dir)
    const pending = stageWrite({
      collection: 'post',
      docId: 'b',
      type: 'update',
      doc: { title: 'Second post', published: true },
      actor: 'agent',
    })
    approve(pending.id)
    expect(
      queryDocuments({ collection: 'post', publishedOnly: true }).total,
    ).toBe(3)
  })
})
