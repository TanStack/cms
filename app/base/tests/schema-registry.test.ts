import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, afterEach, describe, it, expect } from 'vitest'
import { defineCms, getCmsConfig, normalizeSession } from '@tanstack/cms-core'
import { quickjsInterfaceRuntime } from '@tanstack/cms-core/interfaces-quickjs'
import type { CmsOpContext, Doc } from '@tanstack/cms-core'
import {
  accessContext,
  closeStore,
  getStorage,
  commitDocument,
  restoreRevision,
  stageWrite,
  approve,
  systemContext,
  getAs,
} from '@tanstack/cms-core/server'
import { invokeAnyOp, ops } from '@tanstack/cms-api'
import { definition as cmsDefinition } from '../src/cms.definition'
import { collectionRuntimes } from '../src/collection-runtime'
import { seed } from '../src/seed'
import { baseOps } from '../src/operations'
import { SCHEMA_META_KEY } from '../src/schema-registry'
import type { CollectionDefinition, SchemaEntry } from '../src/schema-registry'
import {
  readRegistry,
  saveSchemaDraft,
  validateSchemaDraft,
  publishSchemaDraft,
  discardSchemaDraft,
  listSchemas,
  withSchemaRegistry,
  publishedSchemas,
} from '../src/schema-registry.server'

