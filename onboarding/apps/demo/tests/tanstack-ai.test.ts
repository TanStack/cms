import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  conversationStep,
  createOnboardingMachine,
  defineOnboarding,
} from '@tanstack/onboarding-core'
import {
  createRemoteOnboardingProvider,
  parseOnboardingGenerateRequest,
  runOnboardingTurn,
} from '@tanstack/onboarding-ai'
import {
  bindOnboardingServerTools,
  createTanstackAiOnboardingHandler,
  generateWithTanstackAi,
  runOnboardingChat,
} from '../src/onboarding-tanstack-ai'

// The TanStack AI binding is a demo reference example now (§5.5): the ai
// package compiles/tests without `@tanstack/ai`, and these tests live with the
// binding that depends on it.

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
      const base = { model: 'mock-1', timestamp: 0 }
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

describe('TanStack AI onboarding binding (demo reference example)', () => {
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
    const machine = createOnboardingMachine(interestsFlow(), {
      tools: [
        {
          name: 'set_interests',
          description: 'Set interests',
          parameters: z.object({ interests: z.array(z.string()).min(1) }),
          execute: (args, ctx) => {
            ctx.setValues({ interests: args.interests })
            return { saved: args.interests }
          },
        },
      ],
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
    expect(machine.state.values.interests).toEqual(['basketball', 'hiking'])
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
    expect(JSON.stringify(seen[1]!.systemPrompts)).toContain('basketball')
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
      { adapter: {}, ai: ai as never },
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

  it('binds server tools and runs chat via an injected ai module', async () => {
    const flow = defineOnboarding({
      id: 'product',
      steps: [
        conversationStep({
          id: 'interests',
          collect: z.object({ interests: z.array(z.string()).min(1) }),
        }),
      ],
    })
    const machine = createOnboardingMachine(flow, {})

    const toolResults: Array<{ name: string; ok: boolean }> = []
    const fakeAi = {
      maxIterations: (n: number) => ({ max: n }),
      toolDefinition: (config: {
        name: string
        description: string
        inputSchema: unknown
      }) => ({
        server: (execute: (input: unknown) => Promise<unknown>) => ({
          name: config.name,
          description: config.description,
          execute,
        }),
      }),
      chat: async ({
        tools,
      }: {
        tools: Array<{
          name: string
          execute: (input: unknown) => Promise<unknown>
        }>
      }) => {
        const setField = tools.find((t) => t.name === 'set_field')
        expect(setField).toBeTruthy()
        await setField!.execute({ path: 'interests', value: ['hiking'] })
        return { text: 'Logged hiking as an interest.', chunks: [] }
      },
    }

    const tools = await bindOnboardingServerTools(machine, {
      toolAllowlist: ['set_field', 'validate'],
      toolResults: toolResults as never,
      ai: fakeAi as never,
    })
    expect(tools.some((t) => t.name === 'set_field')).toBe(true)

    const turn = await runOnboardingChat({
      machine,
      adapter: {},
      userMessage: 'I hike a lot',
      toolAllowlist: ['set_field', 'validate'],
      ai: fakeAi as never,
    })

    expect(turn.message).toContain('hiking')
    expect(machine.state.values.interests).toEqual(['hiking'])
    expect(turn.toolResults.some((r) => r.name === 'set_field' && r.ok)).toBe(
      true,
    )
  })
})
