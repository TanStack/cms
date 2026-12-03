import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { quickjsInterfaceRuntime } from '../src/interfaces-quickjs'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  defineCms,
  defineCollection,
  defineInterfaceCollection,
  interfaceDefinitionSchema,
  normalizeSession,
  getCmsConfig,
} from '../src/index'
import type { CmsOpContext, InterfaceDefinition } from '../src/index'
import {
  approve,
  closeStore,
  commitDocument,
  dispatchInterfaceEvent,
  previewInterfaceEvent,
  executeInterface,
  getInterfaceEditor,
  getInterfaceMetadata,
  readInterface,
  submitInterface,
  restoreRevision,
  listPending,
  redactDoc,
  accessContext,
  systemContext,
  getAs,
} from '../src/server'

let dir: string
const context = (role = 'admin'): CmsOpContext => {
  const session = normalizeSession({ id: role, role })
  return {
    actor: role,
    session,
    access: accessContext({ session, mode: 'edit' }),
  }
}
const definition = (): InterfaceDefinition => ({
  version: 1,
  initialState: { min: 0 },
  rootIds: ['root'],
  nodes: [
    {
      id: 'root',
      type: 'stack',
      props: {},
      children: ['total', 'recipes', 'filter', 'refresh'],
    },
    {
      id: 'total',
      type: 'metric',
      props: { label: 'Recipes' },
      children: [],
      dataSource:
        'const data = await cms_query({collection:"recipes",where:{minutes:{gte:Number(state.min)}}}); return {value:data.total};',
    },
    {
      id: 'recipes',
      type: 'table',
      props: { columns: [{ key: 'title', label: 'Recipe' }] },
      children: [],
      dataSource:
        'const data = await cms_query({collection:"recipes",where:{minutes:{gte:Number(state.min)}}}); return {rows:data.items};',
    },
    {
      id: 'filter',
      type: 'input',
      props: { label: 'Minimum time', stateKey: 'min' },
      children: [],
    },
    {
      id: 'refresh',
      type: 'button',
      props: { label: 'Show slow recipes' },
      children: [],
      handlers: {
        onPress: 'return {state:{min:30},message:"Filter applied"};',
      },
    },
  ],
})
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'cms-interface-test-'))
  defineCms({
    collections: [
      defineInterfaceCollection(),
      defineCollection({
        name: 'recipes',
        label: 'Recipes',
        titleField: 'title',
        fields: [
          { name: 'title', label: 'Title', type: 'text' },
          { name: 'minutes', label: 'Minutes', type: 'number' },
          {
            name: 'secret',
            label: 'Secret',
            type: 'text',
            required: false,
            access: { read: ['admin'], write: ['admin'] },
          },
        ],
        access: {
          read: ['admin', 'editor', 'viewer'],
          write: ['admin', 'editor'],
          publish: ['admin', 'editor'],
        },
      }),
    ],
    blockTypes: [],
    dataDir: dir,
    interfaces: {
      collection: 'interfaces',
      runtime: quickjsInterfaceRuntime(),
    },
    events: { dispatch: 'manual' },
  })
  await commitDocument('recipes', 'eggs', {
    title: 'Eggs',
    minutes: 5,
    secret: 'private',
    published: true,
  })
  await commitDocument('recipes', 'bread', {
    title: 'Bread',
    minutes: 60,
    secret: 'private',
    published: true,
  })
})
afterEach(async () => {
  await closeStore()
  rmSync(dir, { recursive: true, force: true })
})
async function publish(
  mode: 'live' | 'snapshot' = 'live',
  next = definition(),
) {
  const staged = await submitInterface(
    {
      id: 'recipe-book',
      title: 'Recipe book',
      kind: 'report',
      mode,
      definition: next,
      expectedRevision: 0,
      expectedPendingVersion: 0,
    },
    context(),
  )
  await approve(staged.pendingId, {
    expectedVersion: staged.pendingVersion,
    session: context().session,
  })
}
describe('persistent CMS interfaces', () => {
  it('rejects duplicate IDs, cycles, missing/unreachable nodes, and excessive nesting', () => {
    const valid = definition()
    expect(interfaceDefinitionSchema.safeParse(valid).success).toBe(true)
    expect(
      interfaceDefinitionSchema.safeParse({
        ...valid,
        nodes: [...valid.nodes, valid.nodes[0]],
      }).success,
    ).toBe(false)
    expect(
      interfaceDefinitionSchema.safeParse({ ...valid, rootIds: ['missing'] })
        .success,
    ).toBe(false)
    expect(
      interfaceDefinitionSchema.safeParse({
        ...valid,
        nodes: valid.nodes.map((n) =>
          n.id === 'root' ? { ...n, children: ['root'] } : n,
        ),
      }).success,
    ).toBe(false)
    const deep = Array.from({ length: 13 }, (_, i) => ({
      id: `node${i}`,
      type: 'stack',
      props: {},
      children: i < 12 ? [`node${i + 1}`] : [],
    }))
    expect(
      interfaceDefinitionSchema.safeParse({
        version: 1,
        nodes: deep,
        rootIds: ['node0'],
      }).success,
    ).toBe(false)
  })
  it('stages then publishes, persists code across reopening, and reruns on current data without a model', async () => {
    const draft = await submitInterface(
      {
        id: 'recipe-book',
        title: 'Recipe book',
        kind: 'page',
        mode: 'live',
        definition: definition(),
        expectedRevision: 0,
        expectedPendingVersion: 0,
      },
      context(),
    )
    await expect(
      readInterface('recipe-book', 'page', {}, context()),
    ).rejects.toThrow('not found')
    expect(
      (await getInterfaceEditor('recipe-book', context())).pendingVersion,
    ).toBe(1)
    await approve(draft.pendingId, { session: context().session })
    await closeStore()
    expect(
      (
        await readInterface('recipe-book', 'page', {}, context())
      ).result.nodes.find((n) => n.id === 'total')?.props.value,
    ).toBe(2)
    await commitDocument('recipes', 'soup', {
      title: 'Soup',
      minutes: 20,
      published: true,
    })
    expect(
      (
        await readInterface('recipe-book', 'page', {}, context())
      ).result.nodes.find((n) => n.id === 'total')?.props.value,
    ).toBe(3)
    expect(
      (
        await readInterface('recipe-book', 'page', { min: 30 }, context())
      ).result.nodes.find((n) => n.id === 'total')?.props.value,
    ).toBe(1)
  })
  it('enforces viewer field and collection scopes on every saved data source', async () => {
    await publish()
    const read = await readInterface(
      'recipe-book',
      'report',
      {},
      context('viewer'),
    )
    expect(JSON.stringify(read)).not.toContain('private')
    const scoped = context('admin')
    scoped.session.scope = { collections: ['interfaces'] }
    await expect(
      readInterface('recipe-book', 'report', {}, scoped),
    ).rejects.toThrow('Forbidden')
    const bad = definition()
    bad.nodes[1].dataSource =
      'await cms_query({collection:"recipes",where:{secret:"private"}}); return {};'
    await expect(executeInterface(bad, {}, context('viewer'))).rejects.toThrow(
      'not readable',
    )
  })
  it('runs button handlers from the saved definition and rejects stale or unknown actions', async () => {
    await publish()
    const args = {
      id: 'recipe-book',
      kind: 'report' as const,
      componentId: 'refresh',
      state: {},
      event: {},
      expectedRevision: 1,
    }
    const result = await dispatchInterfaceEvent(args, context('viewer'))
    expect(result.message).toBe('Filter applied')
    expect(result.result.nodes.find((n) => n.id === 'total')?.props.value).toBe(
      1,
    )
    await expect(
      dispatchInterfaceEvent({ ...args, componentId: 'bad' }, context()),
    ).rejects.toThrow('Unknown')
    await expect(
      dispatchInterfaceEvent({ ...args, expectedRevision: 2 }, context()),
    ).rejects.toThrow('Refresh')
  })
  it('stages button edits for review, rejects viewer writes, and never writes on a data-source refresh', async () => {
    const next = definition()
    next.nodes[4].handlers = {
      onPress:
        'const r = await cms_query({collection:"recipes"}); const row = r.items.find(r => r.id === "eggs"); await cms_stage_update({collection:"recipes",id:row.id,patch:{minutes:10},expectedRevision:row._revision}); return {message:"Submitted"};',
    }
    await previewInterfaceEvent(
      { definition: next, componentId: 'refresh', state: {}, event: {} },
      context(),
    )
    expect(await listPending()).toHaveLength(0)
    await publish('live', next)
    const args = {
      id: 'recipe-book',
      kind: 'report' as const,
      componentId: 'refresh',
      state: {},
      event: {},
      expectedRevision: 1,
    }
    await expect(
      dispatchInterfaceEvent(args, context('viewer')),
    ).rejects.toThrow('write')
    await dispatchInterfaceEvent(args, context('editor'))
    await expect(
      dispatchInterfaceEvent(args, context('editor')),
    ).rejects.toThrow('pending document changed')
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'recipes',
            id: 'eggs',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.minutes,
    ).toBe(5)
    expect(
      (await listPending()).filter((p) => p.collection === 'recipes'),
    ).toHaveLength(1)
    next.nodes[1].dataSource = 'await cms_stage_update({}); return {};'
    await expect(executeInterface(next, {}, context())).rejects.toThrow(
      'cms_stage_update',
    )
  })
  it('keeps snapshots stable and prevents direct API/revision reads from exposing snapshot payloads', async () => {
    await publish('snapshot')
    await commitDocument('recipes', 'soup', {
      title: 'Soup',
      minutes: 20,
      published: true,
    })
    const saved = await readInterface('recipe-book', 'report', {}, context())
    expect(saved.result.nodes.find((n) => n.id === 'total')?.props.value).toBe(
      2,
    )
    const doc =
      (
        await getAs(systemContext('test'), {
          collection: 'interfaces',
          id: 'recipe-book',
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    expect(
      JSON.stringify(redactDoc('interfaces', doc, context().session)),
    ).not.toContain('private')
    expect(typeof doc?.snapshotRef).toBe('string')
    await expect(
      readInterface('recipe-book', 'report', {}, context('viewer')),
    ).rejects.toThrow('restricted fields')
    await expect(
      dispatchInterfaceEvent(
        {
          id: 'recipe-book',
          kind: 'report',
          componentId: 'refresh',
          state: {},
          event: {},
          expectedRevision: 1,
        },
        context(),
      ),
    ).rejects.toThrow('read-only')
    const scoped = context()
    scoped.session.scope = { collections: ['interfaces'] }
    await expect(
      readInterface('recipe-book', 'report', {}, scoped),
    ).rejects.toThrow()
  })
  it('blocks source access revoked after snapshot publication, including empty-source queries', async () => {
    const next = definition()
    next.nodes[1].dataSource =
      'await cms_query({collection:"recipes",where:{minutes:{gt:999}}}); return {value:0};'
    next.nodes[2].dataSource = undefined
    await publish('snapshot', next)
    getCmsConfig().collections.recipes.access = { read: ['admin'] }
    await expect(
      readInterface('recipe-book', 'report', {}, context('viewer')),
    ).rejects.toThrow()
  })
  it('requires live mode for document-specific source access and resolves metadata without executing data', async () => {
    getCmsConfig().collections.recipes.access = {
      read: ({ session }) => session.isAdmin,
    }
    await expect(publish('snapshot')).rejects.toThrow('per-document')
    await publish()
    expect(
      await getInterfaceMetadata('recipe-book', 'report', context('viewer')),
    ).toMatchObject({ title: 'Recipe book' })
    const scoped = context('viewer')
    scoped.session.scope = { collections: ['recipes'] }
    expect(
      await getInterfaceMetadata('recipe-book', 'report', scoped),
    ).toBeNull()
    const filtered = await readInterface(
      'recipe-book',
      'report',
      {},
      context('viewer'),
    )
    expect(
      filtered.result.nodes.find((n) => n.id === 'total')?.props.value,
    ).toBe(0)
  })
  it('restores the original snapshot and saved definition through CMS revisions', async () => {
    await publish('snapshot')
    await commitDocument('recipes', 'soup', {
      title: 'Soup',
      minutes: 20,
      published: true,
    })
    const staged = await submitInterface(
      {
        id: 'recipe-book',
        title: 'Updated book',
        kind: 'report',
        mode: 'snapshot',
        definition: definition(),
        expectedRevision: 1,
        expectedPendingVersion: 0,
      },
      context(),
    )
    await approve(staged.pendingId, { session: context().session })
    expect(
      (await readInterface('recipe-book', 'report', {}, context())).result
        .nodes[1].props.value,
    ).toBe(3)
    await restoreRevision('interfaces', 'recipe-book', 1)
    const restored = await readInterface('recipe-book', 'report', {}, context())
    expect(restored.title).toBe('Recipe book')
    expect(restored.result.nodes[1].props.value).toBe(2)
  })
  it('redacts restricted interface titles in metadata and rendered responses', async () => {
    await publish()
    const title = getCmsConfig().collections.interfaces.fields.find(
      (field) => field.name === 'title',
    )
    if (!title) throw new Error('Missing title field.')
    title.access = { read: ['admin'] }
    expect(
      (await getInterfaceMetadata('recipe-book', 'report', context('viewer')))
        ?.title,
    ).toBe('recipe-book')
    expect(
      (await readInterface('recipe-book', 'report', {}, context('viewer')))
        .title,
    ).toBe('recipe-book')
  })
  it('rejects stale drafts, non-admin authors, invalid code, and runaway execution without publishing', async () => {
    const args = {
      id: 'recipe-book',
      title: 'Recipe book',
      kind: 'page' as const,
      mode: 'live' as const,
      definition: definition(),
      expectedRevision: 0,
      expectedPendingVersion: 0,
    }
    await submitInterface(args, context())
    await expect(submitInterface(args, context())).rejects.toThrow(
      'pending document changed',
    )
    await expect(submitInterface(args, context('editor'))).rejects.toThrow(
      'administrator',
    )
    const broken = definition()
    broken.nodes[1].dataSource = 'return {value:process.env.SECRET};'
    await expect(executeInterface(broken, {}, context())).rejects.toThrow(
      'process',
    )
    broken.nodes[1].dataSource = 'while(true) {}'
    await expect(executeInterface(broken, {}, context())).rejects.toThrow()
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'interfaces',
          id: 'recipe-book',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
  }, 10000)
})
