import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chat } from '@tanstack/ai'
import { defineCms } from '@tanstack/cms-core'
import { aiRuntime } from '@tanstack/cms-core/ai'
import {
  closeStore,
  listPending,
  systemContext,
  getAs,
} from '@tanstack/cms-core/server'
import { invokeAnyOp } from '@tanstack/cms-api'
import { definition as cmsDefinition } from '../src/cms.definition'
import { collectionRuntimes } from '../src/collection-runtime'
import { baseOps } from '../src/operations'
import { instructions } from '../src/chat.server'
import { readRegistry, withSchemaRegistry } from '../src/schema-registry.server'
import { aiSettings } from '../src/ai.server'

vi.mock('@tanstack/ai', async (original) => ({
  ...(await original<object>()),
  chat: vi.fn(),
}))
let directory: string
const definition = {
  name: 'recipes',
  label: 'Recipes',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text', required: true },
    { name: 'instructions', label: 'Instructions', type: 'markdown' },
    {
      name: 'ingredients',
      label: 'Ingredients',
      type: 'array',
      fields: [
        { name: 'name', label: 'Name', type: 'text' },
        { name: 'quantity', label: 'Quantity', type: 'number' },
      ],
    },
  ],
}
async function call(name: string, input: unknown, role = 'admin') {
  return withSchemaRegistry(true, () =>
    invokeAnyOp(name, input, {
      request: new Request('http://localhost/', {
        method: 'POST',
        headers: { origin: 'http://localhost', 'x-role': role },
      }),
    }),
  )
}
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'base-chat-'))
  defineCms(cmsDefinition, {
    dataDir: directory,
    collections: collectionRuntimes,
    blockTypes: [],
    ops: baseOps,
    events: { dispatch: 'manual' },
    auth: {
      getUser: ({ request }) => ({
        id: 'test-user',
        role: request.headers.get('x-role') ?? 'admin',
      }),
    },
    ai: {
      runtime: aiRuntime(),
      textAdapter: () => ({ name: 'fake' }),
      agentInstructions: instructions,
    },
  })
  vi.mocked(chat).mockReset()
})
afterEach(async () => {
  await closeStore()
  rmSync(directory, { recursive: true, force: true })
})
describe('customer chat tools', () => {
  it('hides raw provider errors that could contain credentials', async () => {
    vi.mocked(chat).mockRejectedValue(
      new Error('Incorrect API key sk-private-test-sentinel'),
    )
    await expect(
      call('agentChat', {
        messages: [{ role: 'user', content: 'Find recipes.' }],
        includeToolResults: true,
      }),
    ).rejects.toThrow('The AI provider could not complete this request.')
  })
  it('preserves actual proposal receipts when the provider fails after a write', async () => {
    vi.mocked(chat).mockImplementation(async (options) => {
      await options.tools!.find(
        (tool) => tool.name === 'baseProposeCollection',
      )!.execute!({ definition, expectedVersion: 0, expectedDraftVersion: 0 })
      throw new Error('Incorrect API key sk-private-test-sentinel')
    })
    const result = await call('agentChat', {
      messages: [{ role: 'user', content: 'Create recipes.' }],
      includeToolResults: true,
    })
    expect(result).toMatchObject({
      reply: expect.stringContaining('Review the proposal cards'),
      toolResults: [
        expect.objectContaining({
          name: 'baseProposeCollection',
          status: 'success',
        }),
      ],
    })
    expect(JSON.stringify(result)).not.toContain('sk-private-test-sentinel')
    expect(
      (await readRegistry()).entries.find((entry) => entry.name === 'recipes')
        ?.definition,
    ).toBeNull()
  })
  it('proposes a validated collection, stages nested records, and queries committed data after human approvals', async () => {
    vi.mocked(chat).mockImplementation(async (options) => {
      expect(
        options.tools?.some((tool) => tool.name === 'basePublishSchemaDraft'),
      ).toBe(false)
      expect(
        options.tools?.some((tool) => tool.name === 'baseDiscardSchemaDraft'),
      ).toBe(false)
      const inspect = options.tools!.find(
        (tool) => tool.name === 'baseListSchemas',
      )!
      await inspect.execute!({})
      await options.tools!.find(
        (tool) => tool.name === 'baseProposeCollection',
      )!.execute!({ definition, expectedVersion: 0, expectedDraftVersion: 0 })
      return { text: 'Review this collection proposal.', chunks: [] }
    })
    const proposed = (await call('agentChat', {
      messages: [{ role: 'user', content: 'Create recipes.' }],
      includeToolResults: true,
    })) as {
      toolResults: Array<{
        name: string
        result: {
          schemaDraft: { name: string; draftVersion: number }
          preview: { canPublish: boolean }
        }
      }>
    }
    const proposal = proposed.toolResults.find(
      (tool) => tool.name === 'baseProposeCollection',
    )!.result
    expect(proposal.preview.canPublish).toBe(true)
    expect(
      (await readRegistry()).entries.find((entry) => entry.name === 'recipes')
        ?.definition,
    ).toBeNull()
    await call('basePublishSchemaDraft', {
      name: proposal.schemaDraft.name,
      draftVersion: proposal.schemaDraft.draftVersion,
    })
    const doc = {
      title: 'Cake',
      instructions: '## Bake\nBake gently.',
      ingredients: [{ name: 'Flour', quantity: 250 }],
    }
    vi.mocked(chat).mockImplementation(async (options) => {
      expect(options.systemPrompts?.join('\n')).toContain('ingredients:array')
      await options.tools!.find((tool) => tool.name === 'save_document')!
        .execute!({ collection: 'recipes', id: 'cake', doc, create: true })
      return { text: 'Review this recipe.', chunks: [] }
    })
    const staged = (await call('agentChat', {
      messages: [{ role: 'user', content: 'Add cake.' }],
      includeToolResults: true,
    })) as {
      toolResults: Array<{
        result: {
          doc: typeof doc
          state: { changeSet: { id: string; version: number } }
        }
      }>
    }
    expect(staged.toolResults[0].result.doc.ingredients).toEqual(
      doc.ingredients,
    )
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'recipes',
          id: 'cake',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
    await call('approveChange', {
      id: staged.toolResults[0].result.state.changeSet.id,
      expectedVersion: staged.toolResults[0].result.state.changeSet.version,
    })
    vi.mocked(chat).mockImplementation(async (options) => {
      await options.tools!.find((tool) => tool.name === 'search_documents')!
        .execute!({
        collection: 'recipes',
        where: { title: { contains: 'Ca' } },
      })
      return { text: 'One cake recipe.', chunks: [] }
    })
    const queried = (await call('agentChat', {
      messages: [{ role: 'user', content: 'Find cake.' }],
      includeToolResults: true,
    })) as {
      toolResults: Array<{
        result: { total: number; items: Array<{ doc: typeof doc }> }
      }>
    }
    expect(queried.toolResults[0].result.total).toBe(1)
    expect(queried.toolResults[0].result.items[0].doc.ingredients).toEqual(
      doc.ingredients,
    )
    expect(await listPending()).toHaveLength(0)
  })
  it('filters schema tools for editors, denies viewers before model use, and returns validation failures without publication', async () => {
    vi.mocked(chat).mockImplementation(async (options) => {
      expect(
        options.tools!.some((tool) => tool.name === 'baseProposeCollection'),
      ).toBe(false)
      expect(
        options.tools!.some((tool) => tool.name === 'baseListSchemas'),
      ).toBe(false)
      return { text: 'I can work with existing collections.', chunks: [] }
    })
    await call(
      'agentChat',
      { messages: [{ role: 'user', content: 'Configure recipes.' }] },
      'editor',
    )
    await expect(
      call(
        'agentChat',
        { messages: [{ role: 'user', content: 'Hi.' }] },
        'viewer',
      ),
    ).rejects.toThrow('agent.use')
    expect(vi.mocked(chat)).toHaveBeenCalledTimes(1)
    vi.mocked(chat).mockImplementation(async (options) => {
      await options.tools!.find(
        (tool) => tool.name === 'baseProposeCollection',
      )!.execute!({ definition, expectedVersion: 99, expectedDraftVersion: 0 })
      return { text: 'The collection changed; reload first.', chunks: [] }
    })
    const failed = (await call('agentChat', {
      messages: [{ role: 'user', content: 'Create recipes.' }],
      includeToolResults: true,
    })) as {
      toolResults: Array<{
        status: string
        result: { error: { code: string } }
      }>
    }
    expect(failed.toolResults[0]).toMatchObject({
      status: 'error',
      result: { error: { code: 'CONFLICT' } },
    })
    expect(
      (await readRegistry()).entries.some((entry) => entry.name === 'recipes'),
    ).toBe(false)
  })
  it('loads only AI settings with app overrides, provider fallback, and explicit-empty env isolation', () => {
    const cwd = join(directory, 'app', 'base')
    mkdirSync(cwd, { recursive: true })
    writeFileSync(
      join(directory, '.env.local'),
      'ANTHROPIC_API_KEY=repo-test-key\nOPENAI_API_KEY=openai-test-key\nCMS_DATA_DIR=do-not-load\n',
    )
    writeFileSync(join(cwd, '.env.local'), 'ANTHROPIC_API_KEY=app-test-key\n')
    expect(aiSettings({ cwd, environment: {} })).toMatchObject({
      provider: 'anthropic',
      apiKey: 'app-test-key',
    })
    expect(
      aiSettings({ cwd, environment: { ANTHROPIC_API_KEY: '' } }),
    ).toMatchObject({ provider: 'openai', apiKey: 'openai-test-key' })
    expect(
      aiSettings({
        cwd,
        environment: { ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '' },
      }).provider,
    ).toBeNull()
    expect(
      aiSettings({
        cwd,
        environment: { BASE_AI_PROVIDER: 'openai', BASE_AI_MODEL: 'gpt-5.2' },
      }).model,
    ).toBe('gpt-5.2')
    expect(aiSettings({ cwd, environment: {} })).not.toHaveProperty(
      'CMS_DATA_DIR',
    )
  })
})
