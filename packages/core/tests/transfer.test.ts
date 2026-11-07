import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { defineCms } from '../src/index'
import {
  CMS_EXPORT_FORMAT,
  CMS_EXPORT_VERSION,
  backupCms,
  closeStore,
  commitDocument,
  exportContent,
  importContent,
  migrateStorage,
  parseCmsExport,
  saveMedia,
  seedContent,
  storageStatus,
  saveDraft,
  stageWrite,
  reject,
  listPending,
  listAudit,
  createApiKey,
  listApiKeys,
  resolveSession,
  systemContext,
  listRevisionsAs,
  getAs,
} from '../src/server'
import { createSqliteStorage } from '../src/storage'
import type { CmsConfig } from '../src/index'
import { SQL_MIGRATIONS } from '../src/storage/migrations'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function tmp() {
  const d = mkdtempSync(join(tmpdir(), 'tanstack-cms-transfer-'))
  dirs.push(d)
  return d
}

function setup(extra: Partial<CmsConfig> = {}) {
  defineCms({
    dataDir: tmp(),
    collections: [
      {
        name: 'post',
        label: 'Posts',
        titleField: 'title',
        fields: [{ name: 'title', label: 'Title', type: 'text' }],
      },
      {
        name: 'page',
        label: 'Pages',
        titleField: 'title',
        fields: [{ name: 'title', label: 'Title', type: 'text' }],
      },
    ],
    blockTypes: [],
    ...extra,
  })
}

describe('export / import', () => {
  it('reports dangling references as a non-gating integrity report (D14)', async () => {
    setup({
      collections: [
        {
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            {
              name: 'author',
              label: 'Author',
              type: 'relation',
              collection: 'author',
            },
          ],
        },
        {
          name: 'author',
          label: 'Authors',
          titleField: 'name',
          fields: [{ name: 'name', label: 'Name', type: 'text' }],
        },
      ],
    })
    const result = await importContent(
      parseCmsExport({
        format: CMS_EXPORT_FORMAT,
        version: CMS_EXPORT_VERSION,
        documents: [
          {
            collection: 'post',
            id: 'p1',
            doc: { title: 'P1', author: 'ghost', published: true },
          },
        ],
      }),
    )
    // The import succeeds; the bad reference is reported, never refused.
    expect(result.created).toBe(1)
    expect(result.integrity).toEqual([
      {
        collection: 'post',
        id: 'p1',
        kind: 'dangling-reference',
        detail: 'author → author/ghost (not found)',
      },
    ])
  })

  it('reports no integrity issues for a clean import', async () => {
    setup()
    await commitDocument('post', 'a', { title: 'A', published: true })
    const snapshot = await exportContent()
    await closeStore()
    setup()
    const result = await importContent(
      parseCmsExport(JSON.parse(JSON.stringify(snapshot))),
    )
    expect(result.integrity).toEqual([])
  })

  it('round-trips documents and revisions into a fresh store', async () => {
    setup()
    await commitDocument('post', 'a', { title: 'A1', published: true })
    await commitDocument('post', 'a', { title: 'A2', published: true })
    await commitDocument('page', 'home', { title: 'Home', published: false })
    const snapshot = await exportContent({ revisions: true })
    expect(snapshot.documents.map((d) => `${d.collection}/${d.id}`)).toEqual([
      'post/a',
      'page/home',
    ])
    expect(snapshot.revisions?.filter((r) => r.docId === 'a')).toHaveLength(2)

    await closeStore()
    setup()
    const result = await importContent(
      parseCmsExport(JSON.parse(JSON.stringify(snapshot))),
    )
    expect(result).toMatchObject({ created: 2, updated: 0, revisions: 3 })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'a',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('A2')
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'a',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?._revision,
    ).toBe(2)
    expect(
      (await listRevisionsAs(systemContext('test'), 'post', 'a')).map(
        (r) => r.revision,
      ),
    ).toEqual([2, 1])
  })

  it('skip-existing keeps stored documents; replace deletes missing ones', async () => {
    setup()
    await commitDocument('post', 'a', { title: 'Stored', published: true })
    await commitDocument('post', 'b', { title: 'B', published: true })
    const file = parseCmsExport({
      format: 'tanstack-cms-export',
      version: 1,
      exportedAt: new Date().toISOString(),
      documents: [{ collection: 'post', id: 'a', doc: { title: 'From file' } }],
    })
    const skip = await importContent(file, { mode: 'skip-existing' })
    expect(skip).toMatchObject({ skipped: 1, created: 0 })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'a',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Stored')

    const replace = await importContent(file, { mode: 'replace' })
    expect(replace).toMatchObject({ updated: 1, deleted: 1 })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'a',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('From file')
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'a',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?._revision,
    ).toBe(2)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'b',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
  })

  it('replace deletes every missing document past the first page', { timeout: 20000 }, async () => {
    setup()
    const many = parseCmsExport({
      format: 'tanstack-cms-export',
      version: 1,
      exportedAt: new Date().toISOString(),
      documents: Array.from({ length: 1201 }, (_, i) => ({
        collection: 'post',
        id: `p${String(i).padStart(4, '0')}`,
        doc: { title: `P${i}` },
      })),
    })
    await importContent(many)
    const keepOne = parseCmsExport({
      format: 'tanstack-cms-export',
      version: 1,
      exportedAt: new Date().toISOString(),
      documents: [{ collection: 'post', id: 'p0600', doc: { title: 'Kept' } }],
    })
    const result = await importContent(keepOne, { mode: 'replace' })
    expect(result).toMatchObject({ updated: 1, deleted: 1200 })
    const left = await exportContent()
    expect(left.documents.map((d) => d.id)).toEqual(['p0600'])
  })

  it('rejects files that are not CMS exports or name unknown collections', async () => {
    setup()
    expect(() => parseCmsExport({ documents: [] })).toThrow(/Not a TanStack/)
    await expect(
      importContent(
        parseCmsExport({
          format: 'tanstack-cms-export',
          version: 1,
          exportedAt: '',
          documents: [{ collection: 'nope', id: 'x', doc: {} }],
        }),
      ),
    ).rejects.toThrow(/unknown collection "nope"/)
  })
})

