/**
 * Migration parity: the migrated content (`seed-data.ts`) against the WXR
 * export in ../../wordpress-before/export.wxr.xml, loaded through the real
 * engine.
 *
 * Expected numbers come from export.wxr.xml's `<item>`s: 1 `page` (about,
 * publish), 5 `post`s (4 publish, winter-cover-crops is draft), and 2
 * `attachment`s, which are not documents — they resolve into the `hero` of
 * the two posts whose `_thumbnail_id` points at them. Every published item
 * with a pretty permalink gets a redirect: 1 page + 4 posts = 5.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defineCms, schemaFor } from '@tanstack/cms-core'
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
  page: { total: 1, published: 1 },
  post: { total: 5, published: 4 },
  redirect: { total: 5 },
}
const TOTAL = 1 + 5 + 5

const tempDirs: Array<string> = []

/** Register the app's config against a fresh temp data dir. */
function useTempStore(options: { seed: boolean }) {
  const dir = mkdtempSync(join(tmpdir(), 'wordpress-after-parity-'))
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

afterEach(async () => {
  await closeStore()
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('wordpress → tanstack cms parity', () => {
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

  it('per-collection counts and publish state match the WXR export', () => {
    expect(Object.keys(seedDocuments).sort()).toEqual([
      'page',
      'post',
      'redirect',
    ])
    for (const name of ['page', 'post'] as const) {
      const docs = Object.values(seedDocuments[name]!)
      expect(docs).toHaveLength(EXPECTED[name].total)
      expect(docs.filter((d) => d.published === true)).toHaveLength(
        EXPECTED[name].published,
      )
    }
    expect(Object.keys(seedDocuments.redirect!)).toHaveLength(
      EXPECTED.redirect.total,
    )
    // both attachments resolved into featured images
    const heroes = Object.values(seedDocuments.post!).filter((d) => d.hero)
    expect(heroes).toHaveLength(2)
  })

  it('key fields survive: titles, slugs, authors, taxonomies, Gutenberg → markdown', () => {
    expect(seedDocuments.post!['starting-a-garden-journal']).toMatchObject({
      title: 'Starting a Garden Journal',
      slug: '/starting-a-garden-journal',
      author: 'Rowan Fields',
      categories: ['growing'],
      tags: ['beginner'],
      hero: expect.stringMatching(/^https:\/\//),
      published: true,
    })
    expect(seedDocuments.post!['tomatoes-field-guide']).toMatchObject({
      author: 'Mina Alvarez',
      categories: ['growing'],
      tags: ['tomatoes'],
    })
    expect(seedDocuments.post!['winter-cover-crops']).toMatchObject({
      title: 'Winter Cover Crops (notes)',
      published: false,
    })
    // Gutenberg list + code blocks → markdown
    const composting = String(seedDocuments.post!['composting-basics']!.body)
    expect(composting).toContain('```\nbrowns : greens = 3 : 1')
    expect(composting).toContain('1. Turn it every couple of weeks')
    expect(composting).not.toContain('<!-- wp:')
    // Classic-editor HTML (no block comments) → markdown
    const raisedBeds = String(seedDocuments.post!['raised-beds']!.body)
    expect(raisedBeds).toContain('written in the **classic editor**')
    expect(raisedBeds).toContain('### The three reasons')
    expect(raisedBeds).toContain('- Drainage: the soil never sits waterlogged.')
    expect(seedDocuments.page!.about).toMatchObject({
      title: 'About The Garden Path',
      slug: '/about',
    })
  })

  it('loads through the engine as the defineCms seed', async () => {
    useTempStore({ seed: true })
    const { seeded } = await seedContent({ force: true })
    expect(seeded).toBe(TOTAL)
    expect(
      (
        await listAs(systemContext('test'), {
          collection: 'post',
        })
      ).total,
    ).toBe(5)
    expect((await listAs(publicContext(), { collection: 'post' })).total).toBe(
      4,
    )
    expect(
      (
        await listAs(systemContext('test'), {
          collection: 'post',
          where: { categories: 'growing' },
        })
      ).total,
    ).toBe(3)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'page',
          id: 'about',
        })
      )?.doc,
    ).toMatchObject({
      title: 'About The Garden Path',
    })
  })

  it('imports as a CMS export and old permalinks redirect', async () => {
    useTempStore({ seed: false })
    const data = parseCmsExport(JSON.parse(JSON.stringify(asCmsExport())))
    const result = await importContent(data)
    expect(result.created).toBe(TOTAL)
    expect(await resolveRedirect('/starting-a-garden-journal/')).toEqual({
      to: '/post/starting-a-garden-journal',
      status: 301,
    })
    expect(await resolveRedirect('/about')).toEqual({
      to: '/p/about',
      status: 301,
    })
    expect(await resolveRedirect('/winter-cover-crops')).toBeNull()
  })
})
