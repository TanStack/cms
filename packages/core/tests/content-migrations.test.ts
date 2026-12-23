import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CmsError,
  defineCms,
  defineCollection,
  redirectsCollection,
} from '../src/index'
import {
  approve,
  closeStore,
  commitDocument,
  contentMigrationStatus,
  listPending,
  migrateContent,
  restoreRevision,
  saveDraft,
  systemContext,
  listRevisionsAs,
  getAs,
  runScheduledPublishing,
  deleteDocument,
  scheduleDocument,
} from '../src/server'
import { getStorage } from '../src/server/storage'
import type { Collection, ContentMigration } from '../src/index'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const v0: Collection = {
  name: 'note',
  label: 'Notes',
  titleField: 'headline',
  fields: [{ name: 'headline', label: 'Headline', type: 'text' }],
}

const renameHeadline: ContentMigration = {
  version: 1,
  description: 'headline -> title',
  up: ({ headline, ...doc }) => ({ ...doc, title: headline }),
}

const addTags: ContentMigration = {
  version: 2,
  up: (doc) => ({ ...doc, tags: [] }),
}

function v1(migrations: Array<ContentMigration>): Collection {
  return {
    name: 'note',
    label: 'Notes',
    titleField: 'title',
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true },
      { name: 'tags', label: 'Tags', type: 'multiselect', options: ['a'] },
    ],
    migrations,
  }
}

/** Write `ids` under the v0 schema, then reopen the store with `next`. */
async function seedThenUpgrade(next: Collection, ids = ['n1', 'n2']) {
  const dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-content-mig-'))
  dirs.push(dataDir)
  defineCms({ dataDir, collections: [v0], blockTypes: [] })
  for (const id of ids) {
    await commitDocument('note', id, {
      headline: `Note ${id}`,
      published: true,
    })
  }
  await closeStore()
  defineCms({ dataDir, collections: [next], blockTypes: [] })
}

async function rawDoc(id: string) {
  const storage = await getStorage()
  return (await storage.getDocument('note', id))?.doc
}