describe('seed, migrate, backup', () => {
  it('restores JSON fallback backups with drafts, proposals, audit and API keys', async () => {
    const storage = createSqliteStorage({ path: ':memory:' })
    setup({ storage: { ...storage, backup: undefined } })
    await commitDocument('post', 'live', { title: 'Live', published: true })
    await saveDraft('post', 'live', {
      title: 'Unpublished draft',
      published: true,
    })
    await stageWrite({
      collection: 'page',
      docId: 'new',
      type: 'create',
      doc: { title: 'Proposal' },
      actor: 'agent',
    })
    const rejected = await stageWrite({
      collection: 'post',
      docId: 'rejected',
      type: 'create',
      doc: { title: 'Rejected' },
      actor: 'agent',
    })
    await reject(rejected.id)
    const { key } = await createApiKey({ name: 'Agent', role: 'author' })
    const backup = await backupCms(join(tmp(), 'fallback'))
    expect(backup.database).toMatch(/content\.json$/)
    const snapshot = parseCmsExport(
      JSON.parse(readFileSync(backup.database, 'utf8')),
    )
    expect(snapshot.workflow?.pending).toHaveLength(2)
    await closeStore()
    setup()
    await importContent(snapshot)
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'live',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Live')
    expect(
      (await listPending()).map((pending) => pending.source).sort(),
    ).toEqual(['agent', 'draft'])
    // The direct commit, the stages, the rejection and the API-key creation
    // survive a backup/restore round-trip; the restore audits its own import.
    expect(
      (await listAudit())
        .map((entry) => `${entry.action ?? '-'} ${entry.decision ?? '-'}`)
        .sort(),
    ).toEqual([
      'apikey.create -',
      'draft transitioned',
      'edit approved',
      'import approved',
      'reject rejected',
      'submit transitioned',
      'submit transitioned',
    ])
    expect(await listApiKeys()).toHaveLength(1)
    expect(
      (
        await resolveSession(
          new Request('http://localhost', {
            headers: { authorization: `Bearer ${key}` },
          }),
        )
      ).role,
    ).toBe('author')
    await expect(importContent(snapshot)).rejects.toThrow(/fresh store/)
  })

  it('seeds once, and force re-applies seed documents', async () => {
    setup({
      seed: {
        documents: { post: { hello: { title: 'Hello', published: true } } },
      },
    })
    await commitDocument('post', 'hello', { title: 'Edited', published: true })
    expect(await seedContent()).toEqual({ seeded: 0, skipped: true })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'hello',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Edited')
    expect(await seedContent({ force: true })).toEqual({
      seeded: 1,
      skipped: false,
    })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'hello',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Hello')
  })

  // Postgres-only (D12): asserts the SQLite migration ladder versions.
  it.skip('reports and applies schema migrations', async () => {
    setup()
    const before = await storageStatus()
    expect(before).toMatchObject({ storage: 'sqlite', current: 0 })
    const migrated = await migrateStorage()
    expect(migrated.current).toBe(migrated.latest)
    expect(migrated.applied).toEqual(SQL_MIGRATIONS.map((m) => m.version))
    expect((await migrateStorage()).applied).toEqual([])
  })

  // Postgres-only (D12): asserts a SQLite VACUUM-INTO backup file.
  it.skip('backs up the database file and media bytes', async () => {
    setup()
    await commitDocument('post', 'a', { title: 'A', published: true })
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
      0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
    ])
    const media = await saveMedia(png, { filename: 'dot.png' })
    const out = join(tmp(), 'backup')
    const result = await backupCms(out)
    expect(result.media).toBe(1)
    expect(result.database.endsWith('database.sqlite')).toBe(true)
    const db = new DatabaseSync(result.database)
    const row = db
      .prepare(`SELECT count(*) AS n FROM documents WHERE id = 'a'`)
      .get() as { n: number }
    db.close()
    expect(row.n).toBe(1)
    expect(existsSync(join(out, 'media', `${media.id}.png`))).toBe(true)
    const manifest = JSON.parse(
      readFileSync(join(out, 'manifest.json'), 'utf8'),
    ) as { storage: string; mediaFiles: number }
    expect(manifest).toMatchObject({ storage: 'sqlite', mediaFiles: 1 })
  })

  it('skips read-only collections in seedContent, importContent, and migrateStorage', async () => {
    const docsDir = tmp()
    const { createMarkdownStorage } = await import('../src/storage')
    setup({
      collections: [
        {
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: [
            { name: 'title', label: 'Title', type: 'text', index: true },
          ],
        },
        {
          name: 'docs',
          label: 'Docs',
          titleField: 'title',
          storage: createMarkdownStorage({ dir: docsDir }),
          fields: [
            { name: 'title', label: 'Title', type: 'text', index: true },
            { name: 'body', label: 'Body', type: 'markdown' },
          ],
        },
      ],
      seed: {
        documents: {
          post: { p1: { title: 'Seeded Post', published: true } },
          docs: { d1: { title: 'Read-only Doc', body: 'Ignored' } },
        },
      },
    })

    expect(await seedContent()).toEqual({ seeded: 0, skipped: true })
    expect(await seedContent({ force: true })).toEqual({
      seeded: 1,
      skipped: false,
    })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'p1',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Seeded Post')

    const imported = await importContent(
      parseCmsExport({
        format: 'tanstack-cms-export',
        version: 1,
        exportedAt: new Date().toISOString(),
        documents: [
          { collection: 'post', id: 'p2', doc: { title: 'Imported Post' } },
          { collection: 'docs', id: 'd2', doc: { title: 'Read-only Import' } },
        ],
      }),
      { mode: 'replace' },
    )
    expect(imported).toMatchObject({
      created: 1,
      skipped: 1,
      deleted: 1,
    })

    const migrated = await migrateStorage()
    expect(migrated.storage).toBe('composite')
  })
})
