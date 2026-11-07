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
  controlStep,
  conversationStep,
  createOnboardingMachine,
  defineOnboarding,
  formStep,
  accountFields,
} from '@tanstack/onboarding-core'
import type { OnboardingAiProvider } from '@tanstack/onboarding-ai'
import { OnboardingWizard, onboardingControl } from '../src/index'
import type { ControlComponent, ControlRenderProps } from '../src/index'
import type { OnboardingControlDef } from '@tanstack/onboarding-core'
import { OnboardingChatStep } from '../src/chat'

afterEach(() => {
  cleanup()
})

const flow = defineOnboarding({
  id: 'account-setup',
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

  it('renders control steps from the instance-scoped controls prop', async () => {
    function ColorPicker({ value, onChange }: ControlRenderProps) {
      return (
        <button type="button" onClick={() => onChange('teal')}>
          {typeof value === 'string' && value ? value : 'Pick teal'}
        </button>
      )
    }
    const controlFlow = defineOnboarding({
      id: 'control-setup',
      steps: [
        controlStep({
          id: 'color',
          title: 'Favorite color',
          control: 'demo.colorPicker',
          path: 'color',
        }),
      ],
    })
    render(
      <OnboardingWizard
        flow={controlFlow}
        controls={{ 'demo.colorPicker': ColorPicker }}
        options={{
          
          controls: [{ id: 'demo.colorPicker', schema: z.string().min(1) }],
          onComplete: async () => {},
        }}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Pick teal' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'teal' })).toBeTruthy()
    })
  })

  it('control typing ties def schema to component props (F6.3, type-level)', () => {
    const stringDef: OnboardingControlDef<Array<string>> = {
      id: 'c',
      schema: z.array(z.string()),
    }
    const StringControl: ControlComponent<Array<string>> = ({ value }) => (
      <span>{value.join(',')}</span>
    )
    // Agrees on TValue → compiles.
    const ok = onboardingControl(stringDef, StringControl)
    expect(ok.def.id).toBe('c')

    const NumberControl: ControlComponent<number> = ({ value }) => (
      <span>{value}</span>
    )
    // @ts-expect-error — component TValue (number) disagrees with def schema (string[])
    onboardingControl(stringDef, NumberControl)
  })

  it('throws in development when a referenced control has no component (F6.1)', () => {
    const controlFlow = defineOnboarding({
      id: 'control-missing',
      steps: [controlStep({ id: 'color', control: 'demo.colorPicker' })],
    })
    // Control def registered (construction requires it), but no UI component is
    // provided — the mount-time check fails loudly in dev, naming id + step,
    // instead of rendering the in-flow fallback.
    expect(() =>
      render(
        <OnboardingWizard
          flow={controlFlow}
          options={{ controls: [{ id: 'demo.colorPicker' }] }}
        />,
      ),
    ).toThrow(/no control component provided for control "demo.colorPicker".*step "color"/)
  })

  it('renders conversation steps through the injected conversation renderer', async () => {
    const chatFlow = defineOnboarding({
      id: 'chat-setup',
      steps: [
        conversationStep({
          id: 'interests',
          title: 'Interests',
          optional: true,
        }),
      ],
    })
    const provider: OnboardingAiProvider = {
      generate: async () => ({ message: 'Hello from AI' }),
    }
    render(
      <OnboardingWizard
        flow={chatFlow}
        options={{ }}
        conversation={(step, machine) => (
          <OnboardingChatStep
            step={step}
            machine={machine}
            provider={provider}
          />
        )}
      />,
    )
    fireEvent.change(screen.getByPlaceholderText('Type a reply…'), {
      target: { value: 'hi there' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => {
      expect(screen.getByText('Hello from AI')).toBeTruthy()
    })
  })

  it('renders an externally created machine via the machine prop (controlled mode)', async () => {
    const machine = createOnboardingMachine(flow, {
      
      submits: { 'app.createAccount': async () => {} },
      onComplete: async () => {},
    })
    render(<OnboardingWizard machine={machine} />)
    expect(screen.getByText(/Step 1 of 1: Your account/)).toBeTruthy()

    // External mutations re-render the wizard (the wizard subscribes itself).
    machine.setValues({
      firstName: 'Jack',
      email: 'jack@example.com',
      password: 'hunter2ok',
    })
    await machine.next()
    await waitFor(() => {
      expect(screen.getByText(/You.re all set/)).toBeTruthy()
    })
  })

  it('remounts the form between adjacent form steps so step 2 shows its defaults', async () => {
    // Regression: two adjacent form steps previously reused one
    // OnboardingFormStep instance (and its useOnboardingForm), so form-core
    // kept step 1's touched values and ignored step 2's defaults — step 2's
    // fields rendered empty/stale. `key={step.id}` on the form branch of the
    // wizard remounts the form per step so step 2 initializes from its own
    // defaults. Mirrors the demo account `profile` → `viewing-habits` flow.
    const twoStepFlow = defineOnboarding({
      id: 'two-form-steps',
      steps: [
        formStep({
          id: 'profile',
          title: 'Profile',
          fields: [{ name: 'firstName', label: 'First name', required: false }],
        }),
        formStep({
          id: 'viewing-habits',
          title: 'Viewing habits',
          fields: [
            {
              name: 'plan',
              label: 'Plan',
              inputType: 'select',
              required: false,
              defaultValue: 'pro',
              options: [{ value: 'free' }, { value: 'pro' }],
            },
            {
              name: 'nickname',
              label: 'Nickname',
              required: false,
              defaultValue: 'binge-watcher',
            },
          ],
        }),
      ],
    })

    render(
      <OnboardingWizard flow={twoStepFlow} options={{ }} />,
    )

    // Step 1: fill and advance.
    expect(screen.getByText(/Step 1 of 2: Profile/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('First name'), {
      target: { value: 'Jack' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))

    // Step 2: its fields must render their own non-empty defaults, not the
    // stale/empty state carried over from step 1's form instance.
    await waitFor(() => {
      expect(screen.getByText(/Step 2 of 2: Viewing habits/)).toBeTruthy()
    })
    const plan = screen.getByLabelText('Plan') as HTMLSelectElement
    expect(plan.value).toBe('pro')
    const nickname = screen.getByLabelText('Nickname') as HTMLInputElement
    expect(nickname.value).toBe('binge-watcher')
  })

  it('asks for a conversation renderer when none is injected', () => {
    const chatFlow = defineOnboarding({
      id: 'chat-missing',
      steps: [conversationStep({ id: 'interests' })],
    })
    render(<OnboardingWizard flow={chatFlow} options={{ }} />)
    expect(screen.getByRole('alert').textContent).toContain(
      '@tanstack/react-onboarding/chat',
    )
  })
})
