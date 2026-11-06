/**
 * Migration parity: the migrated content (`seed-data.ts`) against the Payload
 * source in ../../payload-before, loaded through the real engine.
 *
 * Expected numbers come from payload-before/src/seed.ts (what the Payload app
 * contains): 2 `pages` (Welcome — published, About us — draft) and 2 `posts`
 * (Hello world — published, SQLite self-hosting — draft). The `users` (1 admin)
 * and `media` (0 uploads) collections are not content and are not migrated.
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
  listAs,
  getAs,
} from '@tanstack/cms-core/server'
import { cms } from './cms.config'
import { seedDocuments } from './seed-data'

const EXPECTED = {
  page: { total: 2, published: 1 },
  post: { total: 2, published: 1 },
}

const tempDirs: Array<string> = []

/** Register the app's config against a fresh temp data dir. */
function useTempStore(options: { seed: boolean }) {
  const dir = mkdtempSync(join(tmpdir(), 'payload-after-parity-'))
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

describe('payload → tanstack cms parity', () => {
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

  it('per-collection counts and publish state match payload-before', () => {
    expect(Object.keys(seedDocuments).sort()).toEqual(['page', 'post'])
    for (const [name, expected] of Object.entries(EXPECTED)) {
      const docs = Object.values(seedDocuments[name] ?? {})
      expect(docs).toHaveLength(expected.total)
      expect(docs.filter((d) => d.published === true)).toHaveLength(
        expected.published,
      )
    }
  })

  it('key fields survive: titles, slugs, blocks, and Lexical → markdown', () => {
    const home = seedDocuments.page!.home!
    expect(home).toMatchObject({ title: 'Welcome', slug: '/', published: true })
    expect(home.blocks).toEqual([
      expect.objectContaining({ _type: 'hero', heading: 'Welcome' }),
      expect.objectContaining({
        _type: 'richText',
        markdown: expect.stringContaining('This is the home page.'),
      }),
    ])
    expect(seedDocuments.page!.about).toMatchObject({
      title: 'About us',
      slug: '/about',
      published: false,
    })
    expect(seedDocuments.post!['hello-world']).toMatchObject({
      title: 'Hello world',
      author: 'Jane',
      published: true,
    })
    // Lexical heading(h2) + paragraph → markdown
    expect(
      seedDocuments.post!['introducing-sqlite-backed-self-hosting-mode']!.body,
    ).toMatch(/^## Why SQLite\n\nA single-file database/)
  })

  it('loads through the engine as the defineCms seed', async () => {
    useTempStore({ seed: true })
    const { seeded } = await seedContent({ force: true })
    expect(seeded).toBe(4)
    for (const [name, expected] of Object.entries(EXPECTED)) {
      expect(
        (
          await listAs(systemContext('test'), {
            collection: name,
          })
        ).total,
      ).toBe(expected.total)
      expect((await listAs(publicContext(), { collection: name })).total).toBe(
        expected.published,
      )
    }
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'page',
          id: 'home',
        })
      )?.doc,
    ).toMatchObject({
      title: 'Welcome',
    })
  })

  it('imports as a CMS export (tanstack-cms import)', async () => {
    useTempStore({ seed: false })
    const data = parseCmsExport(JSON.parse(JSON.stringify(asCmsExport())))
    const result = await importContent(data)
    expect(result.created).toBe(4)
    expect(
      (
        await listAs(systemContext('test'), {
          collection: 'page',
        })
      ).total,
    ).toBe(2)
    expect(
      (
        await listAs(systemContext('test'), {
          collection: 'post',
        })
      ).total,
    ).toBe(2)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'hello-world',
        })
      )?.doc,
    ).toMatchObject({
      title: 'Hello world',
      body: 'There is not much here yet.',
    })
  })
})
