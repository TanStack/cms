import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createCms,
  defineCollection,
  documentPath,
  normalizePublicPrefix,
  redirectsCollection,
} from '../src/index'
import {
  approve,
  closeStore,
  commitDocument,
  listAs,
  listSitemapEntries,
  resolveRedirect,
  stageWrite,
} from '../src/server'
import { systemContext } from '../src/server/access-context'
import type { CmsConfig } from '../src/index'

const dirs: Array<string> = []
const SHADOWED = Symbol.for('@tanstack/cms-core/shadowed-locators')

afterEach(async () => {
  await closeStore()
  delete (globalThis as Record<symbol, unknown>)[SHADOWED]
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const docs = defineCollection({
  name: 'docs',
  label: 'Docs',
  titleField: 'title',
  publicPrefix: '/docs',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'slug', label: 'Slug', type: 'slug', nested: true },
    { name: 'published', label: 'Published', type: 'boolean' },
  ],
})

const page = defineCollection({
  name: 'page',
  label: 'Pages',
  titleField: 'title',
  publicPrefix: '/',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'slug', label: 'Slug', type: 'slug', from: 'title' },
    { name: 'published', label: 'Published', type: 'boolean' },
  ],
})

const post = defineCollection({
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  path: (_doc, id) => `/post/${id}`,
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'slug', label: 'Slug', type: 'slug' },
    { name: 'published', label: 'Published', type: 'boolean' },
  ],
})

function config(extra?: Partial<CmsConfig>): CmsConfig {
  const dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-locator-routes-'))
  dirs.push(dataDir)
  return {
    dataDir,
    collections: [docs, page, post, redirectsCollection()],
    blockTypes: [],
    admin: { basePath: '/admin' },
    ...extra,
  }
}

async function failure(p: Promise<unknown>) {
  try {
    await p
  } catch (e) {
    return e as { code: string; message: string }
  }
  throw new Error('expected a failure')
}

const system = () => systemContext('locator route tests')

async function redirects() {
  const { items } = await listAs(system(), { collection: 'redirect' })
  return items.map((i) => `${String(i.doc.from)} -> ${String(i.doc.to)}`).sort()
}

describe('default path from the locator', () => {
  it('serves the locator under publicPrefix, and `path` still wins', () => {
    expect(normalizePublicPrefix('/docs/')).toBe('/docs')
    expect(normalizePublicPrefix('docs//v2')).toBe('/docs/v2')
    expect(normalizePublicPrefix('/')).toBe('')
    expect(() => normalizePublicPrefix('/docs/$id')).toThrow(/plain path/)
    expect(documentPath(docs, { slug: 'guides/intro' }, 'd1')).toBe(
      '/docs/guides/intro',
    )
    expect(documentPath(docs, { slug: '/' }, 'd1')).toBe('/docs')
    expect(documentPath(docs, {}, 'd1')).toBe('/docs/d1')
    expect(documentPath(page, { slug: 'about' }, 'p1')).toBe('/about')
    expect(documentPath(page, { slug: '/' }, 'p1')).toBe('/p1')
    expect(documentPath(post, { slug: 'hello' }, 'p1')).toBe('/post/p1')
    expect(
      documentPath({ ...post, path: undefined }, { slug: 'x' }, 'p1'),
    ).toBeNull()
  })

  it('puts locator URLs in the sitemap', async () => {
    const cms = createCms(config())
    await cms.run(async () => {
      await commitDocument('docs', 'd1', {
        title: 'Intro',
        slug: 'guides/intro',
        published: true,
      })
      await commitDocument('docs', 'd2', { title: 'Draft', slug: 'draft' })
      const locs = (await listSitemapEntries('https://x.dev')).map((e) => e.loc)
      expect(locs).toContain('https://x.dev/docs/guides/intro')
      expect(locs).not.toContain('https://x.dev/docs/draft')
    })
  })

  it('rejects two collections with one publicPrefix', () => {
    expect(() =>
      createCms(
        config({
          collections: [
            docs,
            { ...docs, name: 'guide', publicPrefix: 'docs/' },
          ],
        }),
      ),
    ).toThrow(/"docs" and "guide" both have publicPrefix "\/docs"/)
  })
})

