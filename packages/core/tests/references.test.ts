import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defineCms } from '../src/index'
import {
  closeStore,
  commitDocument,
  deleteDocument,
  importContent,
  parseCmsExport,
  stageWrite,
  systemContext,
  findReferencesAs,
  queryDocumentSummariesAs,
  getAs,
} from '../src/server'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-refs-'))
  dirs.push(dataDir)
  defineCms({
    dataDir,
    collections: [
      {
        name: 'author',
        label: 'Authors',
        titleField: 'name',
        fields: [{ name: 'name', label: 'Name', type: 'text' }],
      },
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
          {
            name: 'meta',
            label: 'Meta',
            type: 'group',
            fields: [
              {
                name: 'editor',
                label: 'Editor',
                type: 'relation',
                collection: 'author',
              },
            ],
          },
          {
            name: 'credits',
            label: 'Credits',
            type: 'array',
            fields: [
              {
                name: 'people',
                label: 'People',
                type: 'relation',
                collection: 'author',
                many: true,
              },
            ],
          },
          { name: 'body', label: 'Body', type: 'blocks' },
        ],
      },
    ],
    blockTypes: [
      {
        type: 'quote',
        label: 'Quote',
        fields: [
          { name: 'text', label: 'Text', type: 'text' },
          {
            name: 'by',
            label: 'By',
            type: 'relation',
            collection: 'author',
          },
        ],
      },
    ],
  })
}

async function authors(...ids: Array<string>) {
  for (const id of ids) await commitDocument('author', id, { name: id })
}

describe('referential integrity', () => {
  it('finds references inside groups, arrays, and blocks', async () => {
    setup()
    await authors('ann', 'bob', 'cy', 'dee')
    await commitDocument('post', 'p1', {
      title: 'One',
      author: 'ann',
      meta: { editor: 'bob' },
      credits: [{ people: ['cy'] }, { people: ['cy', 'ann'] }],
      body: [{ _type: 'quote', text: 'Hi', by: 'dee' }],
    })

    const fields = async (id: string) =>
      (await findReferencesAs(systemContext('test'), 'author', id))
        .map((r) => r.field)
        .sort()
    expect(await fields('ann')).toEqual(['author', 'credits.1.people'])
    expect(await fields('bob')).toEqual(['meta.editor'])
    expect(await fields('cy')).toEqual(['credits.0.people', 'credits.1.people'])
    expect(await fields('dee')).toEqual(['body.0.by'])

    for (const id of ['bob', 'cy', 'dee']) {
      await expect(deleteDocument('author', id)).rejects.toMatchObject({
        code: 'CONFLICT',
      })
    }
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'author',
          id: 'dee',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).not.toBeNull()
  })

  it('ignores text that merely contains the id', async () => {
    setup()
    await authors('ann')
    await commitDocument('post', 'p1', {
      title: 'ann',
      body: [{ _type: 'quote', text: 'ann' }],
    })
    expect(
      await findReferencesAs(systemContext('test'), 'author', 'ann'),
    ).toEqual([])
    expect(await deleteDocument('author', 'ann')).toBe(true)
  })

  it('finds a nested reference past the substring scan cap', async () => {
    setup()
    await authors('ann')
    await importContent(
      parseCmsExport({
        format: 'tanstack-cms-export',
        version: 1,
        exportedAt: new Date().toISOString(),
        documents: [
          ...Array.from({ length: 1000 }, (_, i) => ({
            collection: 'post',
            id: `a${String(i).padStart(4, '0')}`,
            doc: { title: 'ann' },
          })),
          { collection: 'post', id: 'zz', doc: { meta: { editor: 'ann' } } },
        ],
      }),
    )
    expect(
      (await findReferencesAs(systemContext('test'), 'author', 'ann')).map(
        (r) => r.id,
      ),
    ).toEqual(['zz'])
    await expect(deleteDocument('author', 'ann')).rejects.toMatchObject({
      code: 'CONFLICT',
    })
  })

  it('rejects writes that reference a missing document, at any depth', async () => {
    setup()
    await authors('ann')
    await expect(
      commitDocument('post', 'p1', {
        title: 'One',
        author: 'ghost',
        body: [{ _type: 'quote', text: 'Hi', by: 'nobody' }],
      }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      details: [
        { path: ['author'], message: 'No author document with id "ghost".' },
        {
          path: ['body', '0', 'by'],
          message: 'No author document with id "nobody".',
        },
      ],
    })
    await expect(
      stageWrite({
        collection: 'post',
        docId: 'p2',
        type: 'create',
        doc: { title: 'Two', meta: { editor: 'ghost' } },
        actor: 'mcp',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
  })

  it('accepts a target that is a pending create', async () => {
    setup()
    await stageWrite({
      collection: 'author',
      docId: 'new',
      type: 'create',
      doc: { name: 'New' },
      actor: 'mcp',
    })
    const staged = await stageWrite({
      collection: 'post',
      docId: 'p1',
      type: 'create',
      doc: { title: 'One', author: 'new' },
      actor: 'mcp',
    })
    expect(staged.after.author).toBe('new')
  })
})

describe('relation targets in large collections', () => {
  it('searches past the first 200 and resolves titles by id', async () => {
    setup()
    for (let i = 0; i < 250; i++) {
      await commitDocument('author', `a${i}`, { name: `Writer ${i}` })
    }
    await stageWrite({
      collection: 'author',
      docId: 'pending-one',
      type: 'create',
      doc: { name: 'Writer pending' },
      actor: 'mcp',
    })

    const hit = await queryDocumentSummariesAs(systemContext('test'), {
      collection: 'author',
      search: 'Writer 247',
      limit: 20,
    })
    expect(hit.items.map((i) => i.id)).toContain('a247')

    const byId = await queryDocumentSummariesAs(systemContext('test'), {
      collection: 'author',
      ids: ['a3', 'a249', 'pending-one', 'missing'],
      limit: 500,
    })
    expect(byId.total).toBe(3)
    expect(Object.fromEntries(byId.items.map((i) => [i.id, i.title]))).toEqual({
      a3: 'Writer 3',
      a249: 'Writer 249',
      'pending-one': 'Writer pending',
    })
  })
})
