import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createCms,
  defineCollection,
  locatorStrategyOf,
  makeLocalizedValue,
  normalizeLocator,
  schemaFor,
  slugify,
  slugOrId,
} from '../src/index'
import {
  approve,
  closeStore,
  commitDocument,
  deleteDocument,
  getAs,
  listAs,
  restoreDocument,
  stageWrite,
} from '../src/server'
import { publicContext, systemContext } from '../src/server/access-context'
import { getStorage } from '../src/server/storage'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import type { Cms, CmsConfig, LocatorStrategy } from '../src/index'
import type { StorageAdapter, StorageOps } from '../src/storage'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const page = defineCollection({
  name: 'page',
  label: 'Pages',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'slug', label: 'Slug', type: 'slug', nested: true },
  ],
})

const post = defineCollection({
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'slug', label: 'Slug', type: 'slug' },
  ],
})

const note = defineCollection({
  name: 'note',
  label: 'Notes',
  titleField: 'title',
  fields: [{ name: 'title', label: 'Title', type: 'text' }],
})

const article = defineCollection({
  name: 'article',
  label: 'Articles',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'slug', label: 'Slug', type: 'slug', localized: true },
  ],
})

const byCode: LocatorStrategy = {
  name: 'byCode',
  locate: ({ doc }) =>
    typeof doc.code === 'string' && doc.code ? `codes/${doc.code}` : null,
}

const product = defineCollection({
  name: 'product',
  label: 'Products',
  titleField: 'title',
  locatorStrategy: byCode,
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'code', label: 'Code', type: 'text' },
  ],
})

const i18n = {
  locales: [{ code: 'en' }, { code: 'fr' }],
  defaultLocale: 'en',
}

function config(extra?: Partial<CmsConfig>): CmsConfig {
  const dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-locators-'))
  dirs.push(dataDir)
  return {
    dataDir,
    collections: [page, post, note, article, product],
    blockTypes: [],
    ...extra,
  }
}

async function failure(p: Promise<unknown>) {
  try {
    await p
  } catch (e) {
    return e as {
      code: string
      message: string
      details: Array<{ path: Array<string>; message: string }>
    }
  }
  throw new Error('expected a validation failure')
}

const system = () => systemContext('locator tests')

function run<T>(cms: Cms, fn: () => Promise<T>): Promise<T> {
  return cms.run(fn)
}

describe('nested slugs', () => {
  it('validates each segment, and accepts "/" only on nested fields', () => {
    createCms(config())
    const nested = schemaFor(page)
    for (const slug of ['guides', 'guides/intro', '/guides/intro/', '/'])
      expect(nested.safeParse({ title: 'x', slug }).success).toBe(true)
    for (const slug of ['Guides/intro', 'guides/in tro', 'guides/-x'])
      expect(nested.safeParse({ title: 'x', slug }).success).toBe(false)

    const flat = schemaFor(post)
    expect(flat.safeParse({ title: 'x', slug: 'guides' }).success).toBe(true)
    for (const slug of ['guides/intro', '/'])
      expect(flat.safeParse({ title: 'x', slug }).success).toBe(false)
  })

  it('slugifies per segment', () => {
    expect(slugify('Guides/Getting Started', { nested: true })).toBe(
      'guides/getting-started',
    )
    expect(slugify('/A//B/', { nested: true })).toBe('a/b')
    expect(slugify('Guides/Getting Started')).toBe('guides-getting-started')
  })

  it('normalizes locators', () => {
    expect(normalizeLocator('/guides//intro/')).toBe('guides/intro')
    expect(normalizeLocator('/')).toBe('')
    expect(normalizeLocator('')).toBe('')
    expect(normalizeLocator('hello')).toBe('hello')
  })
})

