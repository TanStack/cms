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
} from '../src/index'
import type { OnboardingGenerateRequest } from '../src/index'

// Note: the TanStack-AI-backed handler tests (generateWithTanstackAi,
// createTanstackAiOnboardingHandler) moved to the demo with the binding itself
// (§5.5) — this package's remote seam is provider-neutral JSON.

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

describe('remote provider seam', () => {
  it('sends a JSON-only request: system prompt, conversation, JSON Schema tools', async () => {
    const machine = createOnboardingMachine(interestsFlow(), {
      tools: [
        {
          name: 'set_interests',
          description: 'Set interests',
          parameters: z.object({ interests: z.array(z.string()).min(1) }),
        },
      ],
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
