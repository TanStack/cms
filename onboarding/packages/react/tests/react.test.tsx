import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from '@testing-library/react'
import { z } from 'zod'
import {
  defineOnboarding,
  formStep,
  accountFields,
  resetOnboardingRegistries,
} from '@tanstack/onboarding-core'
import { OnboardingWizard } from '../src/index'

beforeEach(() => {
  resetOnboardingRegistries()
})

afterEach(() => {
  cleanup()
})

const flow = defineOnboarding({
  id: 'account-setup',
  kind: 'account',
  steps: [
    formStep({
      id: 'profile',
      namespace: 'account',
      title: 'Your account',
      fields: accountFields({
        include: ['firstName', 'email', 'password'],
        schemas: {
          email: z.email(),
          password: z.string().min(8),
        },
      }),
      submit: 'app.createAccount',
    }),
  ],
})

describe('OnboardingWizard', () => {
  it('renders a Form step with TanStack Form fields', () => {
    render(
      <OnboardingWizard
        flow={flow}
        options={{
          persistence: null,
          submits: { 'app.createAccount': async () => {} },
          onComplete: async () => {},
        }}
      />,
    )
    expect(screen.getByText(/Step 1 of 1: Your account/)).toBeTruthy()
    expect(screen.getByLabelText('First name')).toBeTruthy()
    expect(screen.getByLabelText('Email')).toBeTruthy()
  })

  it('completes account setup after valid submit', async () => {
    const created: { current: Record<string, unknown> | null } = {
      current: null,
    }
    render(
      <OnboardingWizard
        flow={flow}
        options={{
          persistence: null,
          submits: {
            'app.createAccount': async (values) => {
              created.current = values
            },
          },
          onComplete: async () => {},
        }}
      />,
    )

    fireEvent.change(screen.getByLabelText('First name'), {
      target: { value: 'Jack' },
    })
    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: 'jack@example.com' },
    })
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'hunter2ok' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))

    await waitFor(() => {
      expect(screen.getByText(/You.re all set/)).toBeTruthy()
    })
    expect(created.current?.email).toBe('jack@example.com')
  })
})
