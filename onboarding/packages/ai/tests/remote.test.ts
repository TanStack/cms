import { beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  conversationStep,
  createOnboardingMachine,
  defineOnboarding,
  registerTool,
  resetOnboardingRegistries,
} from '@tanstack/onboarding-core'
import {
  createRemoteOnboardingProvider,
  createTanstackAiOnboardingHandler,
  generateWithTanstackAi,
  parseOnboardingGenerateRequest,
  runOnboardingTurn,
} from '../src/index'
import type { OnboardingGenerateRequest } from '../src/index'

type MockRound =
  | {
      text?: string
      toolCalls?: Array<{ id: string; name: string; args: object }>
    }
  | { error: string }

type SeenOptions = {
  messages: Array<{
    role: string
    content: unknown
    toolCalls?: Array<{
      id: string
      function: { name: string; arguments: string }
    }>
    toolCallId?: string
  }>
  tools?: Array<{ name: string; inputSchema?: unknown; execute?: unknown }>
  systemPrompts?: Array<unknown>
}

/** Minimal `@tanstack/ai` text adapter that replays scripted rounds. */
function mockAdapter(rounds: Array<MockRound>) {
  const seen: Array<SeenOptions> = []
  const adapter = {
    kind: 'text' as const,
    name: 'mock',
    model: 'mock-1',
    '~types': {},
    async *chatStream(options: SeenOptions) {
      seen.push(
        structuredClone({
          messages: options.messages,
          systemPrompts: options.systemPrompts,
          tools: options.tools?.map(({ name, inputSchema, execute }) => ({
            name,
            inputSchema,
            execute: typeof execute,
          })),
        }),
      )
      const round = rounds[seen.length - 1] ?? { text: 'ok' }
      const base = { model: 'mock-1', timestamp: Date.now() }
      yield { type: 'RUN_STARTED', runId: 'r', threadId: 't', ...base }
      if ('error' in round) {
        yield {
          type: 'RUN_ERROR',
          message: round.error,
          error: { message: round.error },
          ...base,
        }
        return
      }
      if (round.text) {
        yield {
          type: 'TEXT_MESSAGE_START',
          messageId: 'm',
          role: 'assistant',
          ...base,
        }
        yield {
          type: 'TEXT_MESSAGE_CONTENT',
          messageId: 'm',
          delta: round.text,
          ...base,
        }
        yield { type: 'TEXT_MESSAGE_END', messageId: 'm', ...base }
      }
      for (const [index, call] of (round.toolCalls ?? []).entries()) {
        const json = JSON.stringify(call.args)
        yield {
          type: 'TOOL_CALL_START',
          toolCallId: call.id,
          toolCallName: call.name,
          toolName: call.name,
          index,
          ...base,
        }
        yield {
          type: 'TOOL_CALL_ARGS',
          toolCallId: call.id,
          delta: json.slice(0, 5),
          ...base,
        }
        yield {
          type: 'TOOL_CALL_ARGS',
          toolCallId: call.id,
          delta: json.slice(5),
          ...base,
        }
        yield {
          type: 'TOOL_CALL_END',
          toolCallId: call.id,
          toolCallName: call.name,
          ...base,
        }
      }
      yield {
        type: 'RUN_FINISHED',
        runId: 'r',
        threadId: 't',
        finishReason: round.toolCalls?.length ? 'tool_calls' : 'stop',
        ...base,
      }
    },
    async structuredOutput() {
      throw new Error('not used')
    },
  }
  return { adapter, seen }
}

function interestsFlow() {
  return defineOnboarding({
    id: 'product',
    kind: 'product',
    steps: [
      conversationStep({
        id: 'interests',
        namespace: 'interests',
        collect: z.object({ interests: z.array(z.string()).min(1) }),
        tools: ['set_interests'],
      }),
    ],
  })
}

/** Simulates the wire: only JSON survives a server-function hop. */
const overTheWire = <T>(value: T): T => JSON.parse(JSON.stringify(value))

beforeEach(() => {
  resetOnboardingRegistries()
})

