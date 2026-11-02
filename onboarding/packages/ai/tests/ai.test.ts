import { describe, expect, it, beforeEach } from 'vitest'
import { z } from 'zod'
import {
  conversationStep,
  createOnboardingMachine,
  defineOnboarding,
  formStep,
  registerTool,
  resetOnboardingRegistries,
} from '@tanstack/onboarding-core'
import {
  ONBOARDING_SYSTEM_TOOLS,
  buildOnboardingSystemPrompt,
  createScriptedOnboardingProvider,
  runOnboardingTurn,
  systemToolCatalog,
} from '../src/index'

beforeEach(() => {
  resetOnboardingRegistries()
})

describe('onboarding-ai', () => {
  it('exposes validate in the system tool set', () => {
    expect(ONBOARDING_SYSTEM_TOOLS).toContain('validate')
    expect(systemToolCatalog().some((t) => t.name === 'validate')).toBe(true)
  })

  it('assembles prepend/append prompt extensions', () => {
    const flow = defineOnboarding({
      id: 'product',
      kind: 'product',
      systemPrompt: {
        prepend: 'Persona: friendly shop guide.',
        append: 'Domain: coffee inventory.',
      },
      steps: [formStep({ id: 'name', fields: [{ name: 'shopName' }] })],
    })
    const prompt = buildOnboardingSystemPrompt({
      flow,
      stepPrompt: { append: 'Ask for the shop name first.' },
      runtimeContext: 'Current step: name',
    })
    expect(prompt).toContain('Persona: friendly shop guide.')
    expect(prompt).toContain('Domain: coffee inventory.')
    expect(prompt).toContain('Ask for the shop name first.')
    expect(prompt).toContain('validate')
  })

  it('runs a scripted turn that sets fields via system tools', async () => {
    registerTool({
      name: 'set_interests',
      description: 'Set interests',
      execute: (args, ctx) => {
        // machine set happens in provider toolCalls via set_field in this test
        return { ...ctx.values, ...args }
      },
    })

    const flow = defineOnboarding({
      id: 'product',
      kind: 'product',
      steps: [
        conversationStep({
          id: 'interests',
          namespace: 'interests',
          collect: z.object({ interests: z.array(z.string()).min(1) }),
          tools: ['set_interests', 'set_field', 'validate', 'advance_step'],
        }),
      ],
    })
    const machine = createOnboardingMachine(flow, {
      persistence: null,
      onComplete: async () => {},
    })

    const provider = createScriptedOnboardingProvider([
      {
        match: /basketball/i,
        reply: 'Got it — basketball it is.',
        toolCalls: [
          {
            name: 'set_field',
            arguments: { path: 'interests', value: ['basketball'] },
          },
          { name: 'validate', arguments: { namespace: 'interests' } },
          { name: 'advance_step', arguments: {} },
        ],
      },
    ])

    const turn = await runOnboardingTurn({
      machine,
      provider,
      userMessage: 'I like basketball',
      toolAllowlist: [
        'set_field',
        'validate',
        'advance_step',
        'get_flow_state',
        'complete_flow',
      ],
    })

    expect(turn.message).toContain('basketball')
    expect(machine.values.interests).toEqual(['basketball'])
    expect(turn.toolResults.some((r) => r.name === 'set_field' && r.ok)).toBe(
      true,
    )
  })
})