describe('get({ locator })', () => {
  it('finds nested, folder and root documents through the locator', async () => {
    const cms = createCms(config())
    await run(cms, async () => {
      await commitDocument('page', 'home', { title: 'Home', slug: '/' })
      await commitDocument('page', 'guides', { title: 'G', slug: 'guides' })
      await commitDocument('page', 'intro', {
        title: 'Intro',
        slug: 'guides/intro',
      })
      const ctx = system()
      const got = await getAs(ctx, {
        collection: 'page',
        locator: '/guides//intro/',
      })
      expect(got).toMatchObject({ id: 'intro', locator: 'guides/intro' })
      expect(
        (await getAs(ctx, { collection: 'page', locator: 'guides' }))?.id,
      ).toBe('guides')
      for (const locator of ['', '/']) {
        expect(await getAs(ctx, { collection: 'page', locator })).toMatchObject(
          { id: 'home', locator: '' },
        )
      }
      expect(
        await getAs(ctx, { collection: 'page', locator: 'guides/missing' }),
      ).toBeNull()
    })
  })

  it("uses the id of a document without a slug, and not a slugged document's id", async () => {
    const cms = createCms(config())
    await run(cms, async () => {
      await commitDocument('note', 'n1', { title: 'Note' })
      await commitDocument('post', 'p1', { title: 'P', slug: 'hello' })
      const ctx = system()
      expect(
        await getAs(ctx, { collection: 'note', locator: 'n1' }),
      ).toMatchObject({ id: 'n1', locator: 'n1' })
      expect(await getAs(ctx, { collection: 'post', locator: 'p1' })).toBeNull()
      expect(
        (await getAs(ctx, { collection: 'post', locator: 'hello' }))?.id,
      ).toBe('p1')
      const listed = await listAs(ctx, { collection: 'post' })
      expect(listed.items.map((i) => [i.id, i.locator])).toEqual([
        ['p1', 'hello'],
      ])
    })
  })

  it('follows a slug change and releases the old locator', async () => {
    const cms = createCms(config())
    await run(cms, async () => {
      await commitDocument('post', 'p1', { title: 'P', slug: 'old' })
      await commitDocument('post', 'p1', { title: 'P', slug: 'new' })
      const ctx = system()
      expect(
        await getAs(ctx, { collection: 'post', locator: 'old' }),
      ).toBeNull()
      expect(
        (await getAs(ctx, { collection: 'post', locator: 'new' }))?.id,
      ).toBe('p1')
      await commitDocument('post', 'p2', { title: 'Q', slug: 'old' })
      expect(
        (await getAs(ctx, { collection: 'post', locator: 'old' }))?.id,
      ).toBe('p2')
    })
  })

  it('skips documents the context cannot read', async () => {
    const cms = createCms(config())
    await run(cms, async () => {
      await commitDocument('post', 'p1', { title: 'P', slug: 'draft' })
      expect(
        await getAs(publicContext(), { collection: 'post', locator: 'draft' }),
      ).toBeNull()
      await commitDocument('post', 'p1', {
        title: 'P',
        slug: 'draft',
        published: true,
      })
      expect(
        (await getAs(publicContext(), { collection: 'post', locator: 'draft' }))
          ?.id,
      ).toBe('p1')
    })
  })

  it('uses a custom locatorStrategy', async () => {
    expect(locatorStrategyOf(post)).toBe(slugOrId)
    expect(locatorStrategyOf(product)).toBe(byCode)
    const cms = createCms(config())
    await run(cms, async () => {
      await commitDocument('product', 'x1', { title: 'X', code: 'abc' })
      await commitDocument('product', 'x2', { title: 'Y' })
      const ctx = system()
      expect(
        await getAs(ctx, { collection: 'product', locator: 'codes/abc' }),
      ).toMatchObject({ id: 'x1', locator: 'codes/abc' })
      expect(
        await getAs(ctx, { collection: 'product', locator: 'x2' }),
      ).toBeNull()
      expect(
        await getAs(ctx, { collection: 'product', id: 'x2' }),
      ).toMatchObject({ id: 'x2', locator: null })
      const dup = await failure(
        commitDocument('product', 'x3', { title: 'Z', code: 'abc' }),
      )
      expect(dup.code).toBe('VALIDATION_FAILED')
    })
  })
})

