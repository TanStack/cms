import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defineCms, normalizeSession } from '../src/index'
import {
  closeStore,
  commitDocument,
  accessContext,
  systemContext,
  listAs,
  searchAs,
} from '../src/server'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import { evaluateStorageQuery } from '../src/storage'
import type { Collection } from '../src/index'
import type { IndexedDocumentRecord, WhereClause } from '../src/storage'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const now = '2026-01-01T00:00:00.000Z'

const records: Array<IndexedDocumentRecord> = [
  {
    collection: 'post',
    id: 'a',
    doc: { title: 'Alpha', rank: 1, tags: ['x'], seo: { score: 3 } },
    updatedAt: now,
    published: true,
    locale: 'en',
    slug: 'alpha',
    title: 'Alpha',
    publishAt: null,
    unpublishAt: null,
    deletedAt: null,
  },
  {
    collection: 'post',
    id: 'b',
    doc: { title: 'beta', rank: 2.5, tags: ['x', 'y'], flag: true },
    updatedAt: now,
    published: false,
    locale: 'de',
    slug: 'beta',
    title: 'beta',
    publishAt: '2026-02-01T00:00:00.000Z',
    unpublishAt: null,
    deletedAt: null,
  },
  {
    collection: 'post',
    id: 'c',
    doc: { title: 'Gamma', rank: '3', seo: { score: 9 }, flag: false },
    updatedAt: now,
    published: true,
    locale: 'en',
    slug: 'gamma',
    title: 'Gamma',
    publishAt: null,
    unpublishAt: null,
    deletedAt: null,
  },
]

const cases: Array<Array<WhereClause>> = [
  [{ field: 'rank', op: 'gt', value: 1 }],
  [{ field: 'rank', op: 'lte', value: 2.5 }],
  [{ field: 'rank', value: '3' }],
  [{ field: 'rank', op: 'ne', value: 1 }],
  [{ field: 'tags', value: 'y' }],
  [{ field: 'tags', op: 'in', value: ['y', 'z'] }],
  [{ field: 'tags', op: 'nin', value: ['x'] }],
  [{ field: 'flag', value: false }],
  [{ field: 'flag', op: 'exists', value: true }],
  [{ field: 'seo.score', op: 'gt', value: 4 }],
  [{ field: 'seo.score', op: 'exists', value: false }],
  [{ field: 'title', op: 'contains', value: 'AMM' }],
  [{ field: 'title', op: 'startsWith', value: 'b' }],
  [{ field: 'slug', value: '/beta' }],
  [{ field: 'locale', op: 'in', value: ['de'] }],
  [{ field: 'publishAt', op: 'exists', value: true }],
  [{ field: 'id', op: 'gte', value: 'b' }],
  [
    {
      or: [
        { field: 'id', value: 'a' },
        { field: 'flag', value: true },
      ],
    },
  ],
  [
    {
      not: {
        or: [
          { field: 'id', value: 'a' },
          { field: 'id', value: 'b' },
        ],
      },
    },
  ],
  [
    {
      and: [
        { field: 'published', value: true },
        { field: 'rank', value: 1 },
      ],
    },
  ],
]

describe('where clauses', () => {
  it('evaluate the same in SQL and in memory', async () => {
    const sql = createPgliteStorage()
    await sql.init()
    for (const r of records) {
      const { published, locale, slug, title, publishAt, unpublishAt } = r
      await sql.putDocument(
        {
          collection: r.collection,
          id: r.id,
          doc: r.doc,
          updatedAt: r.updatedAt,
        },
        {
          published,
          locale,
          slug,
          title,
          publishAt,
          unpublishAt,
          deletedAt: null,
        },
      )
    }
    for (const where of cases) {
      const query = {
        collections: ['post'],
        where,
        sort: { field: 'id' },
      }
      const fromSql = (await sql.queryDocuments(query)).items.map((i) => i.id)
      const inMemory = evaluateStorageQuery(records, query).items.map(
        (i) => i.id,
      )
      expect({ where, ids: inMemory }).toEqual({ where, ids: fromSql })
    }
    await sql.close?.()
  })
})

const article: Collection = {
  name: 'article',
  label: 'Articles',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'rank', label: 'Rank', type: 'number' },
    {
      name: 'tags',
      label: 'Tags',
      type: 'multiselect',
      options: ['odd', 'even'],
    },
    {
      name: 'seo',
      label: 'SEO',
      type: 'group',
      fields: [{ name: 'score', label: 'Score', type: 'number' }],
    },
  ],
}

