import { describe, expect, it, afterEach } from 'vitest'
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from '@testing-library/react'
import { z } from 'zod'
import {
  createOnboardingMachine,
  defineOnboarding,
  formStep,
} from '@tanstack/onboarding-core'
import type { FormStepDef } from '@tanstack/onboarding-core'
import {
  AccountFieldGroup,
  OnboardingFormStep,
  OnboardingWizard,
  useFieldContext,
  useOnboardingForm,
} from '../src/index'
import type { OnboardingFieldComponentProps } from '../src/index'

afterEach(() => {
  cleanup()
})

const prefsFlow = defineOnboarding({
  id: 'prefs-flow',
  kind: 'custom',
  steps: [
    formStep({
      id: 'prefs',
      title: 'Preferences',
      fields: [
        { name: 'bio', label: 'Bio', inputType: 'textarea', required: false },
        {
          name: 'newsletter',
          label: 'Newsletter',
          inputType: 'checkbox',
          required: false,
        },
        { name: 'seats', label: 'Seats', inputType: 'number', required: false },
        {
          name: 'plan',
          label: 'Plan',
          inputType: 'select',
          required: false,
          options: [{ value: 'free' }, { value: 'pro' }],
        },
      ],
    }),
  ],
})

describe('default field components', () => {
  it('renders field components by inputType with typed defaults', () => {
    render(
      <OnboardingWizard flow={prefsFlow} options={{ persistence: null }} />,
    )
    expect(screen.getByLabelText('Bio').tagName).toBe('TEXTAREA')
    const checkbox = screen.getByLabelText('Newsletter') as HTMLInputElement
    expect(checkbox.type).toBe('checkbox')
    expect(checkbox.checked).toBe(false)
    const seats = screen.getByLabelText('Seats') as HTMLInputElement
    expect(seats.type).toBe('number')
    expect(seats.value).toBe('')
    expect(screen.getByLabelText('Plan').tagName).toBe('SELECT')
  })

  it('live-syncs values into the machine with inputType-aware types', () => {
    const machine = createOnboardingMachine(prefsFlow, { persistence: null })
    const step = prefsFlow.steps[0] as FormStepDef
    render(<OnboardingFormStep step={step} machine={machine} />)

    fireEvent.change(screen.getByLabelText('Bio'), {
      target: { value: 'Hello there' },
    })
    expect(machine.state.values.bio).toBe('Hello there')

    fireEvent.click(screen.getByLabelText('Newsletter'))
    expect(machine.state.values.newsletter).toBe(true)

    fireEvent.change(screen.getByLabelText('Seats'), {
      target: { value: '4' },
    })
    expect(machine.state.values.seats).toBe(4)
  })

  it('renders a custom component named by field.component', () => {
    function ShoutField({ field }: OnboardingFieldComponentProps) {
      const api = useFieldContext<string>()
      const id = `onboarding-field-${field.name}`
      return (
        <label htmlFor={id}>
          <span>{field.label}</span>
          <input
            id={id}
            data-testid="shout"
            value={String(api.state.value ?? '').toUpperCase()}
            onChange={(e) => api.handleChange(e.target.value)}
          />
        </label>
      )
    }
    const flow = defineOnboarding({
      id: 'shout-flow',
      kind: 'custom',
      steps: [
        formStep({
          id: 'motto',
          fields: [
            {
              name: 'motto',
              label: 'Motto',
              component: 'ShoutField',
              required: false,
            },
          ],
        }),
      ],
    })
    render(
      <OnboardingWizard
        flow={flow}
        fieldComponents={{ ShoutField }}
        options={{ persistence: null }}
      />,
    )
    const input = screen.getByTestId('shout') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'onwards' } })
    expect((screen.getByTestId('shout') as HTMLInputElement).value).toBe(
      'ONWARDS',
    )
  })
})

