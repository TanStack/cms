import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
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
  stageWrite,
  publicContext,
  systemContext,
  getAs,
  listAs,
  searchAs,
} from '../src/server'
import {
  createD1Driver,
  createD1Storage,
  createMarkdownStorage,
  parseFrontmatter,
  createSqliteStorage,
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
      db.exec('BEGIN')
      try {
        const results = []
        for (const s of statements) results.push(await s.run())
        db.exec('COMMIT')
        return results
      } catch (err) {
        db.exec('ROLLBACK')
        throw err
      }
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
    return createSqliteStorage({ path: join(dir, 'cms.db') })
  },
  { describe, it, expect },
)

runStorageConformance(
  'sqlite (node:sqlite, :memory:)',
  () => createSqliteStorage({ path: ':memory:' }),
  { describe, it, expect },
)

runStorageConformance(
  'Cloudflare D1 (createD1Storage)',
  () => createD1Storage({ binding: () => createMockD1Binding() }),
  { describe, it, expect },
)

describe('createMarkdownStorage & read-only collections', () => {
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

  it('mounts createMarkdownStorage as whole-CMS storage and enforces read-only semantics', async () => {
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
      storage: createMarkdownStorage({ dir }),
      blockTypes: [],
      collections: [
        defineCollection({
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
      ],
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

    const alpha =
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'alpha',
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    expect(alpha).toMatchObject({
      title: 'Alpha Post',
      body: 'Alpha body content',
      published: true,
    })

    const bySlug = await getAs(systemContext('test'), {
      collection: 'post',
      locator: 'alpha-slug',
      staged: false,
      populate: false,
    })
    expect(bySlug?.id).toBe('alpha')

    const published = await listAs(publicContext(), {
      collection: 'post',
      populate: false,
    })
    expect(published.total).toBe(1)
    expect(published.items.map((i) => i.id)).toEqual(['alpha'])

    const sorted = await listAs(systemContext('test'), {
      collection: 'post',
      sort: { field: 'rank', dir: 'asc' },
      populate: false,
    })
    expect(sorted.items.map((i) => i.id)).toEqual(['beta', 'alpha'])

    const searched = await searchAs(systemContext('test'), {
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

  it('supports per-collection createMarkdownStorage alongside writable SQLite collections', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cms-md-hybrid-'))
    dirs.push(dir)
    writeFileSync(
      join(dir, 'getting-started.md'),
      '---\ntitle: Getting Started\n---\nWelcome to the docs.',
    )

    defineCms({
      storage: createSqliteStorage({ path: ':memory:' }),
      blockTypes: [],
      collections: [
        defineCollection({
          name: 'docs',
          label: 'Docs',
          titleField: 'title',
          storage: createMarkdownStorage({ dir }),
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            { name: 'body', label: 'Body', type: 'markdown' },
          ],
        }),
        defineCollection({
          name: 'product',
          label: 'Products',
          titleField: 'name',
          fields: [{ name: 'name', label: 'Name', type: 'text' }],
        }),
      ],
    })

    expect(isCollectionReadOnly('docs')).toBe(true)
    expect(isCollectionReadOnly('product')).toBe(false)

    // Writable collection works normally
    await commitDocument('product', 'anvil', {
      name: 'Acme Anvil',
      published: true,
    })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'product',
            id: 'anvil',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.name,
    ).toBe('Acme Anvil')

    // Read-only markdown collection works and rejects writes
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'docs',
            id: 'getting-started',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Getting Started')
    await expect(
      commitDocument('docs', 'new-doc', { title: 'No', body: 'No' }),
    ).rejects.toThrow(/read-only/i)

    // Cross-collection query merges results across both storage backends
    const all = await searchAs(systemContext('test'), {
      collections: ['docs', 'product'],
    })
    expect(all.total).toBe(2)
    expect(all.items.map((i) => `${i.collection}/${i.id}`)).toEqual([
      'docs/getting-started',
      'product/anvil',
    ])
  })

  it('isolates concurrent async operations with runWithCmsConfig', async () => {
    const cfgA = {
      storage: createSqliteStorage({ path: ':memory:' }),
      theme: { name: 'Site Alpha' },
      blockTypes: [],
      collections: [
        defineCollection({
          name: 'post',
          label: 'Posts A',
          titleField: 'title',
          fields: [{ name: 'title', label: 'Title', type: 'text' }],
        }),
      ],
    }
    const cfgB = {
      storage: createSqliteStorage({ path: ':memory:' }),
      theme: { name: 'Site Beta' },
      blockTypes: [],
      collections: [
        defineCollection({
          name: 'post',
          label: 'Posts B',
          titleField: 'title',
          fields: [{ name: 'title', label: 'Title', type: 'text' }],
        }),
      ],
    }

    const [resA, resB] = await Promise.all([
      runWithCmsConfig(cfgA, async () => {
        await commitDocument('post', '1', {
          title: 'From Alpha',
          published: true,
        })
        return {
          site: getCmsConfig().theme?.name,
          doc:
            (
              await getAs(systemContext('test'), {
                collection: 'post',
                id: '1',
                staged: false,
                populate: false,
              })
            )?.doc ?? null,
        }
      }),
      runWithCmsConfig(cfgB, async () => {
        await commitDocument('post', '1', {
          title: 'From Beta',
          published: true,
        })
        return {
          site: getCmsConfig().theme?.name,
          doc:
            (
              await getAs(systemContext('test'), {
                collection: 'post',
                id: '1',
                staged: false,
                populate: false,
              })
            )?.doc ?? null,
        }
      }),
    ])

    expect(resA.site).toBe('Site Alpha')
    expect(resA.doc?.title).toBe('From Alpha')
    expect(resB.site).toBe('Site Beta')
    expect(resB.doc?.title).toBe('From Beta')
  })

  it('routes pending and audit across writable per-collection adapters and forwards schemaStatus/migrate/backup on composite storage', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cms-composite-'))
    dirs.push(dir)
    const baseDb = join(dir, 'base.db')
    const customDb = join(dir, 'custom.db')

    defineCms({
      storage: createSqliteStorage({ path: baseDb }),
      blockTypes: [],
      collections: [
        defineCollection({
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: [{ name: 'title', label: 'Title', type: 'text' }],
        }),
        defineCollection({
          name: 'auditCol',
          label: 'Custom Stored',
          titleField: 'title',
          storage: createSqliteStorage({ path: customDb }),
          fields: [{ name: 'title', label: 'Title', type: 'text' }],
        }),
      ],
    })

    const {
      approve,
      backupCms,
      getPending,
      listAudit,
      listPending,
      migrateStorage,
      reject,
      storageStatus,
    } = await import('../src/server')

    const statusBefore = await storageStatus()
    expect(statusBefore.storage).toBe('composite')
    expect(typeof statusBefore.latest).toBe('number')

    const migrated = await migrateStorage()
    expect(migrated.current).toBe(migrated.latest)

    // Stage writes on both the base collection and the per-collection adapter
    const pBase = await stageWrite({
      collection: 'post',
      docId: 'p1',
      type: 'create',
      doc: { title: 'Base Post', published: true },
      actor: 'agent',
    })
    const pCustom = await stageWrite({
      collection: 'auditCol',
      docId: 'c1',
      type: 'create',
      doc: { title: 'Custom Doc', published: true },
      actor: 'agent',
    })

    expect((await getPending(pBase.id))?.docId).toBe('p1')
    expect((await getPending(pCustom.id))?.docId).toBe('c1')
    const allPending = await listPending()
    expect(allPending.map((p) => p.id).sort()).toEqual(
      [pBase.id, pCustom.id].sort(),
    )

    // Approve and reject across both adapters
    await approve(pCustom.id)
    await reject(pBase.id)
    expect(await listPending()).toEqual([])
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'auditCol',
            id: 'c1',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Custom Doc')
    const audits = await listAudit()
    expect(
      audits.map((a) => `${a.collection} ${a.action} ${a.decision}`).sort(),
    ).toEqual([
      'auditCol approve approved',
      'auditCol submit transitioned',
      'post reject rejected',
      'post submit transitioned',
    ])

    const backupDir = join(dir, 'backup-out')
    const backup = await backupCms(backupDir)
    expect(backup.database.endsWith('content.json')).toBe(true)
    const exported = JSON.parse(readFileSync(backup.database, 'utf8')) as {
      documents: Array<{ collection: string; id: string }>
    }
    expect(exported.documents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ collection: 'auditCol', id: 'c1' }),
      ]),
    )
  })

  it('sorts createMarkdownStorage documents by _updatedAt and updatedAt', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cms-md-sort-'))
    dirs.push(dir)
    const postsDir = join(dir, 'posts')
    mkdirSync(postsDir, { recursive: true })
    writeFileSync(
      join(postsDir, 'older.md'),
      '---\ntitle: Older\n_updatedAt: 2024-01-01T00:00:00.000Z\npublished: true\n---\nOld body',
    )
    writeFileSync(
      join(postsDir, 'newer.md'),
      '---\ntitle: Newer\n_updatedAt: 2025-06-01T00:00:00.000Z\npublished: true\n---\nNew body',
    )

    defineCms({
      storage: createMarkdownStorage({ dir }),
      blockTypes: [],
      collections: [
        defineCollection({
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            { name: 'body', label: 'Body', type: 'markdown' },
          ],
        }),
      ],
    })

    const desc = await listAs(systemContext('test'), {
      collection: 'post',
      sort: { field: '_updatedAt', dir: 'desc' },
      populate: false,
    })
    expect(desc.items.map((i) => i.id)).toEqual(['newer', 'older'])

    const asc = await listAs(systemContext('test'), {
      collection: 'post',
      sort: { field: '_updatedAt', dir: 'asc' },
      populate: false,
    })
    expect(asc.items.map((i) => i.id)).toEqual(['older', 'newer'])
  })

  it('serializes top-level D1 operations behind active transactions', async () => {
    const events: Array<string> = []
    const baseBinding = createMockD1Binding()
    const adapter = createD1Storage({ binding: () => baseBinding })
    await adapter.init()

    let releaseTx!: () => void
    const txGate = new Promise<void>((resolve) => {
      releaseTx = resolve
    })

    const txPromise = adapter.transaction(async (tx) => {
      events.push('tx:start')
      await txGate
      await tx.setMeta('in_tx', 'yes')
      events.push('tx:end')
    })

    // Give transaction a microtask tick to acquire txLock
    await Promise.resolve()
    const readPromise = adapter.getMeta('in_tx').then((val) => {
      events.push(`read:${String(val)}`)
      return val
    })

    releaseTx()
    const [, readVal] = await Promise.all([txPromise, readPromise])
    expect(readVal).toBe('yes')
    expect(events).toEqual(['tx:start', 'tx:end', 'read:yes'])
    await adapter.close()
  })

  it('imports into D1 as one batch: a failing document leaves nothing behind', async () => {
    const binding = createMockD1Binding()
    defineCms({
      storage: createD1Storage({ binding }),
      blockTypes: [],
      collections: [
        defineCollection({
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            { name: 'slug', label: 'Slug', type: 'slug', unique: true },
          ],
        }),
      ],
    })
    const { importContent, parseCmsExport } = await import('../src/server')
    const file = parseCmsExport({
      format: 'tanstack-cms-export',
      version: 1,
      exportedAt: new Date().toISOString(),
      documents: [
        { collection: 'post', id: 'a', doc: { title: 'A', slug: 'same' } },
        { collection: 'post', id: 'b', doc: { title: 'B', slug: 'same' } },
      ],
    })
    await expect(importContent(file)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    })
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'a',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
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

  it('rolls back every statement in a D1 batch when a later one fails', async () => {
    const driver = createD1Driver({ binding: () => createMockD1Binding() })
    await driver.exec(
      `CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
    )
    await driver.transaction(async (tx) => {
      await tx.run(`INSERT INTO meta (key, value) VALUES ('a', '1')`)
      await tx.run(`INSERT INTO meta (key, value) VALUES ('b', '1')`)
    })
    await expect(
      driver.transaction(async (tx) => {
        await tx.run(`INSERT INTO meta (key, value) VALUES ('c', '1')`)
        await tx.run(`INSERT INTO meta (key, value) VALUES ('a', '2')`)
      }),
    ).rejects.toThrow()
    expect(
      (
        await driver.get<{ value: string }>(
          `SELECT value FROM meta WHERE key = 'a'`,
        )
      )?.value,
    ).toBe('1')
    expect(
      await driver.get(`SELECT value FROM meta WHERE key = 'c'`),
    ).toBeUndefined()
    await driver.close()
  })

  it('declares D1 batch semantics and requires batch support', async () => {
    const binding = createMockD1Binding()
    const adapter = createD1Storage(binding)
    expect(adapter.transactionMode).toBe('batch')
    const { batch: _batch, ...incomplete } = binding
    const driver = createD1Driver(incomplete)
    await expect(driver.transaction(async () => {})).rejects.toMatchObject({
      code: 'NOT_CONFIGURED',
    })
  })

  it('makes D1 read-flush behavior explicit instead of promising callback rollback', async () => {
    const driver = createD1Driver(createMockD1Binding())
    await driver.exec('CREATE TABLE example (value TEXT)')
    await expect(
      driver.transaction(async (tx) => {
        await tx.run('INSERT INTO example VALUES (?)', ['committed batch'])
        await tx.get('SELECT value FROM example')
        throw new Error('failure after flush')
      }),
    ).rejects.toThrow('failure after flush')
    expect(await driver.all('SELECT value FROM example')).toEqual([
      { value: 'committed batch' },
    ])
    await driver.close()
  })
})