let dir: string
const ctx = (role = 'admin'): CmsOpContext => {
  const session = normalizeSession({ id: `test-${role}`, role })
  return {
    actor: role,
    session,
    access: accessContext({ session, mode: 'edit' }),
  }
}
const definition = (): CollectionDefinition => ({
  name: 'customers',
  label: 'Customers',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Name', type: 'text', required: true },
    { name: 'email', label: 'Email', type: 'email', required: false },
  ],
})
async function draft(
  next = definition(),
  expectedVersion = 0,
  expectedDraftVersion = 0,
) {
  return saveSchemaDraft(
    { definition: next as never, expectedVersion, expectedDraftVersion },
    ctx(),
  )
}
const ref = (entry: SchemaEntry) => ({
  name: entry.name,
  draftVersion: entry.draft!.version,
})
async function publish(next = definition()) {
  const entry = await draft(next)
  await publishSchemaDraft(ref(entry), ctx())
}
async function call(name: string, input: unknown, role = 'admin') {
  return withSchemaRegistry(true, () =>
    invokeAnyOp(name, input, {
      request: new Request('http://localhost/', {
        method: 'POST',
        headers: { origin: 'http://localhost', 'x-test-role': role },
      }),
    }),
  )
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'base-schema-test-'))
  process.env.CMS_DATA_DIR = dir
  defineCms(cmsDefinition, {
    collections: collectionRuntimes,
    blockTypes: [],
    seed,
    ops: baseOps,
    interfaces: {
      collection: 'interfaces',
      runtime: quickjsInterfaceRuntime(),
    },
    dataDir: dir,
    events: { dispatch: 'manual' },
    auth: {
      getUser: ({ request }) => ({
        id: 'test-user',
        role: request.headers.get('x-test-role') ?? 'admin',
      }),
    },
  })
})
afterEach(async () => {
  await closeStore()
  rmSync(dir, { recursive: true, force: true })
  delete process.env.CMS_DATA_DIR
})
describe('persisted runtime collection schemas', () => {
  it('upgrades existing Base registries and preserves protected CMS interface rules', async () => {
    const old = await readRegistry()
    const revision = old.revision
    old.entries = old.entries.filter((entry) => entry.name !== 'interfaces')
    await (await getStorage()).setMeta(SCHEMA_META_KEY, JSON.stringify(old))
    const upgraded = await readRegistry()
    expect(upgraded.revision).toBe(revision + 1)
    expect(
      upgraded.entries.find((entry) => entry.name === 'interfaces')?.protected,
    ).toBe(true)
    await withSchemaRegistry(false, async () => {
      const collection = getCmsConfig().collections.interfaces
      expect(
        typeof collection.fields.find((f) => f.name === 'definition')?.validate,
      ).toBe('function')
      expect(
        collection.fields.find((f) => f.name === 'snapshotRef')?.access?.write,
      ).toEqual(['admin'])
    })
  })
  it('seeds metadata once, preserves published history and drafts across reopening', async () => {
    const first = await readRegistry()
    expect(first.entries).toHaveLength(8)
    await publish()
    const entry = (await readRegistry()).entries.find(
      (e) => e.name === 'customers',
    )!
    await draft(
      { ...entry.definition!, label: 'Clients' },
      entry.version,
      entry.draftVersion,
    )
    await closeStore()
    const restored = await readRegistry()
    expect(restored.entries.find((e) => e.name === 'customers')).toMatchObject({
      version: 1,
      definition: { label: 'Customers' },
      draft: { definition: { label: 'Clients' } },
    })
    expect(
      restored.entries.find((e) => e.name === 'customers')!.history,
    ).toHaveLength(1)
    expect(
      restored.entries.find((e) => e.name === 'sales')!.definition!.fields[2]
        .type,
    ).toBe('array')
  })
  it('drafts do not activate until publication; runtime APIs discover collections without modifying the base config', async () => {
    const entry = await draft()
    await withSchemaRegistry(false, async () =>
      expect(getCmsConfig().collections.customers).toBeUndefined(),
    )
    expect((await validateSchemaDraft(ref(entry), ctx())).canPublish).toBe(true)
    await publishSchemaDraft(ref(entry), ctx())
    await withSchemaRegistry(false, async () => {
      expect(getCmsConfig().collections.customers.fields[1].name).toBe('email')
      const meta = await ops.getDocEditorMeta.run(
        { collection: 'customers', id: 'first' },
        ctx(),
      )
      expect(meta).toBeTruthy()
    })
    expect(getCmsConfig().collections.customers).toBeUndefined()
    await call('save', {
      collection: 'customers',
      id: 'ada',
      doc: { title: 'Ada' },
      create: true,
    })
    const result = (await call('getDocument', {
      collection: 'customers',
      id: 'ada',
    })) as { doc: Doc }
    expect(result.doc.title).toBe('Ada')
  })
  it('blocks non-admin schema operations and protected internal schemas on every operation', async () => {
    for (const role of ['editor', 'viewer']) {
      await expect(call('baseListSchemas', {}, role)).rejects.toThrow()
      await expect(
        call(
          'baseSaveSchemaDraft',
          {
            definition: definition(),
            expectedVersion: 0,
            expectedDraftVersion: 0,
          },
          role,
        ),
      ).rejects.toThrow()
      await expect(listSchemas(ctx(role))).rejects.toThrow('administrator')
    }
    const draftEntry = await draft()
    for (const role of ['editor', 'viewer']) {
      for (const operation of [
        'baseValidateSchemaDraft',
        'basePublishSchemaDraft',
        'baseDiscardSchemaDraft',
      ])
        await expect(call(operation, ref(draftEntry), role)).rejects.toThrow()
    }
    await expect(
      listSchemas({
        ...ctx(),
        session: { ...ctx().session, scope: { collections: ['products'] } },
      }),
    ).rejects.toThrow()
    const entry = (await readRegistry()).entries.find(
      (e) => e.name === 'reports',
    )!
    await expect(draft(entry.definition!, 1, 0)).rejects.toThrow('protected')
    const restricted = {
      ...ctx('viewer').session,
      scope: { collections: ['products'] },
    }
    await withSchemaRegistry(false, async () => {
      const schemas = publishedSchemas({ actor: 'scoped', session: restricted })
      expect(schemas.entries.map((e) => e.name)).toEqual(['products'])
      expect(JSON.stringify(schemas)).not.toContain('base.seed')
    })
  })
  it('rejects reserved names and duplicate fields, unknown types, executable descriptors, and invalid defaults', async () => {
    await expect(
      call('baseSaveSchemaDraft', {
        definition: { ...definition(), name: 'constructor' },
        expectedVersion: 0,
        expectedDraftVersion: 0,
      }),
    ).rejects.toThrow()
    const cases = [
      { name: 'email', label: 'Duplicate', type: 'text' },
      { name: 'constructor', label: 'Reserved', type: 'text' },
      { name: 'unsafe', label: 'Unsafe', type: 'javascript' },
      { name: 'callback', label: 'Callback', type: 'text', input: 'eval' },
      { name: 'amount', label: 'Amount', type: 'number', defaultValue: '12' },
      { name: 'age', label: 'Age', type: 'number', min: 5, defaultValue: 1 },
      {
        name: 'kind',
        label: 'Kind',
        type: 'select',
        options: ['same', 'same'],
      },
      {
        name: 'target',
        label: 'Target',
        type: 'relation',
        collection: 'missing',
      },
    ]
    let version = 0
    for (const field of cases) {
      const next = {
        ...definition(),
        fields: [...definition().fields, field],
      } as CollectionDefinition
      const entry = await draft(next, 0, version++)
      const preview = await validateSchemaDraft(ref(entry), ctx())
      expect(preview.canPublish).toBe(false)
      await expect(publishSchemaDraft(ref(entry), ctx())).rejects.toThrow()
    }
    expect(
      (await readRegistry()).entries.find((e) => e.name === 'customers')!
        .version,
    ).toBe(0)
  })
  it('rejects field deletion, type/default/constraint changes and stale draft publication', async () => {
    await publish()
    const entry = (await readRegistry()).entries.find(
      (e) => e.name === 'customers',
    )!
    const base = entry.definition!
    let version = entry.draftVersion
    const changes = [
      { ...base, fields: base.fields.filter((f) => f.name !== 'email') },
      {
        ...base,
        fields: base.fields.map((f) =>
          f.name === 'email' ? { ...f, type: 'text' as const } : f,
        ),
      },
      {
        ...base,
        fields: base.fields.map((f) =>
          f.name === 'email' ? { ...f, required: true } : f,
        ),
      },
    ]
    for (const next of changes) {
      const nextDraft = await draft(next, 1, version++)
      expect(
        (await validateSchemaDraft(ref(nextDraft), ctx())).canPublish,
      ).toBe(false)
    }
    const old = await draft({ ...base, label: 'Clients' }, 1, version++)
    const fresh = await draft({ ...base, label: 'Guests' }, 1, version)
    await expect(publishSchemaDraft(ref(old), ctx())).rejects.toThrow('changed')
    await publishSchemaDraft(ref(fresh), ctx())
    await expect(publishSchemaDraft(ref(fresh), ctx())).rejects.toThrow(
      'changed',
    )
  })
  it('uses optimistic concurrency for competing draft edits and collection creation', async () => {
    const results = await Promise.allSettled([draft(), draft()])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const entry = (await readRegistry()).entries.find(
      (e) => e.name === 'customers',
    )!
    await expect(draft(definition(), 0, 0)).rejects.toThrow('changed')
    await discardSchemaDraft(ref(entry), ctx())
    expect(
      (await readRegistry()).entries.find((e) => e.name === 'customers'),
    ).toBeUndefined()
    const recreated = await draft()
    expect(recreated.draft!.version).toBeGreaterThan(entry.draft!.version)
    await expect(publishSchemaDraft(ref(entry), ctx())).rejects.toThrow(
      'changed',
    )
  })
  it('migrates committed and pending records, preserves revisions, and upgrades old revision restores', async () => {
    await publish()
    await withSchemaRegistry(true, async () => {
      await commitDocument('customers', 'ada', {
        title: 'Ada',
        email: '',
        published: true,
      })
      await stageWrite({
        collection: 'customers',
        docId: 'ada',
        type: 'update',
        doc: { title: 'Ada Updated', email: '', published: true },
        actor: 'test-admin',
        source: 'review',
      })
    })
    const storage = await getStorage()
    const before = (await storage.getDocument('customers', 'ada'))!
    const current = (await readRegistry()).entries.find(
      (e) => e.name === 'customers',
    )!
    const next: CollectionDefinition = {
      ...current.definition!,
      fields: [
        ...current.definition!.fields,
        {
          name: 'loyalty',
          label: 'Loyalty',
          type: 'number',
          required: true,
          defaultValue: 10,
        },
      ],
    }
    const nextDraft = await draft(next, current.version, current.draftVersion)
    const preview = await validateSchemaDraft(ref(nextDraft), ctx())
    expect(preview).toMatchObject({
      canPublish: true,
      documents: 1,
      pending: 1,
    })
    await publishSchemaDraft(ref(nextDraft), ctx())
    const migrated = (await storage.getDocument('customers', 'ada'))!
    expect(migrated.doc.loyalty).toBe(10)
    expect(migrated.doc._revision).toBe(before.doc._revision)
    expect(migrated.updatedAt).toBe(before.updatedAt)
    const pending = (await storage.getPendingFor('customers', 'ada'))!
    expect(pending.after.loyalty).toBe(10)
    expect(pending.before!.loyalty).toBe(10)
    await withSchemaRegistry(true, async () => {
      await approve(pending.id)
      await restoreRevision('customers', 'ada', 1)
      expect(
        ((
          await getAs(systemContext('test'), {
            collection: 'customers',
            id: 'ada',
            staged: false,
            populate: false,
          })
        )?.doc ?? null)!.loyalty,
      ).toBe(10)
    })
    const audit = await storage.listAudit()
    expect(audit.find((a) => a.action === 'base.schema.published')!.actor).toBe(
      'test-admin',
    )
  })
  it('rejects transactions captured before a schema publish without overwriting migrated records', async () => {
    await publish()
    await call('save', {
      collection: 'customers',
      id: 'ada',
      doc: { title: 'Ada' },
      create: true,
    })
    const entry = (await readRegistry()).entries.find(
      (e) => e.name === 'customers',
    )!
    const nextDraft = await draft(
      {
        ...entry.definition!,
        fields: [
          ...entry.definition!.fields,
          {
            name: 'notes',
            label: 'Notes',
            type: 'text',
            required: false,
            defaultValue: 'welcome',
          },
        ],
      },
      1,
      entry.draftVersion,
    )
    let captured!: () => void
    let release!: () => void
    const ready = new Promise<void>((r) => {
      captured = r
    })
    const gate = new Promise<void>((r) => {
      release = r
    })
    const staleWrite = withSchemaRegistry(false, async () => {
      const storage = await getStorage()
      const row = (await storage.getDocument('customers', 'ada'))!
      captured()
      await gate
      return storage.transaction((tx) =>
        tx.putDocument({ ...row, doc: { ...row.doc, title: 'Stale' } }, row),
      )
    })
    // Attach the rejection handler before releasing the blocked request.
    const assertion = expect(staleWrite).rejects.toThrow('schemas changed')
    await ready
    await withSchemaRegistry(true, () =>
      publishSchemaDraft(ref(nextDraft), ctx()),
    )
    release()
    await assertion
    const row = (await (await getStorage()).getDocument('customers', 'ada'))!
    expect(row.doc).toMatchObject({ title: 'Ada', notes: 'welcome' })
  })
  it('runs scheduled publishing against persisted dynamic schemas after a cold reopen', async () => {
    await publish()
    await withSchemaRegistry(true, () =>
      commitDocument('customers', 'ada', {
        title: 'Ada',
        email: '',
        published: false,
        publishAt: '2000-01-01T00:00:00.000Z',
      }),
    )
    await closeStore()
    await withSchemaRegistry(false, async () => {
      const storage = await getStorage()
      expect((await storage.getDocument('customers', 'ada'))!.published).toBe(
        true,
      )
      expect(getCmsConfig().collections.customers).toBeTruthy()
    })
  })
  it('rolls back metadata and records if a migration write fails', async () => {
    await publish()
    await call('save', {
      collection: 'customers',
      id: 'ada',
      doc: { title: 'Ada' },
      create: true,
    })
    const storage = await getStorage()
    const current = (await readRegistry()).entries.find(
      (e) => e.name === 'customers',
    )!
    const nextDraft = await draft(
      {
        ...current.definition!,
        fields: [
          ...current.definition!.fields,
          {
            name: 'notes',
            label: 'Notes',
            type: 'text',
            required: false,
            defaultValue: 'new',
          },
        ],
      },
      1,
      current.draftVersion,
    )
    const beforeMeta = await storage.getMeta(SCHEMA_META_KEY)
    const before = await storage.getDocument('customers', 'ada')
    const transaction = storage.transaction.bind(storage)
    storage.transaction = (fn) =>
      transaction((tx) =>
        fn({
          ...tx,
          putDocument: async (...args) => {
            await tx.putDocument(...args)
            throw new Error('Injected write failure')
          },
        }),
      )
    try {
      await expect(publishSchemaDraft(ref(nextDraft), ctx())).rejects.toThrow(
        'Injected',
      )
    } finally {
      storage.transaction = transaction
    }
    expect(await storage.getMeta(SCHEMA_META_KEY)).toBe(beforeMeta)
    expect(await storage.getDocument('customers', 'ada')).toEqual(before)
  })
  it('revalidates current records on publish rather than trusting a preview', async () => {
    await publish()
    const current = (await readRegistry()).entries.find(
      (e) => e.name === 'customers',
    )!
    const nextDraft = await draft(
      { ...current.definition!, label: 'Clients' },
      1,
      current.draftVersion,
    )
    expect((await validateSchemaDraft(ref(nextDraft), ctx())).canPublish).toBe(
      true,
    )
    const storage = await getStorage()
    await storage.putDocument(
      {
        collection: 'customers',
        id: 'bad',
        doc: { title: 123 },
        updatedAt: new Date().toISOString(),
      },
      {
        title: 'bad',
        published: false,
        locale: 'en',
        slug: null,
        publishAt: null,
        unpublishAt: null,
        deletedAt: null,
      },
    )
    await expect(publishSchemaDraft(ref(nextDraft), ctx())).rejects.toThrow(
      'would fail',
    )
    expect(
      (await readRegistry()).entries.find((e) => e.name === 'customers')!
        .version,
    ).toBe(1)
  })
  it('serializes schema publication with in-flight content mutations', async () => {
    await publish()
    const entry = (await readRegistry()).entries.find(
      (e) => e.name === 'customers',
    )!
    const next = await draft(
      {
        ...entry.definition!,
        fields: [
          ...entry.definition!.fields,
          {
            name: 'notes',
            label: 'Notes',
            type: 'text',
            required: false,
            defaultValue: 'welcome',
          },
        ],
      },
      1,
      entry.draftVersion,
    )
    let release!: () => void
    let entered!: () => void
    const ready = new Promise<void>((r) => {
      entered = r
    })
    const gate = new Promise<void>((r) => {
      release = r
    })
    const write = withSchemaRegistry(true, async () => {
      entered()
      await gate
      return commitDocument('customers', 'ada', {
        title: 'Ada',
        email: '',
        published: true,
      })
    })
    await ready
    const publishPromise = withSchemaRegistry(true, () =>
      publishSchemaDraft(ref(next), ctx()),
    )
    release()
    await Promise.all([write, publishPromise])
    expect(
      (await (await getStorage()).getDocument('customers', 'ada'))!.doc.notes,
    ).toBe('welcome')
  })
})

