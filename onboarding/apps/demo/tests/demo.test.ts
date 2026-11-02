import { describe, expect, it } from 'vitest'
import { createOnboardingMachine } from '@tanstack/onboarding-core'
import {
  ONBOARDING_SYSTEM_TOOLS,
  buildOnboardingSystemPrompt,
} from '@tanstack/onboarding-ai'
import { accountSetup, mergedDemo, productSetup } from '../src/flows'

describe('onboarding-demo flows', () => {
  it('keeps account and product setups independent', () => {
    expect(accountSetup.kind).toBe('account')
    expect(productSetup.kind).toBe('product')
  })

  it('supports namespaced validate on a merged flow', () => {
    const machine = createOnboardingMachine(mergedDemo, {
      seedContext: { auth: { email: 'jack@example.com', givenName: 'Jack' } },
      initialValues: {
        firstName: 'Jack',
        lastName: 'Herrington',
        email: 'jack@example.com',
        password: 'correct-horse',
      },
    })
    expect(machine.validate({ namespace: 'account' }).ok).toBe(true)
    expect(machine.validate({ namespace: 'interests' }).ok).toBe(true)
    expect(machine.validate().ok).toBe(true)
  })

  it('wires optional AI prompt + system tools', () => {
    expect(ONBOARDING_SYSTEM_TOOLS).toContain('validate')
    const prompt = buildOnboardingSystemPrompt({ flow: productSetup })
    expect(prompt).toContain('sports interests')
  })
})
