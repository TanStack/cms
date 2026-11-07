import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  controlStep,
  conversationStep,
  createOnboardingMachine,
  defineOnboarding,
  formStep,
} from '@tanstack/onboarding-core'
import {
  ONBOARDING_SYSTEM_TOOLS,
  assembleOnboardingSystemPrompt,
  buildOnboardingSystemPrompt,
  createScriptedOnboardingProvider,
  executeAppTool,
  executeSystemTool,
  runOnboardingTurn,
  systemToolCatalog,
} from '../src/index'
import type { OnboardingAiProvider, ToolCall } from '../src/index'

describe('onboarding-ai', () => {
  it('exposes validate in the system tool set', () => {
    expect(ONBOARDING_SYSTEM_TOOLS).toContain('validate')
    expect(systemToolCatalog().some((t) => t.name === 'validate')).toBe(true)
  })

  it('assembles prepend/append prompt extensions', () => {
    const flow = defineOnboarding({
      id: 'product',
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
    const flow = defineOnboarding({
      id: 'product',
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
      
      onComplete: async () => {},
      tools: [
        {
          name: 'set_interests',
          description: 'Set interests',
          execute: (args, ctx) => {
            // machine set happens in provider toolCalls via set_field in this test
            return { ...ctx.values, ...args }
          },
        },
      ],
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
    expect(machine.state.values.interests).toEqual(['basketball'])
    expect(turn.toolResults.some((r) => r.name === 'set_field' && r.ok)).toBe(
      true,
    )
  })

  it('rejects malformed app-tool arguments against the Standard Schema (C4)', async () => {
    const flow = defineOnboarding({
      id: 'product',
      steps: [
        conversationStep({
          id: 'interests',
          collect: z.object({ interests: z.array(z.string()).min(1) }),
          tools: ['set_interests'],
        }),
      ],
    })
    const machine = createOnboardingMachine(flow, {
      
      tools: [
        {
          name: 'set_interests',
          description: 'Set interests',
          parameters: z.object({
            interests: z.array(z.string().min(1)).min(1),
          }),
          execute: (args, ctx) => {
            ctx.setValue('interests', args.interests)
            return args
          },
        },
      ],
    })

    // Model sent a string where an array of strings is required.
    const bad = await executeAppTool(machine, {
      name: 'set_interests',
      arguments: { interests: 'basketball' },
    })
    expect(bad.ok).toBe(false)
    const badResult = bad.result as {
      error: string
      issues: Array<{ path: string; message: string }>
    }
    expect(badResult.error).toContain('Invalid arguments')
    expect(badResult.issues.length).toBeGreaterThan(0)
    expect(badResult.issues[0]?.path).toBe('interests')
    expect(machine.state.values.interests).toBeUndefined()

    const good = await executeAppTool(machine, {
      name: 'set_interests',
      arguments: { interests: ['basketball'] },
    })
    expect(good.ok).toBe(true)
    expect(machine.state.values.interests).toEqual(['basketball'])
  })

  it('constrains set_field to writable paths from the flow definition (C5)', async () => {
    const flow = defineOnboarding({
      id: 'writable',
      steps: [
        formStep({
          id: 'profile',
          fields: [{ name: 'displayName' }, { name: 'plan', readOnly: true }],
        }),
        controlStep({
          id: 'teams',
          control: 'sports.teamPicker',
          path: 'teamIds',
          optional: true,
        }),
        conversationStep({
          id: 'interests',
          collect: z.object({ interests: z.array(z.string()).min(1) }),
        }),
      ],
    })
    const machine = createOnboardingMachine(flow, {
      
      controls: [{ id: 'sports.teamPicker' }],
    })

    const formField = await executeSystemTool(machine, {
      name: 'set_field',
      arguments: { path: 'displayName', value: 'Jack' },
    })
    expect(formField.ok).toBe(true)
    const controlPath = await executeSystemTool(machine, {
      name: 'set_field',
      arguments: { path: 'teamIds', value: ['sea'] },
    })
    expect(controlPath.ok).toBe(true)
    const collectKey = await executeSystemTool(machine, {
      name: 'set_field',
      arguments: { path: 'interests', value: ['nba'] },
    })
    expect(collectKey.ok).toBe(true)

    const readOnly = await executeSystemTool(machine, {
      name: 'set_field',
      arguments: { path: 'plan', value: 'pro' },
    })
    expect(readOnly.ok).toBe(false)
    expect((readOnly.result as { error: string }).error).toContain(
      'not a writable field',
    )
    expect(machine.state.values.plan).toBe('')

    const unknown = await executeSystemTool(machine, {
      name: 'set_field',
      arguments: { path: 'isAdmin', value: true },
    })
    expect(unknown.ok).toBe(false)
    expect(machine.state.values.isAdmin).toBeUndefined()
  })

  it('runOnboardingTurn requires a provider (adapters stay in the TanStack AI reference binding)', async () => {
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
    // runOnboardingTurn is provider-only (B6); the `@tanstack/ai` adapter path
    // lives outside this package now (§5.5 — the demo reference binding).
    await expect(
      runOnboardingTurn({ machine, userMessage: 'hi' } as never),
    ).rejects.toThrow(/requires a provider/)
  })

  it('builds the prompt from the filtered tool set, not the whole catalog (F8.2)', () => {
    const flow = defineOnboarding({
      id: 'product',
      steps: [
        conversationStep({
          id: 'interests',
          collect: z.object({ interests: z.array(z.string()).min(1) }),
          tools: ['set_interests'],
        }),
      ],
    })
    const machine = createOnboardingMachine(flow, {
      tools: [{ name: 'set_interests', description: 'Set interests' }],
    })
    // Only get_flow_state + the app tool are offered this turn.
    const prompt = assembleOnboardingSystemPrompt(machine, [
      'get_flow_state',
      'set_interests',
    ])
    // The tool section lists exactly the offered tools (as `- name: …` lines).
    expect(prompt).toContain('- get_flow_state:')
    expect(prompt).toContain('- set_interests:')
    // Not offered this turn → no tool line for them (base-prompt prose aside).
    expect(prompt).not.toContain('- complete_flow:')
    expect(prompt).not.toContain('- skip_optional_step:')
  })

  it('set_field validates the value against the field schema and does not write on failure (F8.3)', async () => {
    const flow = defineOnboarding({
      id: 'validated-set',
      steps: [
        formStep({
          id: 'profile',
          fields: [{ name: 'email', inputType: 'email', schema: z.email() }],
        }),
      ],
    })
    const machine = createOnboardingMachine(flow, {})

    const bad = await executeSystemTool(machine, {
      name: 'set_field',
      arguments: { path: 'email', value: 'not-an-email' },
    })
    expect(bad.ok).toBe(false)
    const result = bad.result as {
      error: string
      issues: Array<{ path: string; message: string }>
    }
    expect(result.error).toMatch(/invalid/i)
    expect(result.issues.length).toBeGreaterThan(0)
    // The invalid value did NOT land.
    expect(machine.state.values.email).toBe('')

    const ok = await executeSystemTool(machine, {
      name: 'set_field',
      arguments: { path: 'email', value: 'jack@example.com' },
    })
    expect(ok.ok).toBe(true)
    expect(machine.state.values.email).toBe('jack@example.com')
  })

  it('pauses gated tools for approval; a denial is a readable result, not a throw (F8.1)', async () => {
    const flow = defineOnboarding({
      id: 'approval-flow',
      steps: [
        conversationStep({
          id: 'wrap',
          tools: ['complete_flow'],
        }),
      ],
    })
    const machine = createOnboardingMachine(flow, { onComplete: async () => {} })

    const approvals: Array<string> = []
    // Provider asks to complete the flow; complete_flow is gated this turn.
    const provider: OnboardingAiProvider = {
      generate: async ({ messages }) => {
        const last = messages[messages.length - 1]
        if (last?.role === 'tool') return { message: 'Understood.' }
        return {
          message: 'Completing.',
          toolCalls: [{ name: 'complete_flow' } as ToolCall],
        }
      },
    }

    // Deny: complete_flow never runs, the flow stays incomplete, result is readable.
    const denied = await runOnboardingTurn({
      machine,
      provider,
      userMessage: 'done',
      toolAllowlist: ['complete_flow'],
      requireApprovalFor: ['complete_flow'],
      onApproval: ({ call }) => {
        approvals.push(call.name)
        return false
      },
    })
    expect(approvals).toEqual(['complete_flow'])
    expect(machine.complete).toBe(false)
    const denialResult = denied.toolResults.find(
      (r) => r.name === 'complete_flow',
    )
    expect(denialResult?.ok).toBe(false)
    expect(
      (denialResult?.result as { approvalDenied?: boolean }).approvalDenied,
    ).toBe(true)

    // Approve: now it runs and the flow completes.
    await runOnboardingTurn({
      machine,
      provider,
      userMessage: 'yes really',
      toolAllowlist: ['complete_flow'],
      requireApprovalFor: ['complete_flow'],
      onApproval: () => true,
    })
    expect(machine.complete).toBe(true)
  })
})
