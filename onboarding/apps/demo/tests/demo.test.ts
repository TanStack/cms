import { describe, expect, it } from 'vitest'
import { createOnboardingMachine } from '@tanstack/onboarding-core'
import {
  ONBOARDING_SYSTEM_TOOLS,
  buildOnboardingSystemPrompt,
} from '@tanstack/onboarding-ai'
import { accountSetup, mergedDemo, productSetup } from '../src/flows'
import { setInterestsTool } from '../src/flows/product'
import { teamPickerControl } from '../src/controls/team-picker'
import { createDemoProvider } from '../src/provider'
import { runOnboardingTurn } from '@tanstack/onboarding-ai'

describe('onboarding-demo flows', () => {
  it('keeps account and product setups independent', () => {
    expect(accountSetup.kind).toBe('account')
    expect(productSetup.kind).toBe('product')
  })

  it('supports namespaced validate on a merged flow', async () => {
    const machine = createOnboardingMachine(mergedDemo, {
      persistence: null,
      seedContext: {
        auth: {
          email: 'jack@example.com',
          givenName: 'Jack',
          familyName: 'Herrington',
        },
      },
      initialValues: {
        firstName: 'Jack',
        lastName: 'Herrington',
        email: 'jack@example.com',
        password: 'correct-horse',
        interests: ['nba'],
      },
    })
    expect((await machine.validate({ namespace: 'account' })).ok).toBe(true)
    expect((await machine.validate({ namespace: 'interests' })).ok).toBe(true)
  })

  it('scripted provider sets interests through system tools', async () => {
    expect(ONBOARDING_SYSTEM_TOOLS).toContain('validate')
    const prompt = buildOnboardingSystemPrompt({ flow: productSetup })
    expect(prompt).toContain('sports interests')

    const machine = createOnboardingMachine(productSetup, {
      persistence: null,
      onComplete: async () => {},
      controls: [teamPickerControl],
      tools: [setInterestsTool],
    })
    const turn = await runOnboardingTurn({
      machine,
      provider: createDemoProvider(),
      userMessage: 'I like basketball and hiking',
    })
    expect(turn.message.toLowerCase()).toMatch(/interest|nice|saved/)
    expect(machine.state.values.interests).toEqual(['basketball', 'hiking'])
  })
})
