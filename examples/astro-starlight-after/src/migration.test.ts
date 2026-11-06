/**
 * Migration parity: the migrated content (`seed-data.ts`) against the
 * Starlight source in ../../astro-starlight-before, loaded through the real
 * engine.
 *
 * Expected numbers come from astro-starlight-before/src/content/docs/: 6 files
 * (index.mdx, start/getting-started.md, start/installation.md,
 * guides/widgets.md, guides/theming.md, reference/configuration.md), of which
 * guides/theming.md is `draft: true`. Each published non-root page also gets a
 * redirect from its Starlight URL to its locator URL under `/docs`: 6 files −
 * index − 1 draft = 4.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defineCms, documentPath, schemaFor } from '@tanstack/cms-core'
import {
  CMS_EXPORT_FORMAT,
  CMS_EXPORT_VERSION,
  closeStore,
  importContent,
  parseCmsExport,
  resolveRedirect,
  seedContent,
  publicContext,
  systemContext,
  listAs,
  getAs,
} from '@tanstack/cms-core/server'
import { cms } from './cms.config'
import { seedDocuments } from './seed-data'

const EXPECTED = {
  page: { total: 6, published: 5 },
  redirect: { total: 4 },
}

const tempDirs: Array<string> = []

/** Register the app's config against a fresh temp data dir. */
function useTempStore(options: { seed: boolean }) {
  const dir = mkdtempSync(join(tmpdir(), 'starlight-after-parity-'))
  tempDirs.push(dir)
  const { seed: _seed, ...withoutSeed } = cms
  const collections = Object.values(cms.collections)
  defineCms(
    options.seed
      ? { ...cms, collections, dataDir: dir }
      : { ...withoutSeed, collections, dataDir: dir },
  )
}

function asCmsExport() {
  return {
    format: CMS_EXPORT_FORMAT,
    version: CMS_EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    documents: Object.entries(seedDocuments).flatMap(([collection, docs]) =>
      Object.entries(docs).map(([id, doc]) => ({ collection, id, doc })),
    ),
  }
}

function markdownOf(id: string): string {
  const blocks = seedDocuments.page![id]!.blocks as Array<{
    markdown?: string
  }>
  return blocks.map((b) => b.markdown ?? '').join('\n')
}

afterEach(async () => {
  await closeStore()
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('astro starlight → tanstack cms parity', () => {
  it('every migrated document validates against its collection schema', () => {
    for (const [name, docs] of Object.entries(seedDocuments)) {
      const collection = cms.collections[name as keyof typeof cms.collections]
      expect(collection, `collection ${name}`).toBeDefined()
      const schema = schemaFor(collection!)
      for (const [id, doc] of Object.entries(docs)) {
        const result = schema.safeParse(doc)
        expect(result.success, `${name}/${id}: ${result.error}`).toBe(true)
      }
    }
  })

  it('one page per docs file, drafts unpublished, one redirect per old URL', () => {
    expect(Object.keys(seedDocuments).sort()).toEqual(['page', 'redirect'])
    const pages = Object.values(seedDocuments.page!)
    expect(pages).toHaveLength(EXPECTED.page.total)
    expect(pages.filter((d) => d.published === true)).toHaveLength(
      EXPECTED.page.published,
    )
    expect(Object.keys(seedDocuments.redirect!)).toHaveLength(
      EXPECTED.redirect.total,
    )
  })

  it('key fields survive: frontmatter, slugs, sidebar, and Markdown bodies', () => {
    expect(Object.keys(seedDocuments.page!).sort()).toEqual([
      'guides-theming',
      'guides-widgets',
      'home',
      'reference-configuration',
      'start-getting-started',
      'start-installation',
    ])
    expect(seedDocuments.page!.home).toMatchObject({
      title: 'Acme Widgets',
      slug: '/',
      published: true,
    })
    expect(seedDocuments.page!['guides-widgets']).toMatchObject({
      title: 'The widget model',
      slug: '/guides/widgets',
      sidebarLabel: 'Widgets',
      sidebarOrder: 1,
    })
    expect(seedDocuments.page!['guides-theming']).toMatchObject({
      title: 'Theming widgets',
      published: false,
    })
    // .md bodies carry over verbatim (GFM table intact)
    expect(markdownOf('guides-widgets')).toContain(
      '| `panel`  | Groups child widgets         | yes        |',
    )
    // index.mdx: imports dropped, <Card> components flattened to headings
    // (the inline-code mention of `<Card>` in the prose is kept)
    const home = markdownOf('home')
    expect(home).not.toContain('import {')
    expect(home).not.toMatch(/^\s*<\/?Card/m)
    expect(home).toContain('### Get started')
    expect(home).toContain('The two `<Card>` components above are MDX')
  })

  it('loads through the engine as the defineCms seed', async () => {
    useTempStore({ seed: true })
    const { seeded } = await seedContent({ force: true })
    expect(seeded).toBe(EXPECTED.page.total + EXPECTED.redirect.total)
    expect(
      (
        await listAs(systemContext('test'), {
          collection: 'page',
        })
      ).total,
    ).toBe(6)
    expect((await listAs(publicContext(), { collection: 'page' })).total).toBe(
      5,
    )
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'page',
          id: 'start-installation',
        })
      )?.doc,
    ).toMatchObject({
      title: 'Installation',
      slug: '/start/installation',
    })
  })

  it('imports as a CMS export and old Starlight URLs redirect', async () => {
    useTempStore({ seed: false })
    const data = parseCmsExport(JSON.parse(JSON.stringify(asCmsExport())))
    const result = await importContent(data)
    expect(result.created).toBe(EXPECTED.page.total + EXPECTED.redirect.total)
    expect(
      (
        await listAs(systemContext('test'), {
          collection: 'page',
        })
      ).total,
    ).toBe(6)
    expect(await resolveRedirect('/start/installation/')).toEqual({
      to: '/docs/start/installation',
      status: 301,
    })
    expect(await resolveRedirect('/guides/widgets')).toEqual({
      to: '/docs/guides/widgets',
      status: 301,
    })
    expect(await resolveRedirect('/guides/theming/')).toBeNull()
  })

  it('serves each page at its Starlight path under /docs', async () => {
    useTempStore({ seed: true })
    await seedContent({ force: true })
    const page = cms.collections.page
    for (const [id, doc] of Object.entries(seedDocuments.page!)) {
      const slug = String(doc.slug)
      expect(documentPath(page, doc, id)).toBe(
        slug === '/' ? '/docs' : `/docs${slug}`,
      )
    }
    const found = await getAs(publicContext(), {
      collection: 'page',
      locator: 'start/installation',
    })
    expect(found).toMatchObject({ id: 'start-installation' })
    expect(
      await getAs(publicContext(), { collection: 'page', locator: '/' }),
    ).toMatchObject({ id: 'home' })
    // Drafts keep their locator but stay out of public reads.
    expect(
      await getAs(publicContext(), {
        collection: 'page',
        locator: 'guides/theming',
      }),
    ).toBeNull()
    for (const redirect of Object.values(seedDocuments.redirect!)) {
      const target = String(redirect.to).replace(/^\/docs\/?/, '')
      expect(
        await getAs(publicContext(), { collection: 'page', locator: target }),
        `${String(redirect.from)} → ${String(redirect.to)}`,
      ).not.toBeNull()
    }
  })
})
