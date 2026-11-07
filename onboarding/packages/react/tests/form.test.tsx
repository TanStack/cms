import { describe, expect, it, afterEach, vi } from 'vitest'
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

  it('commits typed values to the machine on submit, not per keystroke (A1)', async () => {
    const machine = createOnboardingMachine(prefsFlow, {
      persistence: null,
      onComplete: async () => {},
    })
    const step = prefsFlow.steps[0] as FormStepDef
    render(<OnboardingFormStep step={step} machine={machine} />)

    fireEvent.change(screen.getByLabelText('Bio'), {
      target: { value: 'Hello there' },
    })
    fireEvent.click(screen.getByLabelText('Newsletter'))
    fireEvent.change(screen.getByLabelText('Seats'), {
      target: { value: '4' },
    })

    // A1: TanStack Form owns per-keystroke state — the machine is untouched
    // until submit, when the validated values are committed at step granularity.
    expect(machine.state.values.bio).toBe('')

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await waitFor(() => {
      expect(machine.state.values.bio).toBe('Hello there')
    })
    // inputType-aware coercion survives the commit.
    expect(machine.state.values.newsletter).toBe(true)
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

describe('stacking (A2 — one validation pass)', () => {
  it('advances via next({ skipStepValidation: true }) and never re-validates through machine.validate', async () => {
    const flow = defineOnboarding({
      id: 'a2-flow',
      steps: [
        formStep({
          id: 'only',
          title: 'Only',
          fields: [
            { name: 'name', label: 'Name', schema: z.string().min(1) },
          ],
        }),
      ],
    })
    const machine = createOnboardingMachine(flow, {
      persistence: null,
      onComplete: async () => {},
    })
    const validateSpy = vi.spyOn(machine, 'validate')
    const nextSpy = vi.spyOn(machine, 'next')
    render(
      <OnboardingFormStep step={flow.steps[0] as FormStepDef} machine={machine} />,
    )
    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: 'Jack' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await waitFor(() => {
      expect(nextSpy).toHaveBeenCalled()
    })
    // Form validated the step; the adapter advances with validation skipped and
    // the machine never re-runs its own `validate()` for the mounted step.
    expect(nextSpy).toHaveBeenCalledWith({ skipStepValidation: true })
    expect(validateSpy).not.toHaveBeenCalled()
    expect(machine.state.values.name).toBe('Jack')
  })
})

describe('validator wiring', () => {
  it('runs async field schemas via onChangeAsync instead of dropping them', async () => {
    const flow = defineOnboarding({
      id: 'async-flow',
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
    // A1: no per-keystroke sync — the machine still holds the initial value.
    expect(machine.state.values.handle).toBe('')
    // The machine's async validate() reports the same issue against '' (B7).
    const result = await machine.validate()
    expect(result.ok).toBe(false)
    expect(
      result.issues.some((i) => i.message === 'Handle must start with @'),
    ).toBe(true)
  })

  it('blocks submit on the step-level schema and advances once it passes', async () => {
    const flow = defineOnboarding({
      id: 'confirm-flow',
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
