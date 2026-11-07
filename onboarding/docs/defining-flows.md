# Defining flows

A flow is a plain object validated by `defineOnboarding`. Define it at **module
scope**, not inside a component — a flow is static data; re-creating it per
render throws away the machine's identity (and breaks memoization).

```ts
import {
  defineOnboarding,
  formStep,
  controlStep,
  conversationStep,
} from '@tanstack/onboarding-core'

export const accountSetup = defineOnboarding({
  id: 'account-setup',
  steps: [
    formStep({
      id: 'profile',
      namespace: 'account',
      fields: [
        { name: 'email', inputType: 'email', schema: z.email() },
        { name: 'password', inputType: 'password', schema: z.string().min(8) },
      ],
      submit: 'app.createAccount',
    }),
  ],
})
```

## Step builders

- `formStep({ id, fields, schema?, submit?, submitLabel?, … })` — TanStack Form
  fields. `schema` is an optional cross-field Standard Schema.
- `controlStep({ id, control, path?, schema? })` — an app control. `path`
  defaults to the control id.
- `conversationStep({ id, collect?, controls?, tools? })` — an AI chat step.
  `controls` entries are a control id, or `{ control, path }` to give an
  embedded control its own value path.

The builders only stamp `type`; `defineOnboarding` is where validation happens.

## Structural checks (F1.1)

`defineOnboarding` (and `mergeOnboardingFlows`, which routes through it) throws on:

- an empty flow `id` or zero steps;
- an empty step `id`, form field `name`, or control `control` name;
- a duplicate step `id`;
- a **duplicate value path across the whole flow** — a form field name *or* a
  control-step `path`. A control `path` that collides with a form field name
  throws like any other duplicate, naming both steps;
- a `select` field with no `options`.

```ts
defineOnboarding({
  id: 'bad',
  steps: [
    formStep({ id: 'a', fields: [{ name: 'teamIds' }] }),
    controlStep({ id: 'b', control: 'picker', path: 'teamIds' }),
  ],
})
// throws: duplicate field path "teamIds" in steps "a" and "b"
```

`field.required` is a **UI hint only** (the required marker / select
placeholder). It is not consumed by validation — express requiredness in the
field/step schema (`z.string().min(1)`, `z.email()`, …).

## Typed flows

Pass a flow-level `schema` (any Standard Schema, e.g. a Zod object) to infer
`TValues`. It types `machine.state.values`, `setValue` paths, `onComplete`, and
submit handlers — and it is **enforced at completion**: `completeFlow()`
validates the whole values object against it as part of the completion gate.

```ts
const flow = defineOnboarding({
  id: 'signup',
  schema: z.object({ email: z.string(), age: z.number().min(18) }),
  steps: [/* … */],
})
// machine.state.values is { email: string; age: number }
```

## Merging canned sections

`mergeOnboardingFlows(id, flows, { schema? })` concatenates steps (namespaces
preserved) and re-runs the structural checks across the combined flow. Pass
`schema` to keep the merged flow typed end-to-end and enforced at completion.
Merging no longer takes a `persistence` option — persistence is app-owned (see
[Persistence & resume](./persistence-and-resume.md)).

```ts
export const merged = mergeOnboardingFlows('signup', [accountSetup, tasteSetup], {
  schema: accountValues.extend(tasteValues.shape),
})
```

See also [Namespaces](./namespaces.md) for scoped `validate()`.
