import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defineCms, normalizeSession } from '../src/index'
import {
  closeStore,
  commitDocument,
  protectWrite,
  redactDoc,
  restoreRevision,
  runOp,
  accessContext,
  systemContext,
  queryDocumentsAs,
  listRevisionsAs,
  populateRelationsAs,
  queryDocumentSummariesAs,
} from '../src/server'
import type { BlockType, Collection } from '../src/index'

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

const calloutBlock: BlockType = {
  type: 'callout',
  label: 'Callout',
  fields: [
    { name: 'headline', label: 'Headline', type: 'text', required: true },
    {
      name: 'internalTag',
      label: 'Internal Tag',
      type: 'text',
      access: { read: ['admin'], write: ['admin'] },
    },
    {
      name: 'reviewer',
      label: 'Reviewer',
      type: 'relation',
      collection: 'author',
    },
  ],
}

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
    {
      name: 'blocks',
      label: 'Blocks',
      type: 'blocks',
    },
  ],
}

function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-field-access-'))
  dirs.push(dataDir)
  defineCms({
    dataDir,
    collections: [product],
    blockTypes: [calloutBlock],
  })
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
      collections: [
        {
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
      ],
      blockTypes: [calloutBlock],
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
      queryDocumentsAs(accessContext({ session: as('editor'), mode: 'edit' }), {
        collection: 'product',
        where: [{ field: 'pricing.cost', op: 'gt', value: 1 }],
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(
      queryDocumentsAs(accessContext({ session: as('editor'), mode: 'edit' }), {
        collection: 'product',
        sort: { field: 'variants.supplier' },
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(
      queryDocumentsAs(accessContext({ session: as('editor'), mode: 'edit' }), {
        collection: 'product',
        where: [{ field: 'pricing.list', op: 'gt', value: 1 }],
      }),
    ).resolves.toMatchObject({ total: 0 })
  })

  it('does not leak field-restricted content through full-text search', async () => {
    setup()
    await commitDocument('product', 'p1', {
      name: 'PublicWidget',
      owner: 'u-admin',
      variants: [{ _key: 'a', sku: 'W-1', supplier: 'ZontarSupplier' }],
      published: true,
    })

    const editor = as('editor')
    // `supplier` is admin-only. A value that lives only in a restricted field
    // must not reveal the document to an editor — otherwise match/no-match
    // leaks the hidden content.
    const secret = (await runOp(
      'search_documents',
      { collection: 'product', query: 'ZontarSupplier' },
      'agent',
      accessContext({ session: editor, mode: 'edit' }),
    )) as { items: Array<{ id: string }>; total: number }
    expect(secret.items).toHaveLength(0)
    expect(secret.total).toBe(0)

    // A value in a readable field still matches for the same editor.
    const readable = (await runOp(
      'search_documents',
      { collection: 'product', query: 'PublicWidget' },
      'agent',
      accessContext({ session: editor, mode: 'edit' }),
    )) as { items: Array<{ id: string }> }
    expect(readable.items.map((i) => i.id)).toEqual(['p1'])

    // An admin (who can read `supplier`) still finds it by the restricted value.
    const admin = (await runOp(
      'search_documents',
      { collection: 'product', query: 'ZontarSupplier' },
      'agent',
      accessContext({ session: as('admin'), mode: 'edit' }),
    )) as { items: Array<{ id: string }> }
    expect(admin.items.map((i) => i.id)).toEqual(['p1'])
  })

  it('redacts, protects writes, and validates field rules inside blocks', async () => {
    setup()
    const docWithBlocks = {
      ...stored,
      blocks: [
        {
          _key: 'b1',
          _type: 'callout',
          headline: 'Hello',
          internalTag: 'secret-tag',
        },
      ],
    }

    const redacted = redactDoc('product', docWithBlocks, as('editor'))
    expect(redacted?.blocks).toEqual([
      { _key: 'b1', _type: 'callout', headline: 'Hello' },
    ])

    const incoming = {
      ...docWithBlocks,
      blocks: [
        {
          _key: 'b1',
          _type: 'callout',
          headline: 'Updated',
          internalTag: 'forged',
        },
        {
          _key: 'b2',
          _type: 'callout',
          headline: 'Added',
          internalTag: 'forged-new',
        },
      ],
    }
    const protectedDoc = protectWrite(
      'product',
      incoming,
      docWithBlocks,
      as('editor'),
    )
    expect(protectedDoc.blocks).toEqual([
      {
        _key: 'b1',
        _type: 'callout',
        headline: 'Updated',
        internalTag: 'secret-tag',
      },
      {
        _key: 'b2',
        _type: 'callout',
        headline: 'Added',
      },
    ])

    const swappedType = protectWrite(
      'product',
      {
        ...docWithBlocks,
        blocks: [
          {
            _key: 'b1',
            _type: 'nope',
            headline: 'x',
            internalTag: 'forged',
          },
        ],
      },
      docWithBlocks,
      as('editor'),
    )
    expect(swappedType.blocks).toEqual(docWithBlocks.blocks)

    const unknown = {
      ...stored,
      blocks: [
        { _key: 'b9', _type: 'nope', headline: 'x', internalTag: 'secret' },
      ],
    }
    expect(redactDoc('product', unknown, as('editor'))?.blocks).toEqual([
      { _key: 'b9', _type: 'nope' },
    ])
    expect(redactDoc('product', unknown, as('admin'))?.blocks).toEqual([
      unknown.blocks[0],
    ])

    // checkFieldRules recurses into blocks and rejects missing required block fields
    await expect(
      commitDocument('product', 'bad-block', {
        name: 'Bad Block',
        blocks: [{ _key: 'b1', _type: 'callout', headline: '' }],
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
  })

  it('enforces protectWrite on restoreRevision and redacts agent op responses', async () => {
    setup()
    await commitDocument('product', 'w1', {
      name: 'V1',
      owner: 'u-admin',
      pricing: { list: 10, cost: 4 },
      published: true,
    })
    await commitDocument('product', 'w1', {
      name: 'V2',
      owner: 'u-admin',
      pricing: { list: 20, cost: 9 },
      published: true,
    })
    const revs = await listRevisionsAs(systemContext('test'), 'product', 'w1')
    const rev1 = revs.find((r) => r.revision === 1)!

    // Editor cannot write pricing.cost, so restoring rev 1 keeps current cost=9
    const restored = await restoreRevision('product', 'w1', rev1.id, {
      session: as('editor'),
      stage: false,
    })
    expect((restored as { name: string }).name).toBe('V1')
    expect(
      (restored as { pricing: { list: number; cost: number } }).pricing,
    ).toEqual({ list: 10, cost: 9 })

    // Agent tools (create_document, update_document, restore_revision) redact resultingDocument
    const editorSession = as('editor')
    const created = (await runOp(
      'create_document',
      {
        collection: 'product',
        id: 'w2',
        doc: {
          name: 'W2',
          owner: 'u-admin',
          notes: 'forged',
        },
      },
      'agent',
      accessContext({ session: editorSession, mode: 'edit' }),
    )) as { resultingDocument: Record<string, unknown> }
    expect(created.resultingDocument.notes).toBeUndefined()
    expect(created.resultingDocument.pricing).toEqual({ list: 0 })

    const updated = (await runOp(
      'update_document',
      {
        collection: 'product',
        id: 'w1',
        doc: {
          name: 'V3',
          owner: 'u-admin',
          pricing: { list: 30, cost: 999 },
        },
      },
      'agent',
      accessContext({ session: editorSession, mode: 'edit' }),
    )) as { resultingDocument: Record<string, unknown> }
    expect(updated.resultingDocument.pricing).toEqual({ list: 30 })
    expect(updated.resultingDocument.notes).toBeUndefined()

    const restoredViaOp = (await runOp(
      'restore_revision',
      {
        collection: 'product',
        id: 'w1',
        revision: '1',
      },
      'agent',
      accessContext({ session: editorSession, mode: 'edit' }),
    )) as { resultingDocument: Record<string, unknown> }
    expect(restoredViaOp.resultingDocument.pricing).toEqual({ list: 10 })
    expect(restoredViaOp.resultingDocument.notes).toBeUndefined()
  })

  it('populates nested relations and enforces target collection & field read access', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-rel-access-'))
    dirs.push(dataDir)
    defineCms({
      dataDir,
      blockTypes: [calloutBlock],
      collections: [
        {
          name: 'author',
          label: 'Authors',
          titleField: 'name',
          fields: [
            { name: 'name', label: 'Name', type: 'text' },
            {
              name: 'email',
              label: 'Email',
              type: 'text',
              access: { read: ['admin'] },
            },
          ],
        },
        {
          name: 'secretCol',
          label: 'Secrets',
          titleField: 'code',
          access: { read: ['admin'] },
          fields: [{ name: 'code', label: 'Code', type: 'text' }],
        },
        {
          name: 'article',
          label: 'Articles',
          titleField: 'title',
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            {
              name: 'secretRef',
              label: 'Secret Ref',
              type: 'relation',
              collection: 'secretCol',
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
                  name: 'person',
                  label: 'Person',
                  type: 'relation',
                  collection: 'author',
                },
              ],
            },
            {
              name: 'body',
              label: 'Body',
              type: 'blocks',
            },
          ],
        },
      ],
    })

    await commitDocument('author', 'a1', {
      name: 'Alice',
      email: 'alice@secret.test',
      published: true,
    })
    await commitDocument('secretCol', 's1', {
      code: 'TOP-SECRET',
      published: true,
    })
    const articleDoc = await commitDocument('article', 'art1', {
      title: 'Deep Relations',
      secretRef: 's1',
      meta: { editor: 'a1' },
      credits: [{ _key: 'c1', person: 'a1' }],
      body: [
        {
          _key: 'b1',
          _type: 'callout',
          headline: 'Hi',
          internalTag: 'internal',
          reviewer: 'a1',
        },
      ],
      published: true,
    })

    const viewerRels = await populateRelationsAs(
      accessContext({ session: as('viewer'), mode: 'edit' }),
      'article',
      articleDoc,
    )
    // secretCol is not readable by viewer
    expect(viewerRels.secretRef).toBeUndefined()
    // nested relations in group, array, and blocks are populated and redacted
    expect(viewerRels['meta.editor']).toMatchObject({
      name: 'Alice',
    })
    expect(
      (viewerRels['meta.editor'] as Record<string, unknown>).email,
    ).toBeUndefined()
    expect(viewerRels['credits.0.person']).toMatchObject({
      name: 'Alice',
    })
    expect(viewerRels['body.0.reviewer']).toMatchObject({
      name: 'Alice',
    })

    const adminRels = await populateRelationsAs(
      accessContext({ session: as('admin'), mode: 'edit' }),
      'article',
      articleDoc,
    )
    expect(adminRels.secretRef).toMatchObject({
      code: 'TOP-SECRET',
    })
    expect((adminRels['meta.editor'] as Record<string, unknown>).email).toBe(
      'alice@secret.test',
    )
  })

  it('runs postRead and validates sort fields in queryDocumentSummaries', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-summaries-'))
    dirs.push(dataDir)
    defineCms({
      dataDir,
      blockTypes: [],
      collections: [
        {
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            {
              name: 'secretScore',
              label: 'Secret Score',
              type: 'number',
              access: { read: ['admin'] },
            },
          ],
          hooks: {
            postRead: ({ doc }) => ({
              ...doc,
              title: `${String(doc.title)} [postRead]`,
            }),
          },
        },
      ],
    })
    await commitDocument('post', 'p1', {
      title: 'Original',
      secretScore: 42,
      published: true,
    })

    const summaries = await queryDocumentSummariesAs(
      accessContext({ session: as('editor'), mode: 'edit' }),
      { collection: 'post', columns: ['title'] },
    )
    expect(summaries.items[0]?.title).toBe('Original [postRead]')
    expect(summaries.items[0]?.values?.title).toBe('Original [postRead]')

    await expect(
      queryDocumentSummariesAs(
        accessContext({ session: as('editor'), mode: 'edit' }),
        { collection: 'post', sort: { field: 'secretScore' } },
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })

    await expect(
      queryDocumentSummariesAs(
        accessContext({ session: as('admin'), mode: 'edit' }),
        { collection: 'post', sort: { field: 'bad;drop' } },
      ),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })
})
