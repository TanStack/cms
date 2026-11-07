import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  accountFields,
  clearCompletionFlag,
  createMemoryPersistence,
  createOnboardingMachine,
  controlStep,
  conversationStep,
  defineOnboarding,
  fieldValidationSchema,
  formStep,
  listNamespaces,
  mergeOnboardingFlows,
  readCompletionFlag,
  validateStandardSchema,
  validateStandardSchemaSync,
  withCompletionFlag,
  writeCompletionFlag,
} from '../src/index'
import type { OnboardingControlDef, OnboardingMachine } from '../src/index'

const emailSchema = z.email()
const passwordSchema = z.string().min(8)

// Submit handler registration shared by account-flow machines — construction
// cross-checks (F2.1) require any referenced submit handler to be registered.
const accountSubmits = { 'app.createAccount': async () => {} }

function makeAccountFlow() {
  return defineOnboarding({
    id: 'account-setup',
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
    systemPrompt: { append: 'Help the user pick interests.' },
    steps: [
      conversationStep({
        id: 'interests',
        namespace: 'interests',
        collect: z.object({
          interests: z.array(z.string()).min(1),
        }),
        // `set_field` is a system tool, so this flow references only built-ins.
        tools: ['set_field'],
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

/** Flow with a `when`-gated step *before* the last step (C1/C2 coverage). */
function makeGatedFlow() {
  return defineOnboarding({
    id: 'gated-flow',
    steps: [
      formStep({
        id: 'basics',
        fields: [
          { name: 'wantsExtras', inputType: 'checkbox', required: false },
        ],
      }),
      formStep({
        id: 'extras',
        when: ({ values }) => Boolean(values.wantsExtras),
        fields: [{ name: 'extra', required: false }],
      }),
      formStep({
        id: 'wrap-up',
        fields: [{ name: 'done', required: false }],
      }),
    ],
  })
}

const teamPickerControl: OnboardingControlDef = {
  id: 'sports.teamPicker',
  schema: z.array(z.string()).min(1),
  tool: {
    name: 'set_favorite_teams',
    description: 'Set favorite teams',
  },
}

/** Machine options registering the teamPicker control (the product `teams` step). */
const withTeamPicker = { controls: [teamPickerControl] }

describe('defineOnboarding', () => {
  it('accepts account and product flows and merges namespaces', () => {
    const account = makeAccountFlow()
    const product = makeProductFlow()
    expect(listNamespaces(account)).toEqual(['account'])
    expect(listNamespaces(product)).toEqual(['interests'])
    const merged = mergeOnboardingFlows('merged', [account, product])
    expect(listNamespaces(merged)).toEqual(['account', 'interests'])
  })

  it('throws on a duplicate field path across the flow, naming both steps (F1.1/F1.2)', () => {
    expect(() =>
      defineOnboarding({
        id: 'dup-field',
        steps: [
          formStep({ id: 'one', fields: [{ name: 'email' }] }),
          formStep({ id: 'two', fields: [{ name: 'email' }] }),
        ],
      }),
    ).toThrow(/duplicate field path "email" in steps "one" and "two"/)
  })

  it('duplicate fields are caught through mergeOnboardingFlows too (F1.2)', () => {
    const a = defineOnboarding({
      id: 'a',
      steps: [formStep({ id: 'a-step', fields: [{ name: 'name' }] })],
    })
    const b = defineOnboarding({
      id: 'b',
      steps: [formStep({ id: 'b-step', fields: [{ name: 'name' }] })],
    })
    expect(() => mergeOnboardingFlows('merged', [a, b])).toThrow(
      /duplicate field path "name" in steps "a-step" and "b-step"/,
    )
  })

  it('throws on a select field with no options and on empty names/ids (F1.1)', () => {
    expect(() =>
      defineOnboarding({
        id: 'bad-select',
        steps: [
          formStep({
            id: 'pick',
            fields: [{ name: 'plan', inputType: 'select' }],
          }),
        ],
      }),
    ).toThrow(/select field "plan" .* has no options/)

    expect(() =>
      defineOnboarding({
        id: 'empty-field',
        steps: [formStep({ id: 'step', fields: [{ name: '' }] })],
      }),
    ).toThrow(/field name is required/)

    expect(() =>
      defineOnboarding({
        id: 'empty-control',
        steps: [controlStep({ id: 'c', control: '' })],
      }),
    ).toThrow(/control name is required/)
  })
})

describe('createOnboardingMachine', () => {
  it('initializes values from initialValues (F2.5 — the one app source)', () => {
    const machine = createOnboardingMachine(makeAccountFlow(), {
      initialValues: { email: 'jack@example.com', firstName: 'Jack' },
      persistence: null,
      submits: accountSubmits,
    })
    expect(machine.state.values.email).toBe('jack@example.com')
    expect(machine.state.values.firstName).toBe('Jack')
  })

  it('exposes reactive state through a @tanstack/store Store', () => {
    const machine = createOnboardingMachine(makeAccountFlow(), {
      persistence: null,
      submits: accountSubmits,
    })
    const seen: Array<unknown> = []
    const subscription = machine.store.subscribe((state) => {
      seen.push(state.values.firstName)
    })
    machine.setValue('firstName', 'Jack')
    subscription.unsubscribe()
    machine.setValue('firstName', 'Jill')
    expect(seen).toContain('Jack')
    expect(seen).not.toContain('Jill')
    expect(machine.state.values.firstName).toBe('Jill')
    expect(machine.state).toBe(machine.store.state)
  })

  it('scopes controls and tools to the machine instance', () => {
    const machine = createOnboardingMachine(makeProductFlow(), {
      persistence: null,
      ...withTeamPicker,
    })
    expect(machine.getControl('sports.teamPicker')).toBe(teamPickerControl)
    expect(machine.getTool('set_favorite_teams')).toBe(teamPickerControl.tool)
    expect(machine.listControls()).toEqual([teamPickerControl])
    expect(machine.listTools().map((t) => t.name)).toEqual([
      'set_favorite_teams',
    ])

    // A reference-free flow needs no registrations.
    const bareFlow = defineOnboarding({
      id: 'bare',
      steps: [formStep({ id: 'only', fields: [{ name: 'x', required: false }] })],
    })
    const bare = createOnboardingMachine(bareFlow, { persistence: null })
    expect(bare.getControl('sports.teamPicker')).toBeUndefined()
    expect(bare.listTools()).toEqual([])
  })

  it('cross-checks flow references against registrations at construction (F2.1)', () => {
    const submitFlow = defineOnboarding({
      id: 'needs-submit',
      steps: [
        formStep({ id: 'profile', fields: [{ name: 'x' }], submit: 'save' }),
      ],
    })
    expect(() =>
      createOnboardingMachine(submitFlow, { persistence: null }),
    ).toThrow(/step "profile" references submit handler "save"/)

    const controlFlow = defineOnboarding({
      id: 'needs-control',
      steps: [controlStep({ id: 'pick', control: 'demo.picker' })],
    })
    expect(() =>
      createOnboardingMachine(controlFlow, { persistence: null }),
    ).toThrow(/step "pick" references control "demo.picker"/)

    const toolFlow = defineOnboarding({
      id: 'needs-tool',
      steps: [conversationStep({ id: 'chat', tools: ['do_thing'] })],
    })
    expect(() =>
      createOnboardingMachine(toolFlow, { persistence: null }),
    ).toThrow(/step "chat" references tool "do_thing"/)
  })

  it('throws on duplicate control ids, duplicate tool names, and system-tool collisions (F2.6)', () => {
    const flow = defineOnboarding({
      id: 'reg-flow',
      steps: [formStep({ id: 's', fields: [{ name: 'x', required: false }] })],
    })
    expect(() =>
      createOnboardingMachine(flow, {
        persistence: null,
        controls: [{ id: 'dup' }, { id: 'dup' }],
      }),
    ).toThrow(/duplicate control id "dup"/)

    expect(() =>
      createOnboardingMachine(flow, {
        persistence: null,
        tools: [
          { name: 'a', description: '' },
          { name: 'a', description: '' },
        ],
      }),
    ).toThrow(/duplicate tool name "a"/)

    expect(() =>
      createOnboardingMachine(flow, {
        persistence: null,
        tools: [{ name: 'set_field', description: 'collides' }],
      }),
    ).toThrow(/collides with a built-in system tool/)
  })

  it('uses an instance-scoped control schema during validation', async () => {
    const flow = defineOnboarding({
      id: 'control-flow',
      steps: [
        controlStep({
          id: 'teams',
          control: 'sports.teamPicker',
          path: 'teamIds',
        }),
      ],
    })
    const machine = createOnboardingMachine(flow, {
      persistence: null,
      ...withTeamPicker,
    })
    machine.setValue('teamIds', [])
    expect((await machine.validate()).ok).toBe(false)
    machine.setValue('teamIds', ['sea'])
    expect((await machine.validate()).ok).toBe(true)
  })

  it('validates the whole flow by default with schemas', async () => {
    const machine = createOnboardingMachine(makeAccountFlow(), {
      persistence: null,
      submits: accountSubmits,
    })
    const result = await machine.validate()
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
      ...withTeamPicker,
      initialValues: {
        firstName: 'Jack',
        lastName: 'Herrington',
        email: 'jack@example.com',
        password: 'hunter2ok',
        interests: ['nba'],
      },
      submits: accountSubmits,
    })
    expect((await machine.validate({ namespace: 'account' })).ok).toBe(true)
    expect((await machine.validate({ namespace: 'interests' })).ok).toBe(true)
    expect((await machine.validate()).ok).toBe(true)
  })

  it('gates next() on current-step validation and supports back stack', async () => {
    const product = makeProductFlow()
    const machine = createOnboardingMachine(product, {
      persistence: null,
      ...withTeamPicker,
    })
    const blocked = await machine.next()
    expect(blocked.ok).toBe(false)
    machine.setValue('interests', ['nba'])
    const advanced = await machine.next()
    expect(advanced.ok).toBe(true)
    expect(machine.currentStep?.id).toBe('teams')
    const back = machine.back()
    expect(back).toEqual({ moved: true, stepId: 'interests' })
    expect(machine.currentStep?.id).toBe('interests')
  })

  it('skips optional steps and completes', async () => {
    const product = makeProductFlow()
    const machine = createOnboardingMachine(product, {
      persistence: null,
      ...withTeamPicker,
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
      submits: accountSubmits,
      initialValues: { firstName: 'Jack' },
    })
    first.setValue('lastName', 'Herrington')
    first.goTo('profile')
    const second = createOnboardingMachine(flow, {
      persistence,
      submits: accountSubmits,
    })
    expect(second.state.values.firstName).toBe('Jack')
    expect(second.state.values.lastName).toBe('Herrington')
  })

  it('keeps the current step when a when-gated earlier step toggles mid-flow', async () => {
    const machine = createOnboardingMachine(makeGatedFlow(), {
      persistence: null,
    })
    // wantsExtras is false: active steps are [basics, wrap-up].
    await machine.next()
    expect(machine.currentStep?.id).toBe('wrap-up')
    expect(machine.state.stepIndex).toBe(1)

    // Revealing the earlier "extras" step must not retarget the current step.
    machine.setValue('wantsExtras', true)
    expect(machine.currentStep?.id).toBe('wrap-up')
    expect(machine.state.stepIndex).toBe(2)

    // Hiding it again: still on wrap-up, index re-derives.
    machine.setValue('wantsExtras', false)
    expect(machine.currentStep?.id).toBe('wrap-up')
    expect(machine.state.stepIndex).toBe(1)

    machine.back()
    expect(machine.currentStep?.id).toBe('basics')
  })

  it('back() skips history entries that are no longer visible', async () => {
    const machine = createOnboardingMachine(makeGatedFlow(), {
      persistence: null,
    })
    machine.setValue('wantsExtras', true)
    await machine.next() // basics -> extras
    await machine.next() // extras -> wrap-up
    expect(machine.currentStep?.id).toBe('wrap-up')
    expect(machine.state.history).toEqual(['basics', 'extras'])

    // Hide "extras" — back() must land on basics, not the hidden step.
    machine.setValue('wantsExtras', false)
    const back = machine.back()
    expect(back).toEqual({ moved: true, stepId: 'basics' })
    expect(machine.currentStep?.id).toBe('basics')
    expect(machine.state.history).toEqual([])
  })

  it('back() reports when there is nowhere to go', () => {
    const machine = createOnboardingMachine(makeGatedFlow(), {
      persistence: null,
    })
    expect(machine.back()).toEqual({ moved: false, stepId: 'basics' })
  })

  it('restores persisted progress by stepId, not raw flow index (hidden steps)', async () => {
    const persistence = createMemoryPersistence()
    const flow = makeGatedFlow()
    const first = createOnboardingMachine(flow, { persistence })
    await first.next() // basics -> wrap-up (extras hidden)
    expect(first.currentStep?.id).toBe('wrap-up')

    const second = createOnboardingMachine(flow, { persistence })
    expect(second.currentStep?.id).toBe('wrap-up')
    // Index is derived against the visible steps ([basics, wrap-up]), not
    // flow.steps where wrap-up sits at index 2.
    expect(second.state.stepIndex).toBe(1)
  })

  it('never persists password fields (and honors explicit persist flags)', () => {
    const persistence = createMemoryPersistence()
    const flow = defineOnboarding({
      id: 'secrets-flow',
      steps: [
        formStep({
          id: 'credentials',
          fields: [
            { name: 'email', inputType: 'email' },
            { name: 'password', inputType: 'password' },
            { name: 'pin', inputType: 'password', persist: true },
            { name: 'scratch', inputType: 'text', persist: false },
          ],
        }),
      ],
    })
    const machine = createOnboardingMachine(flow, { persistence })
    machine.setValues({
      email: 'jack@example.com',
      password: 'hunter2ok',
      pin: '1234',
      scratch: 'temp',
    })
    const snapshot = persistence.load(flow.id)!
    expect(snapshot.values.email).toBe('jack@example.com')
    expect('password' in snapshot.values).toBe(false)
    expect(snapshot.values.pin).toBe('1234')
    expect('scratch' in snapshot.values).toBe(false)
    // Live state is untouched — only the snapshot is stripped.
    expect(machine.state.values.password).toBe('hunter2ok')

    const restored = createOnboardingMachine(flow, { persistence })
    expect(restored.state.values.password).toBe('')
    expect(restored.state.values.pin).toBe('1234')
  })

  it('getFlowState() redacts non-persisted values (F2.4)', () => {
    const flow = defineOnboarding({
      id: 'redact-flow',
      steps: [
        formStep({
          id: 'credentials',
          fields: [
            { name: 'email', inputType: 'email' },
            { name: 'password', inputType: 'password' },
            { name: 'secret', inputType: 'text', persist: false },
          ],
        }),
      ],
    })
    const machine = createOnboardingMachine(flow, { persistence: null })
    machine.setValues({
      email: 'jack@example.com',
      password: 'hunter2ok',
      secret: 'shh',
    })
    const state = machine.getFlowState()
    expect(state.values.email).toBe('jack@example.com')
    expect('password' in state.values).toBe(false)
    expect('secret' in state.values).toBe(false)
    // Live state still carries the secret — only the AI-facing view is redacted.
    expect(machine.state.values.password).toBe('hunter2ok')
  })

  it('goTo preserves real history so back() returns to the jump origin', () => {
    const machine = createOnboardingMachine(makeGatedFlow(), {
      persistence: null,
    })
    machine.goTo('wrap-up')
    expect(machine.currentStep?.id).toBe('wrap-up')
    expect(machine.state.history).toEqual(['basics'])

    machine.back()
    expect(machine.currentStep?.id).toBe('basics')

    // Jumping to the current step is a no-op.
    machine.goTo('basics')
    expect(machine.state.history).toEqual([])
    expect(() => machine.goTo('extras')).toThrow(/Unknown or hidden step/)
  })

  it('stores chat history on the machine and in the persistence snapshot', () => {
    const persistence = createMemoryPersistence()
    const flow = makeProductFlow()
    const machine = createOnboardingMachine(flow, {
      persistence,
      ...withTeamPicker,
    })
    expect(machine.getChatHistory('interests')).toEqual([])
    machine.setChatHistory('interests', [
      { role: 'user', content: 'I like basketball' },
      { role: 'assistant', content: 'Noted!' },
    ])
    expect(machine.getChatHistory('interests')).toHaveLength(2)
    expect(machine.state.chat.interests?.[0]?.content).toBe('I like basketball')

    const restored = createOnboardingMachine(flow, {
      persistence,
      ...withTeamPicker,
    })
    expect(restored.getChatHistory('interests')).toHaveLength(2)

    restored.reset()
    expect(restored.getChatHistory('interests')).toEqual([])
    expect(restored.state.chat).toEqual({})
  })

  it('supports async Standard Schemas in validate() with a sync canAdvance fast-path', async () => {
    const flow = defineOnboarding({
      id: 'async-validate-flow',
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
    const machine = createOnboardingMachine(flow, {
      persistence: null,
      onComplete: async () => {},
    })
    machine.setValue('handle', 'jack')
    // Sync fast-path ignores the async rule…
    expect(machine.canAdvance()).toBe(true)
    // …but the async validate (and next()) are authoritative.
    const invalid = await machine.validate()
    expect(invalid.ok).toBe(false)
    expect(invalid.issues[0]?.message).toBe('Handle must start with @')
    expect(invalid.issues[0]?.path).toBe('handle')
    const blocked = await machine.next()
    expect(blocked.ok).toBe(false)
    expect(machine.complete).toBe(false)

    machine.setValue('handle', '@jack')
    expect((await machine.validate()).ok).toBe(true)
    const advanced = await machine.next()
    expect(advanced.ok).toBe(true)
    expect(machine.complete).toBe(true)
  })

  it('defaults values by inputType (checkbox false, number absent)', () => {
    const flow = defineOnboarding({
      id: 'defaults-flow',
      steps: [
        formStep({
          id: 'prefs',
          fields: [
            { name: 'nickname', inputType: 'text' },
            { name: 'newsletter', inputType: 'checkbox' },
            { name: 'seats', inputType: 'number' },
          ],
        }),
      ],
    })
    const machine = createOnboardingMachine(flow, { persistence: null })
    expect(machine.state.values.nickname).toBe('')
    expect(machine.state.values.newsletter).toBe(false)
    expect('seats' in machine.state.values).toBe(false)
  })

  it('validates a step-level schema for cross-field rules, dot-joining nested paths (A5)', async () => {
    const flow = defineOnboarding({
      id: 'step-schema-flow',
      steps: [
        formStep({
          id: 'credentials',
          fields: [
            {
              name: 'password',
              label: 'Password',
              inputType: 'password',
              schema: passwordSchema,
            },
            {
              name: 'confirm',
              label: 'Confirm password',
              inputType: 'password',
            },
          ],
          schema: z
            .object({ password: z.string(), confirm: z.string() })
            .refine((v) => v.password === v.confirm, {
              message: 'Passwords must match',
              path: ['confirm'],
            }),
        }),
      ],
    })
    const machine = createOnboardingMachine(flow, { persistence: null })
    machine.setValues({ password: 'hunter2ok', confirm: 'different1' })
    const result = await machine.validate()
    expect(result.ok).toBe(false)
    expect(
      result.issues.some(
        (i) => i.path === 'confirm' && i.message === 'Passwords must match',
      ),
    ).toBe(true)
    machine.setValue('confirm', 'hunter2ok')
    expect((await machine.validate()).ok).toBe(true)
  })

  it('blocks completion when the flow-level schema is violated (F3.1)', async () => {
    const flow = defineOnboarding({
      id: 'flow-schema-flow',
      schema: z.object({ age: z.number().min(18, 'Must be 18+') }),
      steps: [
        formStep({
          id: 'details',
          fields: [{ name: 'age', inputType: 'number', required: false }],
        }),
      ],
    })
    const completed: Array<unknown> = []
    const machine = createOnboardingMachine(flow, {
      persistence: null,
      onComplete: (values) => {
        completed.push(values.age)
      },
    })
    machine.setValue('age', 16)
    const blocked = await machine.completeFlow()
    expect(blocked.ok).toBe(false)
    expect(blocked.issues.some((i) => i.message === 'Must be 18+')).toBe(true)
    expect(machine.complete).toBe(false)
    expect(completed).toEqual([])

    machine.setValue('age', 21)
    const ok = await machine.completeFlow()
    expect(ok.ok).toBe(true)
    expect(completed).toEqual([21])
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
      submits: accountSubmits,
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

describe('fieldValidationSchema (F3.2 — declared schema only)', () => {
  it('returns the declared schema and validates the value directly', () => {
    const schema = fieldValidationSchema({
      name: 'email',
      label: 'Email',
      schema: emailSchema,
    })!
    // No required-by-default: an empty value is judged by the schema itself.
    const empty = schema['~standard'].validate('')
    if (empty instanceof Promise) throw new Error('expected sync result')
    expect(empty.issues?.length).toBeGreaterThan(0)

    const invalid = schema['~standard'].validate('nope')
    if (invalid instanceof Promise) throw new Error('expected sync result')
    expect(invalid.issues?.length).toBeGreaterThan(0)

    const valid = schema['~standard'].validate('jack@example.com')
    if (valid instanceof Promise) throw new Error('expected sync result')
    expect(valid.issues).toBeUndefined()
  })

  it('returns undefined for readOnly fields and schemaless fields', () => {
    expect(
      fieldValidationSchema({ name: 'email', readOnly: true, schema: emailSchema }),
    ).toBeUndefined()
    expect(fieldValidationSchema({ name: 'nickname' })).toBeUndefined()
    // required is a UI hint only — a schemaless field is never validated.
    expect(
      fieldValidationSchema({ name: 'nickname', required: true }),
    ).toBeUndefined()
  })

  it('propagates async schemas as promises instead of dropping them', async () => {
    const schema = fieldValidationSchema({
      name: 'handle',
      label: 'Handle',
      schema: z
        .string()
        .refine(async (v) => v.startsWith('@'), 'Handle must start with @'),
    })!
    const result = schema['~standard'].validate('jack')
    expect(result).toBeInstanceOf(Promise)
    const resolved = await result
    expect(resolved.issues?.[0]?.message).toBe('Handle must start with @')
  })

  it('an optional field with no schema passes empty everywhere (F3.2)', async () => {
    const flow = defineOnboarding({
      id: 'optional-empty',
      steps: [
        formStep({
          id: 'maybe',
          fields: [{ name: 'nickname', inputType: 'text' }],
        }),
      ],
    })
    const machine = createOnboardingMachine(flow, {
      persistence: null,
      onComplete: async () => {},
    })
    expect(machine.state.values.nickname).toBe('')
    expect(machine.canAdvance()).toBe(true)
    expect((await machine.validate()).ok).toBe(true)
    expect((await machine.completeFlow()).ok).toBe(true)
  })
})

describe('validateStandardSchemaSync (F3.4 — sync contract)', () => {
  it('returns sync issues for a sync schema', () => {
    expect(validateStandardSchemaSync(emailSchema, 'nope', 'email').length).toBe(
      1,
    )
    expect(
      validateStandardSchemaSync(emailSchema, 'jack@example.com', 'email'),
    ).toEqual([])
  })

  it('throws with a real message on an async schema instead of silently dropping it', () => {
    const asyncSchema = z
      .string()
      .refine(async (v) => v.startsWith('@'), 'must start with @')
    expect(() => validateStandardSchemaSync(asyncSchema, 'jack', 'handle')).toThrow(
      /"handle" is asynchronous/,
    )
  })

  it('dot-joins nested schema issue paths (A5 path semantics)', () => {
    const schema = z.object({
      address: z.object({ city: z.string().min(1, 'city required') }),
    })
    const issues = validateStandardSchema(schema, { address: { city: '' } }, '')
    if (issues instanceof Promise) throw new Error('expected sync result')
    expect(issues[0]?.path).toBe('address.city')
  })
})

describe('typed flows (flow-level schema)', () => {
  const valuesSchema = z.object({
    email: z.string(),
    marketingOptIn: z.boolean(),
  })

  it('types state.values, setValue paths, and onComplete from the flow schema', async () => {
    const flow = defineOnboarding({
      id: 'typed-flow',
      schema: valuesSchema,
      steps: [
        formStep({
          id: 'profile',
          fields: [
            { name: 'email', schema: emailSchema },
            { name: 'marketingOptIn', inputType: 'checkbox', required: false },
          ],
        }),
      ],
    })

    const completed: Array<string> = []
    const machine = createOnboardingMachine(flow, {
      persistence: null,
      initialValues: { email: 'seed@example.com', marketingOptIn: true },
      onComplete: (values) => {
        // `values.email` is `string` — typed by the flow-level schema.
        completed.push(values.email)
      },
    })

    // state.values is typed; initialValues landed.
    const seededEmail: string = machine.state.values.email
    expect(seededEmail).toBe('seed@example.com')

    machine.setValue('email', 'jack@example.com')
    // @ts-expect-error — paths outside the flow schema are rejected
    machine.setValue('nope', 'x')
    // @ts-expect-error — wrong value type for a typed path
    machine.setValue('marketingOptIn', 'yes')
    machine.setValue('marketingOptIn', false)

    const result = await machine.completeFlow()
    expect(result.ok).toBe(true)
    expect(completed).toEqual(['jack@example.com'])

    // Typed machines stay assignable where an untyped machine is expected.
    const untyped: OnboardingMachine = machine
    expect(untyped.state.values.email).toBe('jack@example.com')
  })
})