describe('CMS nested schemas exposed by Base', () => {
  const recipe = (): CollectionDefinition => ({
    name: 'recipes',
    label: 'Recipes',
    titleField: 'title',
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true },
      {
        name: 'instructions',
        label: 'Instructions',
        type: 'markdown',
        required: false,
      },
      {
        name: 'ingredients',
        label: 'Ingredients',
        type: 'array',
        max: 20,
        fields: [
          { name: 'name', label: 'Ingredient', type: 'text', required: true },
          {
            name: 'quantity',
            label: 'Quantity',
            type: 'number',
            min: 0,
            defaultValue: 0,
          },
          {
            name: 'unit',
            label: 'Unit',
            type: 'select',
            options: ['g', 'each'],
            defaultValue: 'g',
          },
        ],
      },
      {
        name: 'preparation',
        label: 'Preparation',
        type: 'group',
        fields: [
          {
            name: 'minutes',
            label: 'Minutes',
            type: 'number',
            defaultValue: 0,
          },
        ],
      },
    ],
  })
  it('publishes recipe metadata, validates ingredients and persists typed array/object records across restart', async () => {
    await publish(recipe())
    await withSchemaRegistry(true, async () => {
      await commitDocument('recipes', 'cake', {
        title: 'Cake',
        instructions: '## Bake\nMix and bake.',
        published: true,
        ingredients: [
          { name: 'Flour', quantity: 250, unit: 'g' },
          { name: 'Eggs', quantity: 2, unit: 'each' },
        ],
        preparation: { minutes: 45 },
      })
      await expect(
        commitDocument('recipes', 'invalid', {
          title: 'Invalid',
          ingredients: [{ name: 'Flour', quantity: '250', unit: 'g' }],
        }),
      ).rejects.toThrow()
    })
    await closeStore()
    await withSchemaRegistry(false, async () => {
      expect(
        ((
          await getAs(systemContext('test'), {
            collection: 'recipes',
            id: 'cake',
            staged: false,
            populate: false,
          })
        )?.doc ?? null)!.ingredients,
      ).toEqual([
        { name: 'Flour', quantity: 250, unit: 'g' },
        { name: 'Eggs', quantity: 2, unit: 'each' },
      ])
      expect(
        ((
          await getAs(systemContext('test'), {
            collection: 'recipes',
            id: 'cake',
            staged: false,
            populate: false,
          })
        )?.doc ?? null)!.preparation,
      ).toEqual({
        minutes: 45,
      })
    })
  })
  it('migrates nested additions in committed/pending records and old revisions without losing quantities or item order', async () => {
    await publish(recipe())
    await withSchemaRegistry(true, async () => {
      await commitDocument('recipes', 'cake', {
        title: 'Cake',
        instructions: 'Bake',
        published: true,
        ingredients: [
          { name: 'Flour', quantity: 250, unit: 'g' },
          { name: 'Eggs', quantity: 2, unit: 'each' },
        ],
        preparation: { minutes: 45 },
      })
      await stageWrite({
        collection: 'recipes',
        docId: 'cake',
        type: 'update',
        actor: 'test-admin',
        source: 'review',
        doc: {
          title: 'Cake',
          instructions: 'Bake more',
          ingredients: [{ name: 'Flour', quantity: 300, unit: 'g' }],
          preparation: { minutes: 50 },
        },
      })
    })
    const storage = await getStorage()
    const before = (await storage.getDocument('recipes', 'cake'))!
    const entry = (await readRegistry()).entries.find(
      (e) => e.name === 'recipes',
    )!
    const next = structuredClone(entry.definition!)
    next.fields
      .find((f) => f.name === 'ingredients')!
      .fields!.push({
        name: 'notes',
        label: 'Notes',
        type: 'text',
        required: false,
        defaultValue: '',
      })
    next.fields
      .find((f) => f.name === 'preparation')!
      .fields!.push({
        name: 'temperature',
        label: 'Temperature',
        type: 'number',
        defaultValue: 180,
      })
    const saved = await draft(next, entry.version, entry.draftVersion)
    expect(await validateSchemaDraft(ref(saved), ctx())).toMatchObject({
      canPublish: true,
      addedFields: ['ingredients.notes', 'preparation.temperature'],
      documents: 1,
      pending: 1,
    })
    await publishSchemaDraft(ref(saved), ctx())
    const after = (await storage.getDocument('recipes', 'cake'))!
    expect(after.doc.ingredients).toEqual([
      { name: 'Flour', quantity: 250, unit: 'g', notes: '' },
      { name: 'Eggs', quantity: 2, unit: 'each', notes: '' },
    ])
    expect(after.doc.preparation).toEqual({ minutes: 45, temperature: 180 })
    expect(after.doc._revision).toBe(before.doc._revision)
    expect(after.updatedAt).toBe(before.updatedAt)
    const pending = (await storage.getPendingFor('recipes', 'cake'))!
    expect(pending.after.ingredients).toEqual([
      { name: 'Flour', quantity: 300, unit: 'g', notes: '' },
    ])
    expect((pending.before!.ingredients as Array<Doc>)[1]!.quantity).toBe(2)
    await withSchemaRegistry(true, async () => {
      await approve(pending.id)
      await restoreRevision('recipes', 'cake', 1)
      expect(
        ((
          await getAs(systemContext('test'), {
            collection: 'recipes',
            id: 'cake',
            staged: false,
            populate: false,
          })
        )?.doc ?? null)!.ingredients,
      ).toEqual(after.doc.ingredients)
      expect(
        ((
          await getAs(systemContext('test'), {
            collection: 'recipes',
            id: 'cake',
            staged: false,
            populate: false,
          })
        )?.doc ?? null)!.preparation,
      ).toEqual(after.doc.preparation)
    })
  })
  it('rejects destructive nested edits and invalid nested relation targets/defaults before migration', async () => {
    await publish(recipe())
    const entry = (await readRegistry()).entries.find(
      (e) => e.name === 'recipes',
    )!
    let version = entry.draftVersion
    for (const mutation of [
      'remove',
      'type',
      'required',
      'relation',
    ] as const) {
      const next = structuredClone(entry.definition!)
      const children = next.fields.find(
        (f) => f.name === 'ingredients',
      )!.fields!
      if (mutation === 'remove') children.pop()
      if (mutation === 'type') children[1]!.type = 'text'
      if (mutation === 'required')
        children.push({
          name: 'notes',
          label: 'Notes',
          type: 'text',
          required: true,
        })
      if (mutation === 'relation')
        children.push({
          name: 'reference',
          label: 'Reference',
          type: 'relation',
          collection: 'reports',
        })
      const saved = await draft(next, entry.version, version++)
      expect((await validateSchemaDraft(ref(saved), ctx())).canPublish).toBe(
        false,
      )
      await expect(publishSchemaDraft(ref(saved), ctx())).rejects.toThrow()
    }
    expect(
      (await readRegistry()).entries.find((e) => e.name === 'recipes')!.version,
    ).toBe(1)
  })
})
