import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defineCms } from '../src/index'
import { createMarkdownStorage } from '../src/storage'

const dirs: Array<string> = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'cms-md-stubs-'))
  dirs.push(dir)
  const posts = join(dir, 'posts')
  mkdirSync(posts)
  writeFileSync(join(posts, 'alpha.md'), '---\ntitle: Alpha\n---\nAbout cats.')
  writeFileSync(
    join(posts, 'beta.md'),
    '---\ntitle: Beta\n---\nAbout cats too.',
  )
  defineCms({
    collections: {
      post: {
        name: 'post',
        label: 'Posts',
        titleField: 'title',
        fields: [
          { name: 'title', label: 'Title', type: 'text' },
          { name: 'body', label: 'Body', type: 'markdown' },
        ],
      },
    },
    blockTypes: [],
  })
  return createMarkdownStorage({ collections: { post: posts } })
}

describe('createMarkdownStorage read-only surface', () => {
  it('counts filtered files and groups indexed fields and missing values', async () => {
    const s = setup()
    await s.init()
    expect(await s.count?.('post', { search: 'cats' })).toBe(2)
    expect(
      await s.count?.('post', { where: [{ field: 'title', value: 'Alpha' }] }),
    ).toBe(1)
    expect(await s.groupBy?.('post', 'locale')).toEqual([
      { value: 'en', count: 2 },
    ])
    expect(await s.groupBy?.('post', 'missing')).toEqual([
      { value: null, count: 2 },
    ])
    await expect(s.groupBy?.('post', 'invalid-field')).rejects.toThrow(
      'field path',
    )
    await s.close()
  })

  it('answers workflow reads with empty results', async () => {
    const s = setup()
    await s.init()
    expect(await s.findDueScheduled(new Date().toISOString())).toEqual([])
    expect(await s.findDueUnpublish(new Date().toISOString())).toEqual([])
    expect(await s.getPending('x')).toBeNull()
    expect(await s.getPendingFor('post', 'alpha')).toBeNull()
    expect(await s.listPending()).toEqual([])
    expect(await s.listPendingCreates('post')).toEqual([])
    expect(await s.listRevisions('post', 'alpha')).toEqual([])
    expect(await s.maxRevision('post', 'alpha')).toBe(0)
    expect(await s.listAudit()).toEqual([])
    expect(await s.getMedia('m')).toBeNull()
    expect(await s.listMedia({})).toEqual({ items: [], total: 0 })
    expect(await s.getApiKeyByHash?.('h')).toBeNull()
    expect(await s.listApiKeys?.()).toEqual([])
    expect(await s.getMeta('seeded')).toBe('1')
    expect(await s.getMeta('other')).toBeNull()
    await s.setMeta('seeded', '1')
    await s.close()
  })

  it('rejects every write as FORBIDDEN', async () => {
    const s = setup()
    const writes: Array<() => Promise<unknown>> = [
      () => s.putDocument({} as never, {} as never),
      () => s.deleteDocument('post', 'alpha'),
      () => s.putPending({} as never),
      () => s.deletePending('p'),
      () => s.deletePendingFor('post', 'alpha'),
      () => s.insertRevision({} as never),
      () => s.insertAudit({} as never),
      () => s.putMedia({} as never),
      () => s.deleteMedia('m'),
      () => s.putApiKey?.({} as never) ?? Promise.resolve(),
      () => s.setMeta('other', 'x'),
    ]
    for (const write of writes) {
      await expect(write()).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }
  })

  it('finds documents containing a needle, up to a limit', async () => {
    const s = setup()
    await s.init()
    expect(await s.findDocumentsContaining('')).toEqual([])
    const all = await s.findDocumentsContaining('cats')
    expect(all.map((r) => r.id).sort()).toEqual(['alpha', 'beta'])
    expect(await s.findDocumentsContaining('cats', 1)).toHaveLength(1)
    expect(await s.findDocumentsContaining('dogs')).toEqual([])
    const viaTx = await s.transaction((tx) =>
      tx.getDocuments('post', ['alpha']),
    )
    expect(viaTx.map((r) => r.id)).toEqual(['alpha'])
  })
})
