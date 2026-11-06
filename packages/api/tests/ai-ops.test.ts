import { afterEach, describe, expect, it } from 'vitest'
import { commitDocument, systemContext } from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '../src/http'
import { cleanup, req, setupCms } from './helpers'

afterEach(cleanup)

const handler = createCmsApiHandler()

interface Captured {
  systemPrompts?: Array<string>
  messages?: Array<{ content: unknown }>
}

/**
 * A text adapter that answers structured-output calls with `respond` and
 * plain chat with `reply`, recording what it was asked.
 */
function fakeTextAdapter(
  respond: (prompt: string) => unknown,
  reply = 'Staged a new post for review.',
) {
  const calls: Array<Captured> = []
  const adapter = {
    kind: 'text',
    name: 'fake',
    model: 'fake-model',
    async *chatStream(options: Captured) {
      calls.push(options)
      const base = { runId: 'r', threadId: 't', model: 'fake-model' }
      yield { type: 'RUN_STARTED', ...base, timestamp: Date.now() }
      yield {
        type: 'TEXT_MESSAGE_START',
        messageId: 'm',
        role: 'assistant',
        model: 'fake-model',
        timestamp: Date.now(),
      }
      yield {
        type: 'TEXT_MESSAGE_CONTENT',
        messageId: 'm',
        delta: reply,
        content: reply,
        model: 'fake-model',
        timestamp: Date.now(),
      }
      yield {
        type: 'TEXT_MESSAGE_END',
        messageId: 'm',
        model: 'fake-model',
        timestamp: Date.now(),
      }
      yield {
        type: 'RUN_FINISHED',
        ...base,
        finishReason: 'stop',
        timestamp: Date.now(),
      }
    },
    async structuredOutput(options: { chatOptions: Captured }) {
      calls.push(options.chatOptions)
      const prompt = JSON.stringify(options.chatOptions.messages)
      const data = respond(prompt)
      return { data, rawText: JSON.stringify(data) }
    },
  }
  return { adapter, calls }
}

async function call(name: string, input: unknown, role = 'editor') {
  const res = await handler(
    req(`/api/cms/v1/ops/${name}`, {
      method: 'POST',
      role,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    }),
  )
  // oxlint-disable-next-line typescript/no-explicit-any -- assertions probe op-specific result shapes
  const body = (await res.json()) as { result?: any; error?: { code: string } }
  return { status: res.status, result: body.result, code: body.error?.code }
}

function setup(respond: (prompt: string) => unknown) {
  const fake = fakeTextAdapter(respond)
  setupCms({
    collections: [
      {
        name: 'post',
        label: 'Posts',
        titleField: 'title',
        fields: [
          { name: 'title', label: 'Title', type: 'text' },
          { name: 'body', label: 'Body', type: 'markdown' },
        ],
      },
      {
        name: 'page',
        label: 'Pages',
        titleField: 'title',
        fields: [
          { name: 'title', label: 'Title', type: 'text' },
          { name: 'blocks', label: 'Blocks', type: 'blocks' },
        ],
      },
    ],
    blockTypes: [
      {
        type: 'hero',
        label: 'Hero',
        fields: [
          { name: 'heading', label: 'Heading', type: 'text' },
          { name: 'count', label: 'Count', type: 'number' },
        ],
      },
    ],
    ai: { textAdapter: () => fake.adapter as never },
  })
  return fake
}

