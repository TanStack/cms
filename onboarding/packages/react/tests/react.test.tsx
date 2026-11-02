import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { defineOnboarding, formStep } from '@tanstack/onboarding-core'
import { OnboardingWizard } from '../src/index'

const flow = defineOnboarding({
  id: 'account-setup',
  kind: 'account',
  steps: [
    formStep({
      id: 'profile',
      namespace: 'account',
      fields: [{ name: 'email', label: 'Email' }],
    }),
  ],
})

describe('OnboardingWizard', () => {
  it('renders the current step stub', () => {
    const { getByText, container } = render(<OnboardingWizard flow={flow} />)
    expect(getByText(/Step 1 of 1: profile/)).toBeTruthy()
    expect(
      container.querySelector('[data-onboarding-flow="account-setup"]'),
    ).toBeTruthy()
  })
})