function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-where-'))
  dirs.push(dataDir)
  defineCms({ dataDir, collections: [article], blockTypes: [] })
}

async function seed() {
  for (let i = 1; i <= 5; i++) {
    await commitDocument('article', `a${i}`, {
      title: `Article ${i}`,
      rank: i,
      tags: i % 2 ? ['odd'] : ['even'],
      seo: { score: i * 10 },
      published: true,
    })
  }
}

const ids = (r: { items: Array<{ id: string }> }) => r.items.map((i) => i.id)

describe('queryDocuments where and cursors', () => {
  it('accepts the object form with operators, lists, and groups', async () => {
    setup()
    await seed()
    const q = (where: Record<string, unknown>) =>
      listAs(systemContext('test'), {
        collection: 'article',
        where,
        sort: { field: 'rank' },
        populate: false,
      }).then(ids)

    expect(await q({ rank: { gte: 2, lt: 4 } })).toEqual(['a2', 'a3'])
    expect(await q({ rank: [1, 5] })).toEqual(['a1', 'a5'])
    expect(await q({ tags: 'even' })).toEqual(['a2', 'a4'])
    expect(await q({ 'seo.score': { gt: 30 } })).toEqual(['a4', 'a5'])
    expect(await q({ or: [{ rank: 1 }, { rank: 5 }] })).toEqual(['a1', 'a5'])
    expect(await q({ not: { tags: 'odd' } })).toEqual(['a2', 'a4'])
    expect(await q({ missing: null })).toEqual(['a1', 'a2', 'a3', 'a4', 'a5'])
  })

  it('rejects malformed filters instead of ignoring them', async () => {
    setup()
    await seed()
    for (const where of [
      { rank: { between: [1, 2] } },
      { 'bad name': 1 },
      { rank: {} },
      { or: 'x' },
      { rank: { in: 'x' } },
    ]) {
      await expect(
        listAs(systemContext('test'), {
          collection: 'article',
          where,
          populate: false,
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }
    await expect(
      listAs(systemContext('test'), {
        collection: 'article',
        sort: { field: 'a;b' },
        populate: false,
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })

  it('refuses to filter or sort on fields the session cannot read', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-where-'))
    dirs.push(dataDir)
    defineCms({
      dataDir,
      collections: [
        {
          ...article,
          fields: article.fields.map((f) =>
            f.name === 'rank' ? { ...f, access: { read: ['admin'] } } : f,
          ),
        },
      ],
      blockTypes: [],
    })
    await seed()
    const viewer = normalizeSession({ id: 'v', name: 'V', role: 'viewer' })
    const admin = normalizeSession({ id: 'a', name: 'A', role: 'admin' })
    for (const options of [
      { where: { rank: { gt: 3 } } },
      { where: { or: [{ title: 'x' }, { rank: 1 }] } },
      { sort: { field: 'rank' } },
    ]) {
      await expect(
        searchAs(accessContext({ session: viewer, mode: 'edit' }), {
          collection: 'article',
          ...options,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }
    const ok = await listAs(accessContext({ session: admin, mode: 'edit' }), {
      collection: 'article',
      where: { rank: { gt: 3 } },
      populate: false,
    })
    expect(ok.total).toBe(2)
  })

  it('pages with an opaque cursor bound to the query', async () => {
    setup()
    await seed()
    const base = {
      collection: 'article',
      sort: { field: 'rank' },
      limit: 2,
    } as const
    const seen: Array<string> = []
    let cursor: string | undefined
    let pages = 0
    do {
      const page = await searchAs(systemContext('test'), {
        ...base,
        cursor,
      })
      expect(page.total).toBe(5)
      seen.push(...ids(page))
      cursor = page.nextCursor
      pages++
    } while (cursor)
    expect(pages).toBe(3)
    expect(seen).toEqual(['a1', 'a2', 'a3', 'a4', 'a5'])

    const first = await searchAs(systemContext('test'), base)
    await expect(
      searchAs(systemContext('test'), {
        ...base,
        sort: { field: 'rank', dir: 'desc' },
        cursor: first.nextCursor,
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await expect(
      searchAs(systemContext('test'), { ...base, cursor: 'garbage' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })
})