describe('validator wiring', () => {
  it('runs async field schemas via onChangeAsync instead of dropping them', async () => {
    const flow = defineOnboarding({
      id: 'async-flow',
      kind: 'custom',
      steps: [
        formStep({
          id: 'profile',
          fields: [
            {
              name: 'handle',
              label: 'Handle',
              schema: z
                .string()
                .refine(
                  async (v) => v.startsWith('@'),
                  'Handle must start with @',
                ),
            },
          ],
        }),
      ],
    })
    const machine = createOnboardingMachine(flow, { persistence: null })
    render(
      <OnboardingFormStep
        step={flow.steps[0] as FormStepDef}
        machine={machine}
      />,
    )
    fireEvent.change(screen.getByLabelText('Handle'), {
      target: { value: 'jack' },
    })
    await waitFor(
      () => {
        expect(screen.getByText('Handle must start with @')).toBeTruthy()
      },
      { timeout: 3000 },
    )
    expect(machine.state.values.handle).toBe('jack')
    // The machine's async validate() reports the same issue (B7).
    const result = await machine.validate()
    expect(result.ok).toBe(false)
    expect(
      result.issues.some((i) => i.message === 'Handle must start with @'),
    ).toBe(true)
  })

  it('blocks submit on the step-level schema and advances once it passes', async () => {
    const flow = defineOnboarding({
      id: 'confirm-flow',
      kind: 'custom',
      steps: [
        formStep({
          id: 'credentials',
          title: 'Credentials',
          fields: [
            {
              name: 'password',
              label: 'Password',
              inputType: 'password',
              schema: z.string().min(8),
            },
            {
              name: 'confirm',
              label: 'Confirm password',
              inputType: 'password',
            },
          ],
          schema: z
            .object({ password: z.string(), confirm: z.string() })
            .refine((v) => v.password === v.confirm, 'Passwords must match'),
        }),
      ],
    })
    const completed = { current: false }
    render(
      <OnboardingWizard
        flow={flow}
        options={{
          persistence: null,
          onComplete: () => {
            completed.current = true
          },
        }}
      />,
    )
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'hunter2ok' },
    })
    fireEvent.change(screen.getByLabelText('Confirm password'), {
      target: { value: 'different1' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await waitFor(() => {
      expect(screen.getByText('Passwords must match')).toBeTruthy()
    })
    expect(completed.current).toBe(false)

    fireEvent.change(screen.getByLabelText('Confirm password'), {
      target: { value: 'hunter2ok' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await waitFor(() => {
      expect(screen.getByText(/You.re all set/)).toBeTruthy()
    })
    expect(completed.current).toBe(true)
  })
})

describe('AccountFieldGroup', () => {
  it('embeds the canned account section in an app form', async () => {
    const submitted: { current: Record<string, unknown> | null } = {
      current: null,
    }
    function SignupForm() {
      const form = useOnboardingForm({
        defaultValues: {
          firstName: '',
          lastName: '',
          email: '',
          password: '',
        },
        onSubmit: ({ value }) => {
          submitted.current = value
        },
      })
      return (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void form.handleSubmit()
          }}
        >
          <AccountFieldGroup
            form={form}
            fields={{
              firstName: 'firstName',
              lastName: 'lastName',
              email: 'email',
              password: 'password',
            }}
            schemas={{ email: z.email('Invalid email') }}
          />
          <button type="submit">Sign up</button>
        </form>
      )
    }
    render(<SignupForm />)
    fireEvent.change(screen.getByLabelText('First name'), {
      target: { value: 'Jack' },
    })
    fireEvent.change(screen.getByLabelText('Last name'), {
      target: { value: 'Herrington' },
    })
    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: 'jack@example.com' },
    })
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'hunter2ok' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Sign up' }))
    await waitFor(() => {
      expect(submitted.current?.email).toBe('jack@example.com')
    })

    // The field-group validators come from the same composed field schemas.
    fireEvent.change(screen.getByLabelText(/^Email/), {
      target: { value: 'nope' },
    })
    await waitFor(() => {
      expect(screen.getByText('Invalid email')).toBeTruthy()
    })
  })
})
