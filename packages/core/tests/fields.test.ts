import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest'
import { z } from 'zod'
import {
  defineCms,
  defineCollection,
  emptyDoc,
  fillDerivedFields,
  schemaFor,
  slugify,
} from '../src/index'
import {
  closeStore,
  commitDocument,
  dbFile,
  queryDocuments,
  readDocument,
  stageWrite,
} from '../src/server'
import type { Collection, InferDoc } from '../src/index'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const product: Collection = {
  name: 'product',
  label: 'Products',
  titleField: 'name',
  fields: [
    { name: 'name', label: 'Name', type: 'text', required: true, max: 40 },
    { name: 'handle', label: 'Handle', type: 'slug', unique: true },
    { name: 'sku', label: 'SKU', type: 'text', index: true, unique: true },
    { name: 'contact', label: 'Contact', type: 'email' },
    { name: 'website', label: 'Website', type: 'url' },
    { name: 'brand', label: 'Brand color', type: 'color' },
    { name: 'body', label: 'Body', type: 'richtext' },
    {
      name: 'price',
      label: 'Price',
      type: 'number',
      min: 0,
      defaultValue: 0,
    },
    {
      name: 'dimensions',
      label: 'Dimensions',
      type: 'group',
      fields: [
        { name: 'width', label: 'Width', type: 'number', defaultValue: 0 },
        { name: 'unit', label: 'Unit', type: 'select', options: ['cm', 'in'] },
      ],
    },
    {
      name: 'variants',
      label: 'Variants',
      type: 'array',
      max: 2,
      fields: [
        { name: 'label', label: 'Label', type: 'text', required: true },
        {
          name: 'code',
          label: 'Code',
          type: 'text',
          validate: (v) =>
            typeof v === 'string' && v !== '' && !/^[A-Z]+$/.test(v)
              ? 'Codes are uppercase letters'
              : undefined,
        },
      ],
    },
    {
      name: 'tagline',
      label: 'Tagline',
      type: 'text',
      validate: z.string().refine((v) => !/lorem/i.test(v), 'No placeholder'),
    },
  ],
}

function setup(extra: Partial<Collection> = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-fields-'))
  dirs.push(dataDir)
  defineCms({
    dataDir,
    collections: { product: { ...product, ...extra } },
    blockTypes: [],
  })
}

const base = { name: 'Lamp', sku: 'L-1', published: true }

async function failure(p: Promise<unknown>) {
  try {
    await p
  } catch (e) {
    return e as { code: string; details: Array<{ path: Array<string> }> }
  }
  throw new Error('expected a validation failure')
}

describe('field types', () => {
  it('infers nested group and array shapes', () => {
    const c = defineCollection({
      name: 'c',
      label: 'C',
      titleField: 'title',
      fields: [
        { name: 'title', label: 'Title', type: 'slug' },
        {
          name: 'seo',
          label: 'SEO',
          type: 'group',
          fields: [{ name: 'noindex', label: 'No index', type: 'boolean' }],
        },
        {
          name: 'links',
          label: 'Links',
          type: 'array',
          fields: [{ name: 'href', label: 'Href', type: 'url' }],
        },
      ],
    })
    type D = InferDoc<typeof c>
    expectTypeOf<D['title']>().toEqualTypeOf<string>()
    expectTypeOf<D['seo']>().toEqualTypeOf<{ noindex: boolean }>()
    expectTypeOf<D['links']>().toEqualTypeOf<Array<{ href: string }>>()
  })

  it('slugify and derived slugs', () => {
    expect(slugify('Héllo, Wörld!  Again')).toBe('hello-world-again')
    expect(slugify('---')).toBe('')
    expect(fillDerivedFields(product, { name: 'Desk Lamp' }).handle).toBe(
      'desk-lamp',
    )
    expect(
      fillDerivedFields(product, { name: 'Desk Lamp', handle: 'keep' }).handle,
    ).toBe('keep')
  })

  it('defaults nested groups and arrays', () => {
    const doc = emptyDoc(product)
    expect(doc.dimensions).toEqual({ width: 0, unit: 'cm' })
    expect(doc.variants).toEqual([])
  })

  it('validates formats, lengths, bounds, and nested fields', () => {
    const schema = schemaFor(product)
    const ok = schema.safeParse({
      ...emptyDoc(product),
      name: 'Lamp',
      handle: 'lamp',
      contact: 'a@b.co',
      website: '/about',
      brand: '#1d4ed8',
      variants: [{ label: 'Small', code: 'S' }],
    })
    expect(ok.success).toBe(true)

    const bad = schema.safeParse({
      ...emptyDoc(product),
      name: '',
      handle: 'Not A Slug',
      contact: 'nope',
      website: 'javascript:alert(1)',
      brand: 'blue',
      price: -1,
      dimensions: { width: 'wide', unit: 'cm' },
      variants: [{ label: 'a' }, { label: 'b' }, { label: 'c' }],
    })
    expect(bad.success).toBe(false)
    const paths = bad.error!.issues.map((i) => i.path.join('.'))
    expect(paths).toEqual(
      expect.arrayContaining([
        'name',
        'handle',
        'contact',
        'website',
        'brand',
        'price',
        'dimensions.width',
        'variants',
      ]),
    )
    expect(
      schema.safeParse({ ...emptyDoc(product), name: 'x'.repeat(41) }).success,
    ).toBe(false)
  })
})