describe('locators that app routes shadow', () => {
  it('rejects a site-root locator under api, the admin base path, or another collection', async () => {
    const cms = createCms(config())
    await cms.run(async () => {
      for (const slug of ['api', 'admin', 'docs']) {
        const err = await failure(
          commitDocument('page', `x-${slug}`, { title: 'X', slug }),
        )
        expect(err.code).toBe('VALIDATION_FAILED')
        expect(JSON.stringify(err)).toContain(`another route owns /${slug}`)
      }
      await commitDocument('page', 'ok', { title: 'Docs', slug: 'docs-home' })
      // A generated slug steps past a shadowed one.
      const generated = await commitDocument('page', 'gen', { title: 'API' })
      expect(generated.slug).toBe('api-2')
    })
  })

  it('rejects the segments createRoutes found', async () => {
    ;(globalThis as Record<symbol, unknown>)[SHADOWED] = {
      page: ['pricing'],
      docs: ['changelog'],
    }
    const cms = createCms(config())
    await cms.run(async () => {
      expect(
        (await failure(commitDocument('page', 'p', { slug: 'pricing' }))).code,
      ).toBe('VALIDATION_FAILED')
      expect(
        (
          await failure(
            commitDocument('docs', 'd', { title: 'C', slug: 'changelog/v2' }),
          )
        ).code,
      ).toBe('VALIDATION_FAILED')
      await commitDocument('docs', 'd', {
        title: 'C',
        slug: 'guides/changelog',
      })
      await commitDocument('post', 'p', { title: 'Pricing', slug: 'pricing' })
    })
  })
})

describe('redirects when a published URL moves', () => {
  it('redirects the old URL, keeps chains one hop, and drops loops', async () => {
    const cms = createCms(config())
    await cms.run(async () => {
      const base = { title: 'Intro', published: true }
      await commitDocument('docs', 'd1', { ...base, slug: 'guides/intro' })
      expect(await redirects()).toEqual([])

      await commitDocument('docs', 'd1', { ...base, slug: 'guides/start' })
      expect(await redirects()).toEqual([
        '/docs/guides/intro -> /docs/guides/start',
      ])
      expect(await resolveRedirect('/docs/guides/intro')).toEqual({
        to: '/docs/guides/start',
        status: 301,
      })

      await commitDocument('docs', 'd1', { ...base, slug: 'handbook/start' })
      expect(await redirects()).toEqual([
        '/docs/guides/intro -> /docs/handbook/start',
        '/docs/guides/start -> /docs/handbook/start',
      ])

      await commitDocument('docs', 'd1', { ...base, slug: 'guides/intro' })
      expect(await redirects()).toEqual([
        '/docs/guides/start -> /docs/guides/intro',
        '/docs/handbook/start -> /docs/guides/intro',
      ])
    })
  })

  it('only for a published document whose URL changes', async () => {
    const cms = createCms(config())
    await cms.run(async () => {
      await commitDocument('docs', 'draft', { title: 'D', slug: 'a' })
      await commitDocument('docs', 'draft', { title: 'D', slug: 'b' })
      await commitDocument('docs', 'live', {
        title: 'L',
        slug: 'c',
        published: true,
      })
      await commitDocument('docs', 'live', {
        title: 'L2',
        slug: 'c',
        published: true,
      })
      await commitDocument('docs', 'live', {
        title: 'L',
        slug: 'd',
        published: false,
      })
      await commitDocument('post', 'p1', {
        title: 'P',
        slug: 'x',
        published: true,
      })
      await commitDocument('post', 'p1', {
        title: 'P',
        slug: 'y',
        published: true,
      })
      expect(await redirects()).toEqual([])
    })
  })

  it('when an approved change moves it', async () => {
    const cms = createCms(config())
    await cms.run(async () => {
      await commitDocument('docs', 'd1', {
        title: 'Intro',
        slug: 'intro',
        published: true,
      })
      const pending = await stageWrite({
        collection: 'docs',
        docId: 'd1',
        type: 'update',
        doc: { title: 'Intro', slug: 'start/intro', published: true },
        actor: 'agent',
      })
      expect(await redirects()).toEqual([])
      await approve(pending.id)
      expect(await redirects()).toEqual(['/docs/intro -> /docs/start/intro'])
    })
  })

  it('writes none without a redirects collection', async () => {
    const cms = createCms(config({ collections: [docs] }))
    await cms.run(async () => {
      await commitDocument('docs', 'd1', {
        title: 'I',
        slug: 'a',
        published: true,
      })
      await commitDocument('docs', 'd1', {
        title: 'I',
        slug: 'b',
        published: true,
      })
      expect(await resolveRedirect('/docs/a')).toBeNull()
    })
  })
})