describe('remote provider seam', () => {
  it('sends a JSON-only request: system prompt, conversation, JSON Schema tools', async () => {
    registerTool({
      name: 'set_interests',
      description: 'Set interests',
      parameters: z.object({ interests: z.array(z.string()).min(1) }),
    })
    const machine = createOnboardingMachine(interestsFlow(), {
      persistence: null,
    })
    const requests: Array<OnboardingGenerateRequest> = []
    const provider = createRemoteOnboardingProvider({
      call: async (request) => {
        requests.push(request)
        return { message: 'hello' }
      },
    })

    await runOnboardingTurn({
      machine,
      provider,
      userMessage: 'hi',
      history: [{ role: 'system', content: 'stale system' }],
      toolAllowlist: ['set_field', 'set_interests'],
    })

    const [request] = requests
    expect(overTheWire(request)).toEqual(request)
    expect(request!.system).toContain('onboarding wizard')
    expect(request!.messages).toEqual([{ role: 'user', content: 'hi' }])
    const setInterests = request!.tools.find((t) => t.name === 'set_interests')
    expect(setInterests?.inputSchema).toMatchObject({
      type: 'object',
      properties: { interests: { type: 'array', items: { type: 'string' } } },
    })
    expect(
      request!.tools.find((t) => t.name === 'set_field')?.inputSchema,
    ).toMatchObject({
      required: ['path', 'value'],
    })
  })

  it('generateWithTanstackAi returns tool calls without executing them', async () => {
    const { adapter, seen } = mockAdapter([
      {
        text: 'Saving that.',
        toolCalls: [
          {
            id: 'call_1',
            name: 'set_field',
            args: { path: 'interests', value: ['hiking'] },
          },
        ],
      },
    ])
    const response = await generateWithTanstackAi(
      {
        system: 'SYSTEM PROMPT',
        messages: [{ role: 'user', content: 'I hike' }],
        tools: [
          {
            name: 'set_field',
            description: 'Set',
            inputSchema: { type: 'object', properties: {} },
          },
        ],
      },
      { adapter },
    )

    expect(response).toEqual({
      message: 'Saving that.',
      toolCalls: [
        {
          id: 'call_1',
          name: 'set_field',
          arguments: { path: 'interests', value: ['hiking'] },
        },
      ],
    })
    expect(seen).toHaveLength(1)
    expect(seen[0]!.systemPrompts).toEqual(['SYSTEM PROMPT'])
    expect(seen[0]!.tools).toEqual([
      {
        name: 'set_field',
        inputSchema: { type: 'object', properties: {} },
        execute: 'undefined',
      },
    ])
  })

  it('runs a full turn: server picks tools, browser executes, results pair by id', async () => {
    registerTool({
      name: 'set_interests',
      description: 'Set interests',
      parameters: z.object({ interests: z.array(z.string()).min(1) }),
      execute: (args, ctx) => {
        ctx.setValues({ interests: args.interests })
        return { saved: args.interests }
      },
    })
    const machine = createOnboardingMachine(interestsFlow(), {
      persistence: null,
    })
    const { adapter, seen } = mockAdapter([
      {
        toolCalls: [
          {
            id: 'toolu_a',
            name: 'set_interests',
            args: { interests: ['basketball', 'hiking'] },
          },
          { id: 'toolu_b', name: 'validate', args: { namespace: 'interests' } },
        ],
      },
      { text: 'Saved basketball and hiking.' },
    ])
    const handler = createTanstackAiOnboardingHandler({ adapter })
    const provider = createRemoteOnboardingProvider({
      call: async (request, context) =>
        overTheWire(
          await handler(
            parseOnboardingGenerateRequest(overTheWire(request)),
            context,
          ),
        ),
    })

    const turn = await runOnboardingTurn({
      machine,
      provider,
      userMessage: 'I like basketball and hiking',
      toolAllowlist: ['set_field', 'validate', 'set_interests'],
    })

    expect(turn.message).toBe('Saved basketball and hiking.')
    expect(machine.values.interests).toEqual(['basketball', 'hiking'])
    expect(turn.toolResults.map((r) => [r.name, r.ok])).toEqual([
      ['set_interests', true],
      ['validate', true],
    ])

    const second = seen[1]!.messages
    expect(second.map((m) => m.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'tool',
    ])
    expect(second[1]!.toolCalls?.map((c) => c.id)).toEqual([
      'toolu_a',
      'toolu_b',
    ])
    expect(second.slice(2).map((m) => m.toolCallId)).toEqual([
      'toolu_a',
      'toolu_b',
    ])
    // Fresh wizard state is in the system prompt for the follow-up round.
    expect(JSON.stringify(seen[1]!.systemPrompts)).toContain('basketball')

    // Next turn: history carries the paired calls so the provider sees no dangling tool_use.
    await runOnboardingTurn({
      machine,
      provider,
      history: turn.messages,
      userMessage: 'thanks',
    })
    expect(seen[2]!.messages.map((m) => m.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'tool',
      'assistant',
      'user',
    ])
  })

  it('drops unanswered tool calls from history before calling the model', async () => {
    const { adapter, seen } = mockAdapter([{ text: 'ok' }])
    await generateWithTanstackAi(
      {
        system: 's',
        messages: [
          { role: 'user', content: 'hi' },
          {
            role: 'assistant',
            content: '',
            toolCalls: [{ id: 'orphan', name: 'validate' }],
          },
          { role: 'user', content: 'still there?' },
        ],
        tools: [],
      },
      { adapter },
    )
    expect(seen[0]!.messages.map((m) => m.role)).toEqual(['user', 'user'])
  })

  it('surfaces model errors', async () => {
    const { adapter } = mockAdapter([{ error: 'rate limited' }])
    await expect(
      generateWithTanstackAi(
        { system: 's', messages: [{ role: 'user', content: 'x' }], tools: [] },
        { adapter },
      ),
    ).rejects.toThrow('rate limited')
  })

  it('parses streamed tool arguments when the end chunk carries no input', async () => {
    const chunks = [
      { type: 'TEXT_MESSAGE_CONTENT', delta: 'Saving.' },
      { type: 'TOOL_CALL_START', toolCallId: 'a', toolName: 'set_field' },
      {
        type: 'TOOL_CALL_ARGS',
        toolCallId: 'a',
        delta: '{"path":"interests",',
      },
      { type: 'TOOL_CALL_ARGS', toolCallId: 'a', delta: '"value":["hiking"]}' },
      { type: 'TOOL_CALL_END', toolCallId: 'a' },
      { type: 'TOOL_CALL_START', toolCallId: 'b', toolCallName: 'validate' },
      { type: 'TOOL_CALL_END', toolCallId: 'b' },
      { type: 'TOOL_CALL_START', toolCallId: 'c', toolCallName: 'validate' },
      { type: 'TOOL_CALL_ARGS', toolCallId: 'c', delta: '{not json' },
      { type: 'TOOL_CALL_START', toolCallId: 'd', toolCallName: 'validate' },
      { type: 'TOOL_CALL_ARGS', toolCallId: 'd', delta: '[1, 2]' },
      { type: 'TOOL_CALL_ARGS', toolCallId: 'unknown', delta: '{}' },
    ]
    const ai = {
      maxIterations: (n: number) => ({ max: n }),
      toolDefinition: (config: { name: string; description: string }) => ({
        server: (execute: (input: unknown) => unknown) => ({
          ...config,
          execute,
        }),
      }),
      chat: () =>
        (async function* () {
          yield* chunks
        })(),
    }
    const response = await generateWithTanstackAi(
      { system: 's', messages: [{ role: 'user', content: 'x' }], tools: [] },
      { adapter: {}, ai },
    )
    expect(response).toEqual({
      message: 'Saving.',
      toolCalls: [
        {
          id: 'a',
          name: 'set_field',
          arguments: { path: 'interests', value: ['hiking'] },
        },
        { id: 'b', name: 'validate', arguments: {} },
        { id: 'c', name: 'validate', arguments: {} },
        { id: 'd', name: 'validate', arguments: {} },
      ],
    })
  })

  it('parseOnboardingGenerateRequest rejects malformed input', () => {
    expect(() => parseOnboardingGenerateRequest(null)).toThrow(
      /expected an object/,
    )
    expect(() =>
      parseOnboardingGenerateRequest({
        system: 's',
        messages: [{ role: 'system', content: 'x' }],
        tools: [],
      }),
    ).toThrow(/role/)
    expect(() =>
      parseOnboardingGenerateRequest({
        system: 's',
        messages: [],
        tools: [{ name: 'x' }],
      }),
    ).toThrow(/inputSchema/)
    expect(
      parseOnboardingGenerateRequest({
        system: 's',
        messages: [{ role: 'user', content: 'hi', extra: 'dropped' }],
        tools: [],
      }),
    ).toEqual({
      system: 's',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
    })
  })
})