describe('server-side field rules', () => {
  it('generates the slug on save', async () => {
    setup()
    const saved = await commitDocument('product', 'p1', {
      ...base,
      name: 'Floor Lamp',
    })
    expect(saved.handle).toBe('floor-lamp')
  })

  it('runs validate functions and Standard Schemas at any depth', async () => {
    setup()
    const err = await failure(
      commitDocument('product', 'p1', {
        ...base,
        tagline: 'Lorem ipsum',
        variants: [{ label: 'Small', code: 'small' }],
      }),
    )
    expect(err.code).toBe('VALIDATION_FAILED')
    expect(err.details.map((d) => d.path.join('.')).sort()).toEqual([
      'tagline',
      'variants.0.code',
    ])
  })

  it('enforces unique fields on commit, stage, and update', async () => {
    setup()
    await commitDocument('product', 'p1', base)
    // Updating the same document keeps its own value.
    await commitDocument('product', 'p1', { ...base, name: 'Lamp 2' })

    const dup = await failure(
      commitDocument('product', 'p2', { ...base, name: 'Other' }),
    )
    expect(dup.code).toBe('VALIDATION_FAILED')
    expect(dup.details.map((d) => d.path[0]).sort()).toEqual(['sku'])

    await expect(
      stageWrite({
        collection: 'product',
        docId: 'p3',
        type: 'create',
        doc: { name: 'Lamp 2', sku: 'L-3' },
        actor: 'agent',
      }),
    ).rejects.toThrow(/Handle must be unique/)
  })

  it('lets only one of two concurrent writes claim a unique value', async () => {
    setup()
    await commitDocument('product', 'warm', { ...base, sku: 'W-0' })
    const results = await Promise.allSettled([
      commitDocument('product', 'a', {
        name: 'A',
        sku: 'RACE',
        published: true,
      }),
      commitDocument('product', 'b', {
        name: 'B',
        sku: 'RACE',
        published: true,
      }),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find((r) => r.status === 'rejected')
    expect((rejected as PromiseRejectedResult).reason).toMatchObject({
      code: 'VALIDATION_FAILED',
    })
    const { items } = await queryDocuments({
      collection: 'product',
      where: { sku: 'RACE' },
    })
    expect(items).toHaveLength(1)
  })

  it('creates indexes and uses them for scalar equality', async () => {
    setup()
    await commitDocument('product', 'p1', base)
    await commitDocument('product', 'p2', { ...base, name: 'B', sku: 'L-2' })
    const { items } = await queryDocuments({
      collection: 'product',
      where: { sku: 'L-2' },
    })
    expect(items.map((i) => i.id)).toEqual(['p2'])
    await closeStore()

    const db = new DatabaseSync(dbFile())
    const names = (
      db
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'index'`)
        .all() as Array<{ name: string }>
    ).map((r) => r.name)
    expect(names).toEqual(
      expect.arrayContaining(['idx_field_sku', 'idx_field_handle']),
    )
    const plan = db
      .prepare(
        `EXPLAIN QUERY PLAN SELECT id FROM documents d WHERE d.collection IN (?) AND json_extract(d.doc, '$."sku"') = ?`,
      )
      .all('product', 'L-2') as Array<{ detail: string }>
    expect(plan.map((p) => p.detail).join(' ')).toContain('idx_field_sku')
    db.close()
  })

  it('awaits async hooks', async () => {
    setup({
      hooks: {
        beforeValidate: async ({ doc }) => {
          await new Promise((r) => setTimeout(r, 1))
          return { ...doc, name: String(doc.name).trim() }
        },
        afterRead: async ({ doc }) => ({ ...doc, readAt: 'now' }),
      },
    })
    await commitDocument('product', 'p1', { ...base, name: '  Spaced  ' })
    const doc = await readDocument('product', 'p1')
    expect(doc?.name).toBe('Spaced')
    expect(doc?.readAt).toBe('now')
  })
})
