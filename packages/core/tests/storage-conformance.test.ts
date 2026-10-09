import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import {
  defineCms,
  defineCollection,
  canAccessCollection,
  DEFAULT_UNCONFIGURED_SESSION,
  getCmsConfig,
  isCollectionReadOnly,
  runWithCmsConfig,
} from '../src/index'
import {
  closeStore,
  commitDocument,
  deleteDocument,
  listCollectionsMeta,
  queryDocuments,
  readDocument,
  readDocumentBySlug,
  stageWrite,
} from '../src/server'
import {
  d1Storage,
  markdownStorage,
  parseFrontmatter,
  sqliteStorage,
} from '../src/storage'
import type {
  D1DatabaseLike,
  D1PreparedStatementLike,
  SqlValue,
} from '../src/storage'
import { runStorageConformance } from '../src/storage/conformance'

function createMockD1Binding(): D1DatabaseLike {
  const db = new DatabaseSync(':memory:')
  const prepare = (query: string): D1PreparedStatementLike => {
    let boundParams: Array<SqlValue> = []
    const stmt: D1PreparedStatementLike = {
      bind(...values) {
        boundParams = values as Array<SqlValue>
        return stmt
      },
      async all<T>() {
        const results = db.prepare(query).all(...boundParams) as Array<T>
        return { results }
      },
      async first<T>() {
        const row = db.prepare(query).get(...boundParams) as T | undefined
        return row ?? null
      },
      async run() {
        db.prepare(query).run(...boundParams)
        return {}
      },
    }
    return stmt
  }
  return {
    prepare,
    async exec(query: string) {
      db.exec(query)
      return {}
    },
    async batch(statements) {
      for (const s of statements) {
        await s.run()
      }
      return []
    },
  }
}

const dirs: Array<string> = []
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

runStorageConformance(
  'sqlite (node:sqlite, file)',
  () => {
    const dir = mkdtempSync(join(tmpdir(), 'cms-conformance-'))
    dirs.push(dir)
    return sqliteStorage({ path: join(dir, 'cms.db') })
  },
  { describe, it, expect },
)

runStorageConformance(
  'sqlite (node:sqlite, :memory:)',
  () => sqliteStorage({ path: ':memory:' }),
  { describe, it, expect },
)

runStorageConformance(
  'Cloudflare D1 (d1Storage)',
  () => d1Storage({ binding: () => createMockD1Binding() }),
  { describe, it, expect },
)

