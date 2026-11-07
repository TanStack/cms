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
  listPublicDocuments,
  stageWrite,
  publicContext,
  systemContext,
  listDocumentsAs,
  listTranslationsAs,
  listAs,
  searchAs,
  getAs,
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

  afterEach(async () => {
    await closeStore()
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  function setup(dir: string, extra?: Record<string, any>) {
    defineCms({
      dataDir: dir,
      collections: [
        {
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
      ],
    } as any)
  }

  async function seed(dir: string) {
    setup(dir)
    await commitDocument('post', 'a', {
      title: 'Hello world',
      slug: '/hello',
      tags: ['news'],
      published: true,
      locale: 'en',
    })
    await commitDocument('post', 'b', {
      title: 'Second post',
      slug: 'second',
      tags: ['release'],
      published: false,
      locale: 'en',
    })
    await commitDocument('post', 'c', {
      title: 'Hallo Welt',
      slug: '/hallo',
      tags: ['news', 'release'],
      published: true,
      locale: 'de',
    })
  }

  it('filters publishedOnly and locale in SQL', async () => {
    const dir = makeTempDir()
    await seed(dir)
    expect(
      (await listAs(publicContext(), { collection: 'post', populate: false }))
        .total,
    ).toBe(2)
    expect(
      (
        await listAs(publicContext(), {
          collection: 'post',
          locale: 'en',
          populate: false,
        })
      ).items.map((i) => i.id),
    ).toEqual(['a'])
    expect(
      (
        await listAs(systemContext('test'), {
          collection: 'post',
          locale: 'de',
          populate: false,
        })
      ).items.map((i) => i.id),
    ).toEqual(['c'])
  })

  it('pushes where-clauses into SQL (scalar + array-contains)', async () => {
    const dir = makeTempDir()
    await seed(dir)
    expect(
      (
        await listAs(systemContext('test'), {
          collection: 'post',
          where: { title: 'Hello world' },
          populate: false,
        })
      ).items.map((i) => i.id),
    ).toEqual(['a'])
    // multiselect array-contains, mirroring the old JS includes() check
    expect(
      (
        await listAs(systemContext('test'), {
          collection: 'post',
          where: { tags: 'news' },
          populate: false,
        })
      ).total,
    ).toBe(2)
    expect(
      (
        await listAs(systemContext('test'), {
          collection: 'post',
          where: { tags: 'release' },
          populate: false,
        })
      ).total,
    ).toBe(2)
    expect(
      (
        await listAs(systemContext('test'), {
          collection: 'post',
          where: { tags: 'nope' },
          populate: false,
        })
      ).total,
    ).toBe(0)
    expect(
      (
        await listAs(systemContext('test'), {
          collection: 'post',
          where: { published: true },
          populate: false,
        })
      ).total,
    ).toBe(2)
    expect(
      (
        await listAs(systemContext('test'), {
          collection: 'post',
          where: { slug: '/hello' },
          populate: false,
        })
      ).items.map((i) => i.id),
    ).toEqual(['a'])
  })

  it('searches full text with substring semantics via FTS5', async () => {
    const dir = makeTempDir()
    await seed(dir)
    // token match
    expect(
      (
        await searchAs(systemContext('test'), {
          collection: 'post',
          query: 'Hello',
        })
      ).total,
    ).toBe(1)
    // substring match, like the old haystack.includes(q)
    expect(
      (
        await searchAs(systemContext('test'), {
          collection: 'post',
          query: 'ello',
        })
      ).total,
    ).toBe(1)
    expect(
      (
        await searchAs(systemContext('test'), {
          collection: 'post',
          query: 'zzz-no-match',
        })
      ).total,
    ).toBe(0)
    // FTS5 special characters are phrase-quoted: no syntax error, and they
    // match literally — just like the old haystack.includes(q) semantics.
    // No seeded doc contains literal parens, so this matches nothing…
    expect(
      (
        await searchAs(systemContext('test'), {
          collection: 'post',
          query: 'hello (world)',
        })
      ).total,
    ).toBe(0)
    // …but a doc containing them matches.
    await commitDocument('post', 'paren', {
      title: 'Say hello (world)',
      slug: '/paren',
      tags: ['news'],
      published: true,
      locale: 'en',
    })
    expect(
      (
        await searchAs(systemContext('test'), {
          collection: 'post',
          query: 'hello (world)',
        })
      ).total,
    ).toBe(1)
  })

  it('keeps the FTS index in sync on update and delete', async () => {
    const dir = makeTempDir()
    await seed(dir)
    await commitDocument('post', 'a', {
      title: 'Completely different',
      slug: '/different',
      tags: ['news'],
      published: true,
      locale: 'en',
    })
    expect(
      (
        await searchAs(systemContext('test'), {
          collection: 'post',
          query: 'Hello',
        })
      ).total,
    ).toBe(0)
    expect(
      (
        await searchAs(systemContext('test'), {
          collection: 'post',
          query: 'Completely',
        })
      ).total,
    ).toBe(1)
    await deleteDocument('post', 'a')
    expect(
      (
        await searchAs(systemContext('test'), {
          collection: 'post',
          query: 'Completely',
        })
      ).total,
    ).toBe(0)
  })

  it('sorts and paginates like before', async () => {
    const dir = makeTempDir()
    await seed(dir)
    const asc = await searchAs(systemContext('test'), {
      collection: 'post',
      sort: { field: 'title', dir: 'asc' },
    })
    expect(asc.items.map((i) => i.title)).toEqual([
      'Hallo Welt',
      'Hello world',
      'Second post',
    ])
    const page = await listAs(systemContext('test'), {
      collection: 'post',
      sort: { field: 'title', dir: 'asc' },
      limit: 1,
      offset: 1,
      populate: false,
    })
    expect(page.total).toBe(3)
    expect(page.items.map((i) => i.id)).toEqual(['a'])
  })

  it('resolves ids, and locators with and without leading slashes', async () => {
    const dir = makeTempDir()
    await seed(dir)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'a',
          staged: false,
          populate: false,
        })
      )?.id,
    ).toBe('a')
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          locator: '/hello',
          staged: false,
          populate: false,
        })
      )?.id,
    ).toBe('a')
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          locator: 'hello',
          staged: false,
          populate: false,
        })
      )?.id,
    ).toBe('a')
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          locator: 'second',
          staged: false,
          populate: false,
        })
      )?.id,
    ).toBe('b')
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          locator: '/second',
          staged: false,
          populate: false,
        })
      )?.id,
    ).toBe('b')
    expect(
      await getAs(systemContext('test'), {
        collection: 'post',
        locator: 'missing',
        staged: false,
        populate: false,
      }),
    ).toBeNull()
    expect(
      (await getAs(publicContext(), {
        collection: 'post',
        id: 'b',
        populate: false,
      })) ??
        (await getAs(publicContext(), {
          collection: 'post',
          locator: 'b',
          populate: false,
        })),
    ).toBeNull()
    expect(
      (
        (await getAs(publicContext(), {
          collection: 'post',
          id: 'a',
          populate: false,
        })) ??
        (await getAs(publicContext(), {
          collection: 'post',
          locator: 'a',
          populate: false,
        }))
      )?.id,
    ).toBe('a')
  })

  it('lists documents and public documents from the index', async () => {
    const dir = makeTempDir()
    await seed(dir)
    const all = await listDocumentsAs(systemContext('test'), 'post')
    expect(all).toHaveLength(3)
    const a = all.find((d) => d.id === 'a')!
    expect(a.title).toBe('Hello world')
    expect(a.published).toBe(true)
    expect(a.locale).toBe('en')
    const de = await listDocumentsAs(systemContext('test'), 'post', {
      locale: 'de',
    })
    expect(de.map((d) => d.id)).toEqual(['c'])
    const pub = await listPublicDocuments('post')
    expect(Object.keys(pub.post).sort()).toEqual(['a', 'c'])
  })

  it('surfaces staged creates in listDocuments', async () => {
    const dir = makeTempDir()
    await seed(dir)
    await stageWrite({
      collection: 'post',
      docId: 'draft-1',
      type: 'create',
      doc: { title: 'Staged draft', published: false },
      actor: 'agent',
    })
    const all = await listDocumentsAs(systemContext('test'), 'post')
    const staged = all.find((d) => d.id === 'draft-1')
    expect(staged?.pending).toBe(true)
    expect(staged?.title).toBe('Staged draft')
  })

  // Postgres-only (D12): SQLite pre-index-database migration.
  it.skip('migrates pre-index databases in place', async () => {
    const dir = makeTempDir()
    setup(dir)
    // Simulate a database written before the denormalized columns existed.
    await closeStore()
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
      (await listAs(publicContext(), { collection: 'post', populate: false }))
        .total,
    ).toBe(1)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          locator: '/legacy',
          staged: false,
          populate: false,
        })
      )?.id,
    ).toBe('legacy-1')
    expect(
      (
        await searchAs(systemContext('test'), {
          collection: 'post',
          query: 'Legacy',
        })
      ).total,
    ).toBe(1)
    expect(
      (
        await listAs(systemContext('test'), {
          collection: 'post',
          where: { title: 'Legacy post' },
          populate: false,
        })
      ).total,
    ).toBe(1)
  })

  it('applies postRead hooks on indexed batch reads', async () => {
    const dir = makeTempDir()
    setup(dir, {
      hooks: {
        postRead: ({ doc }: any) => ({ ...doc, title: `${doc.title}!` }),
      },
    })
    await commitDocument('post', 'a', { title: 'Hello', published: true })
    const { items } = await searchAs(systemContext('test'), {
      collection: 'post',
    })
    expect(items[0]?.doc.title).toBe('Hello!')
    expect(items[0]?.title).toBe('Hello')
    expect((await listPublicDocuments('post')).post['a']?.title).toBe('Hello!')
  })

  it('keeps translations working off the index', async () => {
    const dir = makeTempDir()
    setup(dir)
    await commitDocument('post', 'orig', {
      title: 'Original',
      published: true,
      locale: 'en',
    })
    await commitDocument('post', 'trans', {
      title: 'Übersetzung',
      published: true,
      locale: 'de',
      translationOf: 'orig',
    })
    const summaries = await listTranslationsAs(
      systemContext('test'),
      'post',
      'trans',
    )
    expect(summaries.map((s) => s.id).sort()).toEqual(['orig', 'trans'])
    expect(summaries.find((s) => s.isCanonical)?.id).toBe('orig')
  })

  it('approves staged writes through the indexed paths', async () => {
    const dir = makeTempDir()
    await seed(dir)
    const pending = await stageWrite({
      collection: 'post',
      docId: 'b',
      type: 'update',
      doc: { title: 'Second post', published: true },
      actor: 'agent',
    })
    await approve(pending.id)
    expect(
      (await listAs(publicContext(), { collection: 'post', populate: false }))
        .total,
    ).toBe(3)
  })
})
