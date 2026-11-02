import { describe, expect, it, beforeEach } from 'vitest'
import { z } from 'zod'
import {
  accountFields,
  clearCompletionFlag,
  createMemoryPersistence,
  createOnboardingMachine,
  controlStep,
  conversationStep,
  defineOnboarding,
  formStep,
  listNamespaces,
  mergeOnboardingFlows,
  readCompletionFlag,
  registerControl,
  resetOnboardingRegistries,
  withCompletionFlag,
  writeCompletionFlag,
} from '../src/index'

const emailSchema = z.email()
const passwordSchema = z.string().min(8)

function makeAccountFlow() {
  return defineOnboarding({
    id: 'account-setup',
    kind: 'account',
    seed: ({ auth }) => ({
      email: typeof auth?.email === 'string' ? auth.email : undefined,
      firstName: typeof auth?.givenName === 'string' ? auth.givenName : '',
    }),
    steps: [
      formStep({
        id: 'profile',
        namespace: 'account',
        fields: accountFields({
          schemas: {
            email: emailSchema,
            password: passwordSchema,
          },
        }),
        submit: 'app.createAccount',
      }),
    ],
  })
}

function makeProductFlow() {
  return defineOnboarding({
    id: 'product-setup',
    kind: 'product',
    systemPrompt: { append: 'Help the user pick interests.' },
    steps: [
      conversationStep({
        id: 'interests',
        namespace: 'interests',
        collect: z.object({
          interests: z.array(z.string()).min(1),
        }),
        tools: ['set_interests'],
      }),
      controlStep({
        id: 'teams',
        namespace: 'interests',
        control: 'sports.teamPicker',
        path: 'teamIds',
        optional: true,
      }),
    ],
  })
}

beforeEach(() => {
  resetOnboardingRegistries()
  registerControl({
    id: 'sports.teamPicker',
    schema: z.array(z.string()).min(1),
    tool: {
      name: 'set_favorite_teams',
      description: 'Set favorite teams',
    },
  })
})

describe('defineOnboarding', () => {
  it('accepts account and product flows and merges namespaces', () => {
    const account = makeAccountFlow()
    const product = makeProductFlow()
    expect(account.kind).toBe('account')
    expect(product.kind).toBe('product')
    const merged = mergeOnboardingFlows('merged', [account, product])
    expect(listNamespaces(merged)).toEqual(['account', 'interests'])
  })
})

describe('createOnboardingMachine', () => {
  it('seeds values from auth context', () => {
    const machine = createOnboardingMachine(makeAccountFlow(), {
      seedContext: { auth: { email: 'jack@example.com', givenName: 'Jack' } },
      persistence: null,
    })
    expect(machine.values.email).toBe('jack@example.com')
    expect(machine.values.firstName).toBe('Jack')
  })

  it('validates the whole flow by default with schemas', () => {
    const machine = createOnboardingMachine(makeAccountFlow(), {
      persistence: null,
    })
    const result = machine.validate()
    expect(result.ok).toBe(false)
    expect(result.issues.some((i) => i.path === 'email')).toBe(true)
  })

  it('scopes validate() to a namespace on merged flows', async () => {
    const merged = mergeOnboardingFlows('merged', [
      makeAccountFlow(),
      makeProductFlow(),
    ])
    const machine = createOnboardingMachine(merged, {
      persistence: null,
      initialValues: {
        firstName: 'Jack',
        lastName: 'Herrington',
        email: 'jack@example.com',
        password: 'hunter2ok',
        interests: ['nba'],
      },
      submits: {
        'app.createAccount': async () => {},
      },
    })
    expect(machine.validate({ namespace: 'account' }).ok).toBe(true)
    expect(machine.validate({ namespace: 'interests' }).ok).toBe(true)
    expect(machine.validate().ok).toBe(true)
  })

  it('gates next() on current-step validation and supports back stack', async () => {
    const product = makeProductFlow()
    const machine = createOnboardingMachine(product, { persistence: null })
    const blocked = await machine.next()
    expect(blocked.ok).toBe(false)
    machine.setValue('interests', ['nba'])
    const advanced = await machine.next()
    expect(advanced.ok).toBe(true)
    expect(machine.currentStep?.id).toBe('teams')
    machine.back()
    expect(machine.currentStep?.id).toBe('interests')
  })

  it('skips optional steps and completes', async () => {
    const product = makeProductFlow()
    const machine = createOnboardingMachine(product, {
      persistence: null,
      onComplete: async () => {},
    })
    machine.setValue('interests', ['nba'])
    await machine.next()
    const skipped = await machine.skip()
    expect(skipped.ok).toBe(true)
    expect(machine.complete).toBe(true)
  })

  it('persists and restores progress', () => {
    const persistence = createMemoryPersistence()
    const flow = makeAccountFlow()
    const first = createOnboardingMachine(flow, {
      persistence,
      initialValues: { firstName: 'Jack' },
    })
    first.setValue('lastName', 'Herrington')
    first.goTo('profile')
    const second = createOnboardingMachine(flow, { persistence })
    expect(second.values.firstName).toBe('Jack')
    expect(second.values.lastName).toBe('Herrington')
  })

  it('records optional completion flags via withCompletionFlag', async () => {
    const store = new Map<string, string>()
    const flagStore = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value)
      },
      removeItem: (key: string) => {
        store.delete(key)
      },
    }
    const onComplete = withCompletionFlag('account-setup', {
      store: flagStore,
      onComplete: async () => {},
    })
    const machine = createOnboardingMachine(makeAccountFlow(), {
      persistence: null,
      onComplete,
      submits: { 'app.createAccount': async () => {} },
      initialValues: {
        firstName: 'Jack',
        lastName: 'Herrington',
        email: 'jack@example.com',
        password: 'hunter2ok',
      },
    })
    expect(readCompletionFlag('account-setup', { store: flagStore })).toBe(
      false,
    )
    await machine.completeFlow()
    expect(readCompletionFlag('account-setup', { store: flagStore })).toBe(true)
    clearCompletionFlag('account-setup', { store: flagStore })
    expect(readCompletionFlag('account-setup', { store: flagStore })).toBe(
      false,
    )
    writeCompletionFlag('account-setup', { store: flagStore })
    expect(readCompletionFlag('account-setup', { store: flagStore })).toBe(true)
  })
})
