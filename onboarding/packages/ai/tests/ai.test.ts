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
  bindOnboardingServerTools,
  buildOnboardingSystemPrompt,
  createScriptedOnboardingProvider,
  executeAppTool,
  executeSystemTool,
  runOnboardingChat,
  runOnboardingTurn,
  systemToolCatalog,
} from '../src/index'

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
      kind: 'product',
      steps: [
        conversationStep({
          id: 'interests',
          collect: z.object({ interests: z.array(z.string()).min(1) }),
          tools: ['set_interests'],
        }),
      ],
    })
    const machine = createOnboardingMachine(flow, {
      persistence: null,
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
      kind: 'custom',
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
    const machine = createOnboardingMachine(flow, { persistence: null })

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

  it('binds TanStack AI server tools and runs chat via injected ai module', async () => {
    const flow = defineOnboarding({
      id: 'product',
      kind: 'product',
      steps: [
        conversationStep({
          id: 'interests',
          collect: z.object({ interests: z.array(z.string()).min(1) }),
        }),
      ],
    })
    const machine = createOnboardingMachine(flow, { persistence: null })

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
        await setField!.execute({
          path: 'interests',
          value: ['hiking'],
        })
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

  it('runOnboardingTurn requires a provider; adapters stay server-side in runOnboardingChat', async () => {
    const flow = defineOnboarding({
      id: 'product',
      kind: 'product',
      steps: [
        conversationStep({
          id: 'interests',
          collect: z.object({ interests: z.array(z.string()).min(1) }),
        }),
      ],
    })
    const machine = createOnboardingMachine(flow, { persistence: null })
    const fakeAi = {
      maxIterations: (n: number) => ({ max: n }),
      toolDefinition: (config: { name: string; description: string }) => ({
        server: (execute: (input: unknown) => Promise<unknown>) => ({
          name: config.name,
          description: config.description,
          execute,
        }),
      }),
      chat: async () => ({ text: 'ok from adapter path', chunks: [] }),
    }

    // runOnboardingTurn no longer takes an adapter (B6) — it is provider-only.
    await expect(
      runOnboardingTurn({
        machine,
        userMessage: 'hi',
      } as never),
    ).rejects.toThrow(/requires a provider/)

    // Server-side adapter path: call runOnboardingChat directly (injected ai).
    const turn = await runOnboardingChat({
      machine,
      adapter: { id: 'fake' },
      userMessage: 'hi',
      toolAllowlist: ['get_flow_state'],
      ai: fakeAi as never,
    })
    expect(turn.message).toBe('ok from adapter path')
  })
})