describe('content migrations', () => {
  it('preserves migrated translation keys while purging a translation', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-content-mig-'))
    dirs.push(dataDir)
    defineCms({ dataDir, collections: [v0], blockTypes: [] })
    await commitDocument('note', 'en', {
      headline: 'English',
      published: true,
      translations: { fr: 'fr', de: 'de' },
    })
    await commitDocument('note', 'fr', {
      headline: 'French',
      published: true,
      translationOf: 'en',
    })
    await commitDocument('note', 'de', {
      headline: 'German',
      published: true,
      translationOf: 'en',
    })
    await closeStore()
    const observed: Array<unknown> = []
    const next: Collection = {
      ...v0,
      migrations: [
        {
          version: 1,
          up: (doc) => {
            const translations = doc.translations
            if (
              !translations ||
              typeof translations !== 'object' ||
              Array.isArray(translations)
            )
              return doc
            const { fr, de } = translations as Record<string, string>
            return { ...doc, translations: { 'fr-FR': fr, 'de-DE': de } }
          },
        },
      ],
      hooks: {
        beforeCommit: ({ id, after }) => {
          if (id === 'en') observed.push(after?.translations)
        },
      },
    }
    defineCms({ dataDir, collections: [next], blockTypes: [] })
    await deleteDocument('note', 'fr', { purge: true, force: true })
    expect((await rawDoc('en'))?.translations).toEqual({ 'de-DE': 'de' })
    expect(observed).toEqual([{ 'de-DE': 'de' }])
  })

  it('upgrades older documents on read without writing', async () => {
    await seedThenUpgrade(v1([addTags, renameHeadline]))
    const doc =
      (
        await getAs(systemContext('test'), {
          collection: 'note',
          id: 'n1',
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    expect(doc).toMatchObject({
      title: 'Note n1',
      tags: [],
      _contentVersion: 2,
    })
    expect(doc).not.toHaveProperty('headline')
    expect(await rawDoc('n1')).toMatchObject({ headline: 'Note n1' })
  })

  it('persists upgrades with migrate and reports status', async () => {
    await seedThenUpgrade(v1([renameHeadline, addTags]))
    const [before] = await contentMigrationStatus()
    expect(before).toMatchObject({
      collection: 'note',
      current: 0,
      latest: 2,
      stale: 2,
    })
    expect(before?.pending.map((m) => m.version)).toEqual([1, 2])

    const dry = await migrateContent({ dryRun: true })
    expect(dry).toEqual([
      { collection: 'note', from: 0, to: 2, documents: 2, pending: 0 },
    ])
    expect(await rawDoc('n1')).toHaveProperty('headline')

    const revision = (await rawDoc('n1'))?._revision
    expect(await migrateContent()).toEqual(dry)
    expect(await rawDoc('n1')).toMatchObject({
      title: 'Note n1',
      _contentVersion: 2,
      _revision: revision,
    })
    const [after] = await contentMigrationStatus()
    expect(after).toMatchObject({ current: 2, stale: 0, pending: [] })
    expect(await migrateContent()).toEqual([
      { collection: 'note', from: 2, to: 2, documents: 0, pending: 0 },
    ])
  })

  it('rolls back a collection when a result fails validation', async () => {
    const broken: ContentMigration = {
      version: 1,
      up: ({ headline: _h, ...doc }) => doc,
    }
    await seedThenUpgrade(v1([broken]))
    await expect(migrateContent()).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    })
    expect(await rawDoc('n1')).toHaveProperty('headline')
    expect((await contentMigrationStatus())[0]?.current).toBe(0)
  })

  it('stamps new writes and upgrades stale incoming documents', async () => {
    await seedThenUpgrade(v1([renameHeadline]))
    await commitDocument('note', 'n3', { title: 'Fresh' })
    expect(await rawDoc('n3')).toMatchObject({ _contentVersion: 1 })

    await commitDocument('note', 'n4', {
      headline: 'Old client',
      _contentVersion: 0,
    })
    expect(await rawDoc('n4')).toMatchObject({
      title: 'Old client',
      _contentVersion: 1,
    })
  })

  it('passes current-schema before and after values to hooks for scheduled writes', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-content-mig-'))
    dirs.push(dataDir)
    defineCms({ dataDir, collections: [v0], blockTypes: [] })
    await commitDocument('note', 'scheduled', {
      headline: 'Legacy note',
      published: false,
    })
    await scheduleDocument('note', 'scheduled', '2099-01-01T00:00:00.000Z')
    await closeStore()

    const observed: Array<{ before: unknown; after: unknown }> = []
    defineCms({
      dataDir,
      collections: [
        {
          ...v1([renameHeadline]),
          hooks: {
            beforeCommit: ({ before, after }) => {
              observed.push({ before, after })
            },
          },
        },
      ],
      blockTypes: [],
    })
    const storage = await getStorage()
    expect(
      await storage.findDueScheduled('2099-01-02T00:00:00.000Z'),
    ).toContainEqual(expect.objectContaining({ id: 'scheduled' }))
    const published = await runScheduledPublishing('2099-01-02T00:00:00.000Z')

    expect(published).toContainEqual(
      expect.objectContaining({ id: 'scheduled' }),
    )
    expect(observed).toHaveLength(1)
    expect(observed[0]?.before).toMatchObject({ title: 'Legacy note' })
    expect(observed[0]?.after).toMatchObject({ title: 'Legacy note' })
    expect(observed[0]?.before).not.toHaveProperty('headline')
    expect(observed[0]?.after).not.toHaveProperty('headline')
  })

  it('purges a legacy document without invoking migrations when no guard is configured', async () => {
    const brokenMigration: ContentMigration = {
      version: 1,
      up: () => {
        throw new Error('This legacy shape cannot be upgraded.')
      },
    }
    await seedThenUpgrade(v1([brokenMigration]), ['legacy'])

    await expect(
      deleteDocument('note', 'legacy', { purge: true }),
    ).resolves.toBe(true)
    expect(await rawDoc('legacy')).toBeUndefined()
  })

  it('passes upgraded redirect candidates to beforeCommit during a URL move', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-content-mig-'))
    dirs.push(dataDir)
    const post = defineCollection({
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      path: (doc) =>
        typeof doc.slug === 'string' ? `/posts/${doc.slug}` : null,
      fields: [
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'slug', label: 'Slug', type: 'slug' },
      ],
    })
    const baseRedirects = redirectsCollection()
    defineCms({
      dataDir,
      collections: [
        post,
        {
          ...baseRedirects,
          fields: [
            ...baseRedirects.fields,
            { name: 'oldLabel', label: 'Old label', type: 'text' },
          ],
        },
      ],
      blockTypes: [],
    })
    await commitDocument('post', 'article', {
      title: 'Article',
      slug: 'old',
      published: true,
    })
    await commitDocument('redirect', 'prior-route', {
      from: '/prior-route',
      to: '/posts/old',
      oldLabel: 'Preserved label',
    })
    await closeStore()

    const observed: Array<{ before: unknown; after: unknown }> = []
    defineCms({
      dataDir,
      collections: [
        post,
        {
          ...baseRedirects,
          fields: [
            ...baseRedirects.fields,
            { name: 'label', label: 'Label', type: 'text' },
          ],
          migrations: [
            {
              version: 1,
              up: ({ oldLabel, ...doc }) => ({ ...doc, label: oldLabel }),
            },
          ],
          hooks: {
            beforeCommit: ({ id, before, after }) => {
              if (id !== 'prior-route') return
              observed.push({ before: before?.label, after: after?.label })
              if (
                before?.label !== 'Preserved label' ||
                after?.label !== 'Preserved label'
              ) {
                throw new CmsError(
                  'The redirect label changed unexpectedly.',
                  'VALIDATION_FAILED',
                )
              }
            },
          },
        },
      ],
      blockTypes: [],
    })

    await expect(
      commitDocument('post', 'article', {
        title: 'Article',
        slug: 'new',
        published: true,
      }),
    ).resolves.toMatchObject({ slug: 'new' })
    expect(observed).toEqual([
      { before: 'Preserved label', after: 'Preserved label' },
    ])
    expect(
      await (await getStorage()).getDocument('redirect', 'prior-route'),
    ).toMatchObject({
      doc: { to: '/posts/new', label: 'Preserved label' },
    })
  })

  it('upgrades an old revision when it is restored', async () => {
    await seedThenUpgrade(v1([renameHeadline]))
    await commitDocument('note', 'n1', { title: 'Edited' })
    const [first] = await listRevisionsAs(
      systemContext('test'),
      'note',
      'n1',
    ).then((r) => r.sort((a, b) => a.revision - b.revision))
    expect(first?.doc).toHaveProperty('headline')
    await restoreRevision('note', 'n1', first!.revision)
    expect(await rawDoc('n1')).toMatchObject({
      title: 'Note n1',
      _contentVersion: 1,
    })
  })

  it('upgrades pending changes on migrate and on approve', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-content-mig-'))
    dirs.push(dataDir)
    defineCms({ dataDir, collections: [v0], blockTypes: [] })
    await commitDocument('note', 'n1', { headline: 'Live', published: true })
    await saveDraft('note', 'n1', { headline: 'Draft' })
    await closeStore()
    defineCms({
      dataDir,
      collections: [v1([renameHeadline])],
      blockTypes: [],
    })

    const [pending] = await listPending()
    expect(pending?.after).toHaveProperty('headline')
    await approve(pending!.id)
    expect(await rawDoc('n1')).toMatchObject({
      title: 'Draft',
      _contentVersion: 1,
    })

    await saveDraft('note', 'n1', { headline: 'Second', _contentVersion: 0 })
    expect((await listPending())[0]?.after).toMatchObject({
      title: 'Second',
      _contentVersion: 1,
    })
  })

  it('rejects invalid migration lists', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-content-mig-'))
    dirs.push(dataDir)
    defineCms({
      dataDir,
      collections: [v1([renameHeadline, { ...addTags, version: 1 }])],
      blockTypes: [],
    })
    await expect(contentMigrationStatus()).rejects.toThrow(/duplicate/)
  })
})
