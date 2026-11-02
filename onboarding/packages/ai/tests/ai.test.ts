import { describe, expect, it } from 'vitest'
import { defineOnboarding, formStep } from '@tanstack/onboarding-core'
import {
  ONBOARDING_SYSTEM_TOOLS,
  buildOnboardingSystemPrompt,
  systemToolCatalog,
} from '../src/index'

describe('onboarding-ai stubs', () => {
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
    expect(prompt).toContain('Current step: name')
  })
})