describe('collisions', () => {
  it('rejects a taken locator in the same collection and locale', async () => {
    const cms = createCms(config())
    await run(cms, async () => {
      await commitDocument('post', 'p1', { title: 'P', slug: 'hello' })
      await commitDocument('post', 'p1', { title: 'P again', slug: 'hello' })
      const dup = await failure(
        commitDocument('post', 'p2', { title: 'Q', slug: 'hello' }),
      )
      expect(dup.code).toBe('VALIDATION_FAILED')
      expect(dup.details).toEqual([
        {
          path: ['slug'],
          message: expect.stringContaining('"hello" is already the locator'),
        },
      ])
      // Another collection is another namespace.
      await commitDocument('page', 'p2', { title: 'Q', slug: 'hello' })
    })
  })

  it('compares the normalized locator', async () => {
    const cms = createCms(config())
    await run(cms, async () => {
      await commitDocument('page', 'a', { title: 'A', slug: 'guides/intro' })
      const dup = await failure(
        commitDocument('page', 'b', { title: 'B', slug: '/guides//intro/' }),
      )
      expect(dup.code).toBe('VALIDATION_FAILED')
    })
  })

  it('allows one collection root per collection', async () => {
    const cms = createCms(config())
    await run(cms, async () => {
      await commitDocument('page', 'home', { title: 'Home', slug: '/' })
      const dup = await failure(
        commitDocument('page', 'home2', { title: 'Home 2', slug: '/' }),
      )
      expect(dup.code).toBe('VALIDATION_FAILED')
      expect(dup.details[0]?.message).toMatch(/already the collection root/)
    })
  })

  it("rejects a single-segment slug that is another document's id", async () => {
    const cms = createCms(config())
    await run(cms, async () => {
      await commitDocument('page', 'about', { title: 'About', slug: 'company' })
      const clash = await failure(
        commitDocument('page', 'p2', { title: 'X', slug: 'about' }),
      )
      expect(clash.code).toBe('VALIDATION_FAILED')
      expect(clash.details[0]?.message).toMatch(/is the id of another document/)
      // Multi-segment locators can't be ids, and a document may use its own id.
      await commitDocument('page', 'p3', { title: 'Y', slug: 'about/team' })
      await commitDocument('page', 'p4', { title: 'Z', slug: 'p4' })
    })
  })

  it('treats a slugless document as holding its id', async () => {
    const cms = createCms(config())
    await run(cms, async () => {
      await commitDocument('post', 'intro', { title: 'No slug' })
      const dup = await failure(
        commitDocument('post', 'p2', { title: 'Q', slug: 'intro' }),
      )
      expect(dup.code).toBe('VALIDATION_FAILED')
    })
  })

  it('frees the locator of a trashed document until it is restored', async () => {
    const cms = createCms(config())
    await run(cms, async () => {
      await commitDocument('post', 'p1', { title: 'P', slug: 'hello' })
      await deleteDocument('post', 'p1')
      await commitDocument('post', 'p2', { title: 'Q', slug: 'hello' })
      const ctx = system()
      expect(
        (await getAs(ctx, { collection: 'post', locator: 'hello' }))?.id,
      ).toBe('p2')
      const restore = await failure(restoreDocument('post', 'p1'))
      expect(restore.code).toBe('VALIDATION_FAILED')
      await commitDocument('post', 'p2', { title: 'Q', slug: 'other' })
      await restoreDocument('post', 'p1')
      expect(
        (await getAs(ctx, { collection: 'post', locator: 'hello' }))?.id,
      ).toBe('p1')
    })
  })

  it('lets only one of two concurrent writes claim a locator', async () => {
    const cms = createCms(config())
    await run(cms, async () => {
      await commitDocument('post', 'warm', { title: 'W', slug: 'warm' })
      const results = await Promise.allSettled([
        commitDocument('post', 'a', { title: 'A', slug: 'race' }),
        commitDocument('post', 'b', { title: 'B', slug: 'race' }),
      ])
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
      const rejected = results.find((r) => r.status === 'rejected')
      expect((rejected as PromiseRejectedResult).reason.code).toBe(
        'VALIDATION_FAILED',
      )
    })
  })

  it('rejects a duplicate the storage index catches', async () => {
    const cms = createCms(config())
    await run(cms, async () => {
      await commitDocument('post', 'p1', { title: 'P', slug: 'hello' })
      const storage = await getStorage()
      const row = await storage.getDocument('post', 'p1')
      const err = await failure(
        storage.transaction((tx) =>
          tx.putDocument(
            {
              collection: 'post',
              id: 'p2',
              doc: { ...row!.doc, title: 'Q' },
              updatedAt: row!.updatedAt,
            },
            {
              published: false,
              locale: 'en',
              slug: 'hello',
              title: 'Q',
              publishAt: null,
              unpublishAt: null,
              deletedAt: null,
              locators: [{ locale: 'en', locator: 'hello' }],
            },
          ),
        ),
      )
      expect(err.code).toBe('VALIDATION_FAILED')
    })
  })
})

