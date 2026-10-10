import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defineCms, normalizeSession } from '../src/index'
import {
  closeStore,
  protectWrite,
  queryDocuments,
  redactDoc,
} from '../src/server'
import type { Collection } from '../src/index'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const as = (role: string) =>
  normalizeSession({
    isAuthenticated: true,
    isAdmin: role === 'admin',
    user: { id: `u-${role}`, name: role, role },
  })

const product: Collection = {
  name: 'product',
  label: 'Products',
  titleField: 'name',
  fields: [
    { name: 'name', label: 'Name', type: 'text' },
    { name: 'owner', label: 'Owner', type: 'text' },
    {
      name: 'notes',
      label: 'Notes',
      type: 'text',
      access: {
        read: ({ session, doc }) => doc?.owner === session.user?.id,
        write: ({ session, doc }) => doc?.owner === session.user?.id,
      },
    },
    {
      name: 'pricing',
      label: 'Pricing',
      type: 'group',
      fields: [
        { name: 'list', label: 'List', type: 'number' },
        {
          name: 'cost',
          label: 'Cost',
          type: 'number',
          access: { read: ['admin'], write: ['admin'] },
        },
      ],
    },
    {
      name: 'variants',
      label: 'Variants',
      type: 'array',
      fields: [
        { name: 'sku', label: 'SKU', type: 'text' },
        {
          name: 'supplier',
          label: 'Supplier',
          type: 'text',
          access: { read: ['admin'], write: ['admin'] },
        },
      ],
    },
  ],
}

function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-field-access-'))
  dirs.push(dataDir)
  defineCms({ dataDir, collections: { product }, blockTypes: [] })
}

const stored = {
  name: 'Widget',
  owner: 'u-editor',
  notes: 'margin is thin',
  pricing: { list: 10, cost: 4 },
  variants: [
    { _key: 'a', sku: 'W-1', supplier: 'Acme' },
    { _key: 'b', sku: 'W-2', supplier: 'Globex' },
  ],
}

describe('nested and document-aware field access', () => {
  it('redacts group and array sub-fields, and passes the document to rules', () => {
    setup()
    expect(redactDoc('product', stored, as('editor'))).toEqual({
      name: 'Widget',
      owner: 'u-editor',
      notes: 'margin is thin',
      pricing: { list: 10 },
      variants: [
        { _key: 'a', sku: 'W-1' },
        { _key: 'b', sku: 'W-2' },
      ],
    })
    expect(redactDoc('product', stored, as('viewer'))).not.toHaveProperty(
      'notes',
    )
    expect(redactDoc('product', stored, as('admin'))).toEqual({
      ...stored,
      notes: undefined,
    })
  })

  it('keeps locked sub-fields on write, matching array items by _key', () => {
    setup()
    const incoming = {
      ...stored,
      notes: 'rewritten',
      pricing: { list: 12, cost: 0 },
      variants: [
        { _key: 'b', sku: 'W-2b', supplier: 'Hacked' },
        { _key: 'c', sku: 'W-3', supplier: 'New' },
      ],
    }
    expect(protectWrite('product', incoming, stored, as('viewer'))).toEqual({
      ...stored,
      notes: 'margin is thin',
      pricing: { list: 12, cost: 4 },
      variants: [
        { _key: 'b', sku: 'W-2b', supplier: 'Globex' },
        { _key: 'c', sku: 'W-3' },
      ],
    })
    expect(protectWrite('product', incoming, stored, as('editor')).notes).toBe(
      'rewritten',
    )
  })

  it('checks write rules against the stored document, not the incoming one', () => {
    setup()
    const takeover = { ...stored, owner: 'u-author', notes: 'mine now' }
    const out = protectWrite('product', takeover, stored, as('author'))
    expect(out.notes).toBe('margin is thin')
  })

  it('keeps a field the session can read-not-write or not read at all', () => {
    setup()
    defineCms({
      dataDir: dirs[0],
      collections: {
        product: {
          ...product,
          fields: [
            ...product.fields,
            {
              name: 'margin',
              label: 'Margin',
              type: 'number',
              access: { read: ['admin'] },
            },
          ],
        },
      },
      blockTypes: [],
    })
    const before = { ...stored, margin: 0.4 }
    // An editor never saw `margin`, so a save without it must not blank it.
    const { margin: _hidden, ...edited } = { ...before, name: 'Widget 2' }
    const out = protectWrite('product', edited, before, as('editor'))
    expect(out.margin).toBe(0.4)
    expect(out.name).toBe('Widget 2')
  })

  it('rejects filters and sorts on hidden nested fields', async () => {
    setup()
    await expect(
      queryDocuments({
        collection: 'product',
        where: [{ field: 'pricing.cost', op: 'gt', value: 1 }],
        session: as('editor'),
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(
      queryDocuments({
        collection: 'product',
        sort: { field: 'variants.supplier' },
        session: as('editor'),
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(
      queryDocuments({
        collection: 'product',
        where: [{ field: 'pricing.list', op: 'gt', value: 1 }],
        session: as('editor'),
      }),
    ).resolves.toMatchObject({ total: 0 })
  })
})
