import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defineCms, emptyDoc, schemaIssues } from '../src/index'
import { closeStore, commitDocument } from '../src/server'
import type { Collection, Doc } from '../src/index'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const offer: Collection = {
  name: 'offer',
  label: 'Offers',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text', required: true, max: 12 },
    { name: 'handle', label: 'Handle', type: 'slug', required: true },
    { name: 'contact', label: 'Contact', type: 'email' },
    { name: 'brand', label: 'Brand', type: 'color' },
    { name: 'seats', label: 'Seats', type: 'number', min: 1, max: 5 },
    {
      name: 'kind',
      label: 'Kind',
      type: 'select',
      options: ['internal', 'external'],
      required: true,
    },
    {
      name: 'href',
      label: 'Link',
      type: 'url',
      required: true,
      showWhen: { field: 'kind', equals: 'external' },
    },
    {
      name: 'tags',
      label: 'Tags',
      type: 'multiselect',
      options: ['a', 'b', 'c'],
      max: 2,
    },
    {
      name: 'cta',
      label: 'CTA',
      type: 'group',
      fields: [
        { name: 'style', label: 'Style', type: 'text' },
        {
          name: 'variant',
          label: 'Variant',
          type: 'text',
          required: true,
          showWhen: { field: 'style', equals: 'button' },
        },
      ],
    },
    {
      name: 'code',
      label: 'Code',
      type: 'text',
      validate: (v) => (v === 'nope' ? 'Not that code' : undefined),
    },
  ],
}

function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-validation-'))
  dirs.push(dataDir)
  defineCms({ dataDir, collections: [offer], blockTypes: [] })
}

const valid: Doc = {
  ...emptyDoc(offer),
  title: 'Spring',
  handle: 'spring',
  kind: 'internal',
  seats: 2,
}

async function serverIssues(id: string, doc: Doc) {
  try {
    await commitDocument('offer', id, doc)
    return []
  } catch (e) {
    const err = e as {
      code: string
      details: Array<{ path: Array<string>; message: string }>
    }
    expect(err.code).toBe('VALIDATION_FAILED')
    return err.details
  }
}

describe('schemaIssues', () => {
  it('accepts a valid document', () => {
    setup()
    expect(schemaIssues(offer, valid)).toEqual([])
  })

  it('reports the server messages for the built-in rules', () => {
    setup()
    expect(
      schemaIssues(offer, {
        ...valid,
        title: '',
        contact: 'nobody',
        brand: 'blue',
        seats: 9,
        tags: ['a', 'b', 'c'],
      }),
    ).toEqual([
      { path: ['title'], message: 'Title is required' },
      { path: ['contact'], message: 'Enter a valid email address' },
      { path: ['brand'], message: 'Enter a hex color like #1d4ed8' },
      { path: ['seats'], message: 'Too big: expected number to be <=5' },
      { path: ['tags'], message: 'Too big: expected array to have <=2 items' },
    ])
  })

  it('fills derived fields first, as the server does', () => {
    setup()
    expect(schemaIssues(offer, { ...valid, handle: '' })).toEqual([])
    expect(schemaIssues(offer, { ...valid, title: '', handle: '' })).toEqual([
      { path: ['title'], message: 'Title is required' },
      { path: ['handle'], message: 'Handle is required' },
    ])
  })

  it('checks required on visible conditional fields only', () => {
    setup()
    expect(schemaIssues(offer, { ...valid, href: '' })).toEqual([])
    expect(schemaIssues(offer, { ...valid, kind: 'external' })).toEqual([
      { path: ['href'], message: 'Link is required' },
    ])
    expect(
      schemaIssues(offer, { ...valid, cta: { style: 'button', variant: '' } }),
    ).toEqual([{ path: ['cta', 'variant'], message: 'Variant is required' }])
  })

  it('leaves custom validate to the server', () => {
    setup()
    expect(schemaIssues(offer, { ...valid, code: 'nope' })).toEqual([])
  })

  it('agrees with a server write', async () => {
    setup()
    const cases: Array<Doc> = [
      valid,
      { ...valid, title: '' },
      { ...valid, title: 'A title far too long' },
      { ...valid, handle: 'Not A Slug' },
      { ...valid, handle: '', title: 'Derived Handle' },
      { ...valid, contact: 'x@' },
      { ...valid, seats: 0 },
      { ...valid, kind: 'other' },
      { ...valid, tags: ['a', 'z'] },
      { ...valid, kind: 'external', href: '' },
      { ...valid, kind: 'external', href: 'https://example.com' },
      { ...valid, kind: 'external', href: 'ftp://example.com' },
      { ...valid, cta: { style: 'button', variant: '' } },
      { ...valid, cta: { style: 'plain', variant: '' } },
    ]
    for (const [i, doc] of cases.entries()) {
      const server = await serverIssues(`o${i}`, doc)
      expect(schemaIssues(offer, doc), JSON.stringify(doc)).toEqual(
        server.map(({ path, message }) => ({ path, message })),
      )
    }
  })
})
