import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chat } from '@tanstack/ai'
import { defineInterfaceCollection, getCmsConfig } from '@tanstack/cms-core'
import { quickjsInterfaceRuntime } from '@tanstack/cms-core/interfaces-quickjs'
import { commitDocument, listPending } from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '../src/http'
import { cleanup, req, setupCms } from './helpers'

vi.mock('@tanstack/ai', async (original) => ({
  ...(await original<object>()),
  chat: vi.fn(),
}))
const definition = {
  version: 1,
  nodes: [
    {
      id: 'total',
      type: 'metric',
      props: { label: 'Post count' },
      dataSource:
        'const data = await cms_query({collection:"post"}); return {value:data.total};',
    },
  ],
  rootIds: ['total'],
}
const handler = createCmsApiHandler()
async function call(name: string, input: unknown, role = 'admin') {
  const response = await handler(
    req(`/api/cms/v1/ops/${name}`, {
      method: 'POST',
      role,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    }),
  )
  return { status: response.status, body: await response.json() }
}
beforeEach(async () => {
  setupCms({
    interfaces: {
      collection: 'interfaces',
      runtime: quickjsInterfaceRuntime(),
    },
    collections: [
      defineInterfaceCollection(),
      {
        name: 'post',
        label: 'Posts',
        titleField: 'title',
        fields: [{ name: 'title', label: 'Title', type: 'text' }],
      },
    ],
    ai: { textAdapter: () => ({ name: 'fake' }) },
  })
  await commitDocument('post', 'hello', { title: 'Hello' })
  vi.mocked(chat).mockReset()
})
afterEach(cleanup)
describe('interface operations over HTTP', () => {
  it('generates and revises a tested definition through real code mode, without publishing', async () => {
    const outputs: unknown[] = []
    vi.mocked(chat).mockImplementation(async (options) => {
      const tool = options.tools?.find((t) => t.name === 'execute_typescript')
      if (!tool?.execute) throw new Error('Missing code-mode tool.')
      outputs.push(
        await tool.execute({
          typescriptCode: `return await external_set_interface_definition(${JSON.stringify(definition)});`,
        }),
      )
      return { text: 'Created a post counter.', chunks: [] }
    })
    const generated = await call('generateInterface', {
      prompt: 'Create a post counter',
    })
    expect(generated.status).toBe(200)
    expect(generated.body.result.definition.nodes[0].dataSource).toContain(
      'cms_query',
    )
    expect(generated.body.result.result.nodes[0].props.value).toBe(1)
    expect(generated.body.result.reply).toBe('Created a post counter.')
    expect(outputs[0]).toMatchObject({ success: true })
    expect(await listPending()).toHaveLength(0)
    const revised = await call('generateInterface', {
      prompt: 'Keep the counter',
      definition: generated.body.result.definition,
    })
    expect(revised.status).toBe(200)
    expect(
      JSON.stringify(vi.mocked(chat).mock.calls[1][0].systemPrompts),
    ).toContain('Existing definition')
  })
  it('rejects non-admin design calls, absent models, and models that produce no valid interface', async () => {
    expect(
      (await call('generateInterface', { prompt: 'Create a page' }, 'editor'))
        .status,
    ).toBe(403)
    getCmsConfig().ai = undefined
    expect(
      (await call('generateInterface', { prompt: 'Create a page' })).status,
    ).toBe(501)
    getCmsConfig().ai = { textAdapter: () => ({ name: 'fake' }) }
    vi.mocked(chat).mockResolvedValue({
      text: 'No interface created.',
      chunks: [],
    })
    expect(
      (await call('generateInterface', { prompt: 'Create a page' })).status,
    ).toBe(422)
  })
  it('previews for admins and stages publication, with optimistic review versions', async () => {
    expect(
      (await call('previewInterface', { definition }, 'viewer')).status,
    ).toBe(403)
    const preview = await call('previewInterface', { definition })
    expect(preview.body.result.nodes[0].props.value).toBe(1)
    const input = {
      id: 'post-count',
      title: 'Post count',
      kind: 'report',
      mode: 'live',
      definition,
      expectedRevision: 0,
      expectedPendingVersion: 0,
    }
    const staged = await call('submitInterface', input)
    expect(staged.status).toBe(200)
    expect((await call('submitInterface', input)).status).toBe(409)
    expect(
      (
        await call(
          'readInterface',
          { id: 'post-count', kind: 'report' },
          'viewer',
        )
      ).status,
    ).toBe(404)
    const approved = await call('approveChange', {
      id: staged.body.result.pendingId,
      expectedVersion: staged.body.result.pendingVersion,
    })
    expect(approved.status).toBe(200)
    const read = await call(
      'readInterface',
      { id: 'post-count', kind: 'report' },
      'viewer',
    )
    expect(read.status).toBe(200)
    expect(read.body.result.result.nodes[0].props.value).toBe(1)
  })
  it('lists, inspects, refreshes, and runs button events on published interfaces', async () => {
    const withButton = {
      ...definition,
      nodes: [
        ...definition.nodes,
        {
          id: 'ping',
          type: 'button',
          props: { label: 'Ping' },
          handlers: { onPress: 'return { message: "pong" }' },
        },
      ],
      rootIds: ['total', 'ping'],
    }
    async function publish(
      id: string,
      kind: string,
      mode: string,
      def: object,
    ) {
      const staged = await call('submitInterface', {
        id,
        title: id,
        kind,
        mode,
        definition: def,
        expectedRevision: 0,
        expectedPendingVersion: 0,
      })
      expect(staged.status).toBe(200)
      const approved = await call('approveChange', {
        id: staged.body.result.pendingId,
        expectedVersion: staged.body.result.pendingVersion,
      })
      expect(approved.status).toBe(200)
    }
    await publish('board', 'page', 'live', withButton)
    await publish('nightly', 'report', 'snapshot', definition)

    const listed = await call('listInterfaces', {}, 'viewer')
    expect(
      listed.body.result.map((i: { id: string; mode: string }) => [
        i.id,
        i.mode,
      ]),
    ).toEqual(
      expect.arrayContaining([
        ['board', 'live'],
        ['nightly', 'snapshot'],
      ]),
    )
    const editor = await call('getInterfaceEditor', { id: 'board' })
    expect(editor.body.result.definition.nodes).toHaveLength(2)
    expect(
      (await call('getInterfaceEditor', { id: 'board' }, 'viewer')).status,
    ).toBe(403)
    expect(
      (
        await call(
          'getInterfaceMetadata',
          { id: 'board', kind: 'page' },
          'viewer',
        )
      ).body.result,
    ).toEqual({
      id: 'board',
      kind: 'page',
      title: 'board',
      mode: 'live',
      revision: 1,
    })

    expect(
      (await call('getInterfaceScheduleStatus', { id: 'nightly' })).body.result,
    ).toMatchObject({ schedule: null })
    expect(
      (await call('refreshInterfaceSnapshot', { id: 'nightly' })).body.result,
    ).toEqual({ revision: 2 })

    const preview = await call('previewInterfaceEvent', {
      definition: withButton,
      componentId: 'ping',
      event: { x: 1 },
    })
    expect(preview.body.result.message).toBe('pong')
    const pressed = await call(
      'dispatchInterfaceEvent',
      {
        id: 'board',
        kind: 'page',
        componentId: 'ping',
        event: { x: 1 },
        expectedRevision: 1,
      },
      'viewer',
    )
    expect(pressed.body.result.message).toBe('pong')
    expect(
      (
        await call(
          'dispatchInterfaceEvent',
          {
            id: 'board',
            kind: 'page',
            componentId: 'ping',
            event: { blob: 'x'.repeat(16001) },
            expectedRevision: 1,
          },
          'viewer',
        )
      ).status,
    ).toBe(400)
  })
})