describe('generated slugs', () => {
  const slugOf = async (collection: string, id: string) =>
    (await getAs(system(), { collection, id }))?.doc.slug

  it('get -2, -3 when their locator is taken; explicit slugs still fail', async () => {
    const cms = createCms(config())
    await run(cms, async () => {
      for (const id of ['p1', 'p2', 'p3'])
        await commitDocument('post', id, { title: 'Update' })
      expect(await slugOf('post', 'p1')).toBe('update')
      expect(await slugOf('post', 'p2')).toBe('update-2')
      expect(await slugOf('post', 'p3')).toBe('update-3')
      // Re-saving keeps a document's own locator.
      await commitDocument('post', 'p2', { title: 'Update' })
      expect(await slugOf('post', 'p2')).toBe('update-2')
      const explicit = await failure(
        commitDocument('post', 'p4', { title: 'Update', slug: 'update' }),
      )
      expect(explicit.code).toBe('VALIDATION_FAILED')
      // A generated slug that is another document's id is suffixed too.
      await commitDocument('page', 'about', { title: 'Company' })
      await commitDocument('page', 'p2', { title: 'About' })
      expect(await slugOf('page', 'p2')).toBe('about-2')
    })
  })

  it('suffix the last segment of a nested slug', async () => {
    const cms = createCms(config())
    await run(cms, async () => {
      await commitDocument('page', 'a', { title: 'Guides/Intro' })
      await commitDocument('page', 'b', { title: 'Guides/Intro' })
      expect(await slugOf('page', 'a')).toBe('guides/intro')
      expect(await slugOf('page', 'b')).toBe('guides/intro-2')
    })
  })

  it('keep their suffix through review, and a clash at approval fails', async () => {
    const cms = createCms(config())
    await run(cms, async () => {
      await commitDocument('post', 'p1', { title: 'Update' })
      const staged = await stageWrite({
        collection: 'post',
        docId: 'p2',
        type: 'create',
        doc: { title: 'Update' },
        actor: 'agent',
      })
      expect(staged.after.slug).toBe('update-2')
      await approve(staged.id)
      expect(await slugOf('post', 'p2')).toBe('update-2')

      const first = await stageWrite({
        collection: 'post',
        docId: 'q1',
        type: 'create',
        doc: { title: 'Fresh' },
        actor: 'agent',
      })
      const second = await stageWrite({
        collection: 'post',
        docId: 'q2',
        type: 'create',
        doc: { title: 'Fresh' },
        actor: 'agent',
      })
      expect(second.after.slug).toBe('fresh')
      await approve(first.id)
      const clash = await failure(approve(second.id))
      expect(clash.code).toBe('VALIDATION_FAILED')
    })
  })
})