describe('markdownStorage & read-only collections', () => {
  afterEach(async () => {
    await closeStore()
  })

  it('parses block arrays, multiline strings, and nested objects in frontmatter', () => {
    const parsed = parseFrontmatter(
      [
        '---',
        'title: Advanced Frontmatter',
        'tags:',
        '  - tanstack',
        '  - cms',
        'seo:',
        '  metaTitle: Custom SEO Title',
        '  noIndex: true',
        'summary: |',
        '  First line',
        '  Second line',
        'folded: >',
        '  Folded one',
        '  folded two',
        '---',
        'Hello body.',
      ].join('\n'),
    )
    expect(parsed.data).toEqual({
      title: 'Advanced Frontmatter',
      tags: ['tanstack', 'cms'],
      seo: {
        metaTitle: 'Custom SEO Title',
        noIndex: true,
      },
      summary: 'First line\nSecond line',
      folded: 'Folded one folded two',
    })
    expect(parsed.body).toBe('Hello body.')
  })

  it('mounts markdownStorage as whole-CMS storage and enforces read-only semantics', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cms-md-whole-'))
    dirs.push(dir)
    const postsDir = join(dir, 'posts')
    mkdirSync(postsDir, { recursive: true })
    writeFileSync(
      join(postsDir, 'alpha.md'),
      '---\ntitle: Alpha Post\nslug: /alpha-slug\ntags: [news, intro]\nrank: 2\npublished: true\n---\nAlpha body content',
    )
    writeFileSync(
      join(postsDir, 'beta.md'),
      '---\ntitle: Beta Draft\ntags: [draft]\nrank: 1\npublished: false\n---\nBeta draft content',
    )

    defineCms({
      storage: markdownStorage({ dir }),
      blockTypes: [],
      collections: {
        post: defineCollection({
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            { name: 'slug', label: 'Slug', type: 'slug' },
            { name: 'tags', label: 'Tags', type: 'multiselect' },
            { name: 'rank', label: 'Rank', type: 'number' },
            { name: 'body', label: 'Body', type: 'markdown' },
          ],
        }),
      },
    })

    expect(isCollectionReadOnly('post')).toBe(true)
    expect(
      canAccessCollection(
        DEFAULT_UNCONFIGURED_SESSION,
        { name: 'post' },
        'read',
      ),
    ).toBe(true)
    expect(
      canAccessCollection(
        DEFAULT_UNCONFIGURED_SESSION,
        { name: 'post' },
        'write',
      ),
    ).toBe(false)
    expect(listCollectionsMeta()[0]?.readOnly).toBe(true)

    const alpha = await readDocument('post', 'alpha')
    expect(alpha).toMatchObject({
      title: 'Alpha Post',
      body: 'Alpha body content',
      published: true,
    })

    const bySlug = await readDocumentBySlug('post', 'alpha-slug')
    expect(bySlug?.id).toBe('alpha')

    const published = await queryDocuments({
      collection: 'post',
      publishedOnly: true,
    })
    expect(published.total).toBe(1)
    expect(published.items.map((i) => i.id)).toEqual(['alpha'])

    const sorted = await queryDocuments({
      collection: 'post',
      sort: { field: 'rank', dir: 'asc' },
    })
    expect(sorted.items.map((i) => i.id)).toEqual(['beta', 'alpha'])

    const searched = await queryDocuments({
      collection: 'post',
      query: 'Alpha body',
    })
    expect(searched.items.map((i) => i.id)).toEqual(['alpha'])

    await expect(
      commitDocument('post', 'gamma', { title: 'Gamma', body: 'Nope' }),
    ).rejects.toThrow(/read-only/i)
    await expect(
      stageWrite({
        collection: 'post',
        docId: 'gamma',
        type: 'create',
        doc: { title: 'Gamma', body: 'Nope' },
        actor: 'agent',
      }),
    ).rejects.toThrow(/read-only/i)
    await expect(deleteDocument('post', 'alpha')).rejects.toThrow(/read-only/i)
  })

  it('supports per-collection markdownStorage alongside writable SQLite collections', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cms-md-hybrid-'))
    dirs.push(dir)
    writeFileSync(
      join(dir, 'getting-started.md'),
      '---\ntitle: Getting Started\n---\nWelcome to the docs.',
    )

    defineCms({
      storage: sqliteStorage({ path: ':memory:' }),
      blockTypes: [],
      collections: {
        docs: defineCollection({
          name: 'docs',
          label: 'Docs',
          titleField: 'title',
          storage: markdownStorage({ dir }),
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            { name: 'body', label: 'Body', type: 'markdown' },
          ],
        }),
        product: defineCollection({
          name: 'product',
          label: 'Products',
          titleField: 'name',
          fields: [{ name: 'name', label: 'Name', type: 'text' }],
        }),
      },
    })

    expect(isCollectionReadOnly('docs')).toBe(true)
    expect(isCollectionReadOnly('product')).toBe(false)

    // Writable collection works normally
    await commitDocument('product', 'anvil', {
      name: 'Acme Anvil',
      published: true,
    })
    expect((await readDocument('product', 'anvil'))?.name).toBe('Acme Anvil')

    // Read-only markdown collection works and rejects writes
    expect((await readDocument('docs', 'getting-started'))?.title).toBe(
      'Getting Started',
    )
    await expect(
      commitDocument('docs', 'new-doc', { title: 'No', body: 'No' }),
    ).rejects.toThrow(/read-only/i)

    // Cross-collection query merges results across both storage backends
    const all = await queryDocuments({ collections: ['docs', 'product'] })
    expect(all.total).toBe(2)
    expect(all.items.map((i) => `${i.collection}/${i.id}`)).toEqual([
      'docs/getting-started',
      'product/anvil',
    ])
  })

  it('isolates concurrent async operations with runWithCmsConfig', async () => {
    const cfgA = {
      storage: sqliteStorage({ path: ':memory:' }),
      theme: { name: 'Site Alpha' },
      blockTypes: [],
      collections: {
        post: defineCollection({
          name: 'post',
          label: 'Posts A',
          titleField: 'title',
          fields: [{ name: 'title', label: 'Title', type: 'text' }],
        }),
      },
    }
    const cfgB = {
      storage: sqliteStorage({ path: ':memory:' }),
      theme: { name: 'Site Beta' },
      blockTypes: [],
      collections: {
        post: defineCollection({
          name: 'post',
          label: 'Posts B',
          titleField: 'title',
          fields: [{ name: 'title', label: 'Title', type: 'text' }],
        }),
      },
    }

    const [resA, resB] = await Promise.all([
      runWithCmsConfig(cfgA, async () => {
        await commitDocument('post', '1', {
          title: 'From Alpha',
          published: true,
        })
        return {
          site: getCmsConfig().theme?.name,
          doc: await readDocument('post', '1'),
        }
      }),
      runWithCmsConfig(cfgB, async () => {
        await commitDocument('post', '1', {
          title: 'From Beta',
          published: true,
        })
        return {
          site: getCmsConfig().theme?.name,
          doc: await readDocument('post', '1'),
        }
      }),
    ])

    expect(resA.site).toBe('Site Alpha')
    expect(resA.doc?.title).toBe('From Alpha')
    expect(resB.site).toBe('Site Beta')
    expect(resB.doc?.title).toBe('From Beta')
  })
})
