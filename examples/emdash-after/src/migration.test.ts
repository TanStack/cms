/**
 * Migration parity: the migrated content (`seed-data.ts`) against the EmDash
 * source in ../../emdash-before, loaded through the real engine.
 *
 * Expected numbers come from emdash-before/seed/seed.json: `content.pages` has
 * 1 entry (about), `content.posts` has 8 (7 `published`, `work-in-progress` is
 * `draft`), and `bylines` has 2 (emdash-editorial, guest-contributor), which
 * become the `author` collection.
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
  seedContent,
  publicContext,
  systemContext,
  queryDocumentsAs,
  readDocumentAs,
  readDocumentBySlugAs,
} from '@tanstack/cms-core/server'
import { cms } from './cms.config'
import { seedDocuments } from './seed-data'

const EXPECTED = {
  page: { total: 1, published: 1 },
  post: { total: 8, published: 7 },
  author: { total: 2 },
}
const TOTAL = 1 + 8 + 2

const tempDirs: Array<string> = []

/** Register the app's config against a fresh temp data dir. */
function useTempStore(options: { seed: boolean }) {
  const dir = mkdtempSync(join(tmpdir(), 'emdash-after-parity-'))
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

describe('emdash → tanstack cms parity', () => {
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

  it('per-collection counts and publish state match seed.json', () => {
    expect(Object.keys(seedDocuments).sort()).toEqual([
      'author',
      'page',
      'post',
    ])
    expect(Object.keys(seedDocuments.author!)).toHaveLength(
      EXPECTED.author.total,
    )
    for (const name of ['page', 'post'] as const) {
      const docs = Object.values(seedDocuments[name]!)
      expect(docs).toHaveLength(EXPECTED[name].total)
      expect(docs.filter((d) => d.published === true)).toHaveLength(
        EXPECTED[name].published,
      )
    }
  })

  it('key fields survive: titles, slugs, media, taxonomies, bylines, Portable Text', () => {
    const post = seedDocuments.post!['building-for-the-long-term']!
    expect(post).toMatchObject({
      title: 'Building for the Long Term',
      slug: 'building-for-the-long-term',
      hero: expect.stringMatching(/^https:\/\/images\.unsplash\.com\//),
      excerpt:
        'The frameworks will change. The databases will change. What survives is the clarity of your thinking.',
      author: 'EmDash Editorial, Guest Contributor',
      authors: ['emdash-editorial', 'guest-contributor'],
      categories: ['development'],
      tags: ['opinion'],
      published: true,
    })
    // Portable Text h2 block → markdown heading
    expect(post.body).toContain('\n\n## What survives\n\n')
    expect(seedDocuments.post!['the-case-for-static']).toMatchObject({
      tags: ['webdev', 'opinion'],
    })
    expect(seedDocuments.post!['work-in-progress']).toMatchObject({
      title: 'Work in Progress',
      published: false,
    })
    expect(seedDocuments.page!.about).toMatchObject({
      title: 'About',
      slug: 'about',
    })
    expect(seedDocuments.author!['guest-contributor']).toEqual({
      name: 'Guest Contributor',
      slug: 'guest-contributor',
      guest: true,
    })
  })

  it('loads through the engine as the defineCms seed', async () => {
    useTempStore({ seed: true })
    const { seeded } = await seedContent({ force: true })
    expect(seeded).toBe(TOTAL)
    expect(
      (await queryDocumentsAs(systemContext('test'), { collection: 'post' }))
        .total,
    ).toBe(8)
    expect(
      (await queryDocumentsAs(publicContext(), { collection: 'post' })).total,
    ).toBe(7)
    expect(
      (
        await queryDocumentsAs(systemContext('test'), {
          collection: 'post',
          where: { tags: 'opinion' },
        })
      ).total,
    ).toBe(4)
    expect(
      await readDocumentAs(systemContext('test'), 'page', 'about'),
    ).toMatchObject({
      title: 'About',
    })
  })

  it('imports as a CMS export and byline relations resolve', async () => {
    useTempStore({ seed: false })
    const data = parseCmsExport(JSON.parse(JSON.stringify(asCmsExport())))
    const result = await importContent(data)
    expect(result.created).toBe(TOTAL)
    const found = await readDocumentBySlugAs(
      systemContext('test'),
      'post',
      'building-for-the-long-term',
      { populate: true },
    )
    const authors = found?.relations?.authors as Array<{ name: string }>
    expect(authors.map((a) => a.name)).toEqual([
      'EmDash Editorial',
      'Guest Contributor',
    ])
  })
})