describe('locales', () => {
  it('keeps locators per document locale', async () => {
    const cms = createCms(config({ i18n }))
    await run(cms, async () => {
      await commitDocument('post', 'en1', { title: 'E', slug: 'hello' })
      await commitDocument('post', 'fr1', {
        title: 'F',
        slug: 'hello',
        locale: 'fr',
      })
      const ctx = system()
      expect(
        (await getAs(ctx, { collection: 'post', locator: 'hello' }))?.id,
      ).toBe('en1')
      expect(
        (
          await getAs(ctx, {
            collection: 'post',
            locator: 'hello',
            locale: 'fr',
          })
        )?.id,
      ).toBe('fr1')
      const dup = await failure(
        commitDocument('post', 'fr2', {
          title: 'F2',
          slug: 'hello',
          locale: 'fr',
        }),
      )
      expect(dup.details[0]?.message).toMatch(/in locale "fr"/)
    })
  })

  it('indexes each locale of a field-localized slug', async () => {
    const cms = createCms(config({ i18n }))
    await run(cms, async () => {
      await commitDocument('article', 'a1', {
        title: 'A',
        slug: makeLocalizedValue({ en: 'hello', fr: 'bonjour' }),
      })
      const ctx = system()
      expect(
        await getAs(ctx, {
          collection: 'article',
          locator: 'bonjour',
          locale: 'fr',
        }),
      ).toMatchObject({ id: 'a1', locator: 'bonjour' })
      expect(
        await getAs(ctx, { collection: 'article', locator: 'bonjour' }),
      ).toMatchObject({ id: 'a1', locator: 'bonjour' })
      expect(
        await getAs(ctx, {
          collection: 'article',
          locator: 'hello',
          locale: 'fr',
        }),
      ).toBeNull()
      expect(
        (await getAs(ctx, { collection: 'article', locator: 'hello' }))?.id,
      ).toBe('a1')
      const dup = await failure(
        commitDocument('article', 'a2', {
          title: 'B',
          slug: makeLocalizedValue({ en: 'other', fr: 'bonjour' }),
        }),
      )
      expect(dup.code).toBe('VALIDATION_FAILED')
      await commitDocument('article', 'a3', {
        title: 'C',
        slug: makeLocalizedValue({ en: 'bonjour', fr: 'salut' }),
      })
    })
  })
})

describe('adapters without findDocumentsByLocator', () => {
  function withoutLocatorIndex(inner: StorageAdapter): StorageAdapter {
    const strip = (ops: StorageOps): StorageOps => ({
      ...ops,
      findDocumentsByLocator: undefined,
    })
    return {
      ...inner,
      findDocumentsByLocator: undefined,
      transaction: (fn) => inner.transaction((tx) => fn(strip(tx))),
    }
  }

  it('fall back to slug and id lookups, with the same rules', async () => {
    const base = config()
    const cms = createCms({
      ...base,
      storage: withoutLocatorIndex(
        createPgliteStorage({ dataDir: join(base.dataDir!, 'pglite') }),
      ),
    })
    await run(cms, async () => {
      expect((await getStorage()).findDocumentsByLocator).toBeUndefined()
      await commitDocument('page', 'home', { title: 'Home', slug: '/' })
      await commitDocument('page', 'intro', {
        title: 'Intro',
        slug: 'guides/intro',
      })
      await commitDocument('note', 'n1', { title: 'Note' })
      const ctx = system()
      expect((await getAs(ctx, { collection: 'page', locator: '/' }))?.id).toBe(
        'home',
      )
      expect(
        (await getAs(ctx, { collection: 'page', locator: 'guides/intro' }))?.id,
      ).toBe('intro')
      expect(
        (await getAs(ctx, { collection: 'note', locator: 'n1' }))?.id,
      ).toBe('n1')
      expect(
        await getAs(ctx, { collection: 'page', locator: 'intro' }),
      ).toBeNull()
      const dup = await failure(
        commitDocument('page', 'home2', { title: 'H', slug: '/' }),
      )
      expect(dup.code).toBe('VALIDATION_FAILED')
    })
  })
})