describe('AI operations with a configured adapter', () => {
  it('proposeEdit merges the proposal over the current document', async () => {
    const fake = setup(() => ({ title: 'Sharper title', body: 'Body' }))
    const res = await call('proposeEdit', {
      collection: 'post',
      id: 'x',
      instruction: 'Punch up the title',
      current: { title: 'Dull', body: 'Body' },
    })
    expect(res.status).toBe(200)
    expect(res.result).toMatchObject({ title: 'Sharper title', body: 'Body' })
    expect(JSON.stringify(fake.calls)).toContain('Punch up the title')
  })

  it('editFieldWithAi returns the new value', async () => {
    const fake = setup(() => ({ value: 'Better' }))
    const res = await call('editFieldWithAi', {
      fieldName: 'title',
      fieldLabel: 'Title',
      fieldType: 'text',
      currentValue: 'Good',
      instruction: 'Improve',
      contextTitle: 'Home',
    })
    expect(res.result).toEqual({ value: 'Better' })
    expect(fake.calls[0]?.systemPrompts?.join(' ')).toContain('plain-text')
  })

  it('editBlockWithAi keeps the block shape', async () => {
    setup(() => ({ heading: 'New heading', count: 3 }))
    const res = await call('editBlockWithAi', {
      block: { _type: 'hero', heading: 'Old', count: 1 },
      instruction: 'Rewrite',
    })
    expect(res.result.block).toEqual({
      _type: 'hero',
      heading: 'New heading',
      count: 3,
    })
    expect(
      (
        await call('editBlockWithAi', {
          block: { _type: 'nope' },
          instruction: 'x',
        })
      ).code,
    ).toBe('BAD_REQUEST')
  })

  it('keeps field-restricted block data out of AI prompts and proposals', async () => {
    const fake = fakeTextAdapter(() => ({
      blocks: [
        { _type: 'hero', heading: 'Proposed', secret: 'provider-output' },
      ],
    }))
    setupCms({
      collections: [
        {
          name: 'page',
          label: 'Pages',
          titleField: 'title',
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            { name: 'blocks', label: 'Blocks', type: 'blocks' },
          ],
        },
      ],
      blockTypes: [
        {
          type: 'hero',
          label: 'Hero',
          fields: [
            { name: 'heading', label: 'Heading', type: 'text' },
            {
              name: 'secret',
              label: 'Secret',
              type: 'text',
              access: { read: ['admin'] },
            },
          ],
        },
      ],
      ai: { textAdapter: () => fake.adapter },
    })
    await commitDocument('page', 'home', {
      title: 'Home',
      blocks: [{ _type: 'hero', heading: 'Live', secret: 'private-canary' }],
    })
    const response = await call('editPageBlocks', {
      id: 'home',
      instruction: 'Rewrite the hero',
    })
    expect(response.status).toBe(200)
    expect(JSON.stringify(fake.calls)).not.toContain('private-canary')
    expect(response.result.blocks[0]).toMatchObject({ heading: 'Proposed' })
    expect(response.result.blocks[0].secret).toBeUndefined()
  })

  it('refuses AI edits of an unreadable blocks field without calling the model', async () => {
    const fake = fakeTextAdapter(() => ({ blocks: [] }))
    setupCms({
      collections: [
        {
          name: 'page',
          label: 'Pages',
          titleField: 'title',
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            {
              name: 'blocks',
              label: 'Blocks',
              type: 'blocks',
              access: { read: ['admin'] },
            },
          ],
        },
      ],
      ai: { textAdapter: () => fake.adapter },
    })
    await commitDocument('page', 'home', { title: 'Home', blocks: [] })
    expect(
      (await call('editPageBlocks', { id: 'home', instruction: 'Rewrite' }))
        .code,
    ).toBe('FORBIDDEN')
    expect(fake.calls).toEqual([])
  })

  it('editPageBlocks proposes blocks without saving them', async () => {
    setup(() => ({
      blocks: [{ _type: 'hero', heading: 'Proposed', count: 0 }],
    }))
    await commitDocument('page', 'home', {
      title: 'Home',
      blocks: [{ _type: 'hero', heading: 'Live', count: 0 }],
      published: true,
    })
    const res = await call('editPageBlocks', {
      id: 'home',
      instruction: 'Rewrite the hero',
    })
    expect(res.result.blocks).toEqual([
      expect.objectContaining({ _type: 'hero', heading: 'Proposed' }),
    ])
    expect(
      (await call('editPageBlocks', { id: 'missing', instruction: 'x' })).code,
    ).toBe('NOT_FOUND')
  })

  it('agentChat replies with the model text and describes the schema', async () => {
    const fake = setup(() => ({}))
    const res = await call('agentChat', {
      messages: [{ role: 'user', content: 'Write a post' }],
    })
    expect(res.result).toEqual({ reply: 'Staged a new post for review.' })
    const system = fake.calls[0]?.systemPrompts?.join('\n') ?? ''
    expect(system).toContain('post ("Posts")')
    expect(system).toContain('"_type": "hero"')
  })

  it('requires agent.use', async () => {
    setup(() => ({}))
    expect(
      (
        await call(
          'agentChat',
          { messages: [{ role: 'user', content: 'hi' }] },
          'viewer',
        )
      ).code,
    ).toBe('FORBIDDEN')
  })

  it('supports named agents in ai.agents with custom prompts, readOnly toolset, and runAgent()', async () => {
    const fake = fakeTextAdapter(() => ({}), 'Read-only answer.')
    setupCms({
      collections: [
        {
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: [{ name: 'title', label: 'Title', type: 'text' }],
        },
      ],
      ai: {
        textAdapter: () => fake.adapter as never,
        agents: {
          ask: {
            actor: 'crm-chat',
            toolset: 'read',
            maxIterations: 12,
            instructions: 'You are the read-only CRM Q&A assistant.',
          },
        },
      },
    })
    const res = await call('agentChat', {
      agent: 'ask',
      messages: [{ role: 'user', content: 'Who works at Cloudflare?' }],
    })
    expect(res.status).toBe(200)
    expect(res.result).toEqual({ reply: 'Read-only answer.' })
    const lastCall = fake.calls[0] as {
      systemPrompts?: Array<string>
      tools?: Array<{ name: string }>
    }
    expect(lastCall.systemPrompts).toEqual([
      'You are the read-only CRM Q&A assistant.',
    ])
    const toolNames = (lastCall.tools ?? []).map((t) => t.name)
    expect(toolNames).toContain('list_documents')
    expect(toolNames).toContain('search_documents')
    expect(toolNames).not.toContain('save_document')
    expect(toolNames).not.toContain('delete_document')

    const unknown = await call('agentChat', {
      agent: 'nonexistent',
      messages: [{ role: 'user', content: 'hi' }],
    })
    expect(unknown.code).toBe('NOT_FOUND')

    // runAgent fails closed (D7): a server-side caller must pass an explicit
    // access context or session — no admin fallback.
    const { runAgent } = await import('../src/ops')
    const direct = await runAgent(
      'ask',
      [{ role: 'user', content: 'Direct server call' }],
      { access: systemContext('test: direct runAgent call') },
    )
    expect(direct.reply).toBe('Read-only answer.')
  })
})
