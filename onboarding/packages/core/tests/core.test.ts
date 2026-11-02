import { describe, expect, it } from 'vitest'
import {
  createOnboardingMachine,
  defineOnboarding,
  formStep,
  controlStep,
  conversationStep,
  listNamespaces,
} from '../src/index'

const accountSetup = defineOnboarding({
  id: 'account-setup',
  kind: 'account',
  seed: ({ auth }) => ({
    email: typeof auth?.email === 'string' ? auth.email : undefined,
  }),
  steps: [
    formStep({
      id: 'profile',
      namespace: 'account',
      fields: [
        { name: 'firstName', label: 'First name' },
        { name: 'email', label: 'Email' },
        { name: 'password', label: 'Password' },
      ],
      submit: 'app.createAccount',
    }),
  ],
})

const productSetup = defineOnboarding({
  id: 'product-setup',
  kind: 'product',
  systemPrompt: {
    append: 'Help the user pick interests.',
  },
  steps: [
    conversationStep({
      id: 'interests',
      namespace: 'interests',
      tools: ['set_interests'],
    }),
    controlStep({
      id: 'teams',
      namespace: 'interests',
      control: 'sports.teamPicker',
      optional: true,
    }),
  ],
})

describe('defineOnboarding', () => {
  it('accepts account and product flows', () => {
    expect(accountSetup.kind).toBe('account')
    expect(productSetup.kind).toBe('product')
    expect(listNamespaces(productSetup)).toEqual(['interests'])
  })
})

describe('createOnboardingMachine', () => {
  it('seeds values from auth context', () => {
    const machine = createOnboardingMachine(accountSetup, {
      seedContext: { auth: { email: 'jack@example.com' } },
    })
    expect(machine.values.email).toBe('jack@example.com')
  })

  it('validates the whole flow by default', () => {
    const machine = createOnboardingMachine(accountSetup)
    const result = machine.validate()
    expect(result.ok).toBe(false)
    expect(result.issues.map((i) => i.path)).toEqual([
      'firstName',
      'email',
      'password',
    ])
  })

  it('scopes validate() to a namespace', () => {
    const merged = defineOnboarding({
      id: 'merged',
      kind: 'custom',
      steps: [...accountSetup.steps, ...productSetup.steps],
    })
    const machine = createOnboardingMachine(merged, {
      initialValues: {
        firstName: 'Jack',
        email: 'jack@example.com',
        password: 'hunter2-ok',
      },
    })
    expect(machine.validate({ namespace: 'account' }).ok).toBe(true)
    // interests conversation/control have no required form fields in the stub
    expect(machine.validate({ namespace: 'interests' }).ok).toBe(true)
    expect(machine.validate().ok).toBe(true)
  })

  it('navigates steps', () => {
    const machine = createOnboardingMachine(productSetup)
    expect(machine.currentStep?.id).toBe('interests')
    machine.next()
    expect(machine.currentStep?.id).toBe('teams')
    machine.back()
    expect(machine.currentStep?.id).toBe('interests')
    machine.goTo('teams')
    expect(machine.currentStep?.id).toBe('teams')
  })
})
